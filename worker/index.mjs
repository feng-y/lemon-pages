import reports,{homeIndex,archiveIndex} from "./generated.mjs";
import {configIssues} from "./config.mjs";
import {commitSource} from "./commit-source.mjs";
import {COMPONENTS_V1} from "./components-v1.mjs";
export {ShareRegistry} from "./share-registry.mjs";
import {esc,page,loginPage,shareForm,createdPage,listPage,ownerToolbar,liveHome} from "./ui.mjs";

const DAY=86400000, SESSION_TTL=30*DAY, MAX_TTL=43200;
const COOKIE="__Host-lemon_session";
const enc=new TextEncoder();
const own=(o,k)=>Object.hasOwn(o,k);
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,"0")).join("");
const fromHex=s=>Uint8Array.from(s.match(/../g)||[],x=>parseInt(x,16));
const random=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
const digest=async value=>hex(await crypto.subtle.digest("SHA-256",value));
const tag=async (env,value)=>{
  const key=await crypto.subtle.importKey("raw",fromHex(env.AUTH_KEY),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return hex(await crypto.subtle.sign("HMAC",key,enc.encode(value)));
};
const validTag=async (env,value,signature)=>{
  if(!/^[0-9a-f]{64}$/.test(signature))return false;
  const key=await crypto.subtle.importKey("raw",fromHex(env.AUTH_KEY),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  return crypto.subtle.verify("HMAC",key,fromHex(signature),enc.encode(value));
};
const pathOK=p=>typeof p==="string"&&p.length<=1000&&p.split("/").every(s=>/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(s)&&s!=="."&&s!=="..");
const shareId=id=>typeof id==="string"&&/^[0-9a-f]{32}$/.test(id);
const configuredReport=p=>pathOK(p)&&p.startsWith("reports/")&&own(reports,p);
const securityHeaders={"Cache-Control":"private, no-store, max-age=0","Pragma":"no-cache",
  "Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow, noarchive",
  "X-Frame-Options":"DENY","Cross-Origin-Resource-Policy":"same-origin"};
const common=(res,extra={})=>{
  const h=new Headers(res.headers);
  // Conditional or public cache metadata must not turn access checks into cached responses.
  for(const k of ["etag","last-modified","expires","age","set-cookie","access-control-allow-origin","access-control-allow-credentials"])h.delete(k);
  for(const [k,v] of Object.entries({...securityHeaders,...extra}))h.set(k,v);
  return new Response(res.body,{status:res.status,headers:h});
};
const text=(message,status=200,headers={})=>common(new Response(message,{status,headers:{"Content-Type":"text/plain; charset=utf-8"}}),headers);
const redirect=(location,cookie)=>{
  const h={Location:location};
  if(cookie)h["Set-Cookie"]=cookie;
  return common(new Response(null,{status:303}),h);
};
const uiCsp=nonce=>"default-src 'none'; style-src 'unsafe-inline'; script-src "+(nonce?"'nonce-"+nonce+"'":"'none'")+"; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const html=(body,status=200,nonce="")=>common(new Response(body,{status,headers:{"Content-Type":"text/html; charset=utf-8"}}),{"Content-Security-Policy":uiCsp(nonce)});
const shareCsp=(env,token="")=>"default-src 'none'; img-src "+(token?"https://"+env.SHARE_HOST+"/s/"+token+"/ ":"")+"data:; style-src 'unsafe-inline'; font-src data:; script-src 'none'; object-src 'none'; frame-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox";
const INTERACTIVE_VERSION=6, FALLBACK_VERSION=7, INTERACTIVE_MAX_BYTES=512*1024;
const interactiveEligible=report=>!!report&&Object.keys(report.files).length===1&&
  report.files["index.html"].bytes>0&&report.files["index.html"].bytes<=INTERACTIVE_MAX_BYTES;
const isInteractive=r=>r?.renderVersion===INTERACTIVE_VERSION;
// The outer document contains no report code. Its only frame is this grant's
// checked source endpoint. The iframe has an opaque origin and no privileges
// for popups, top navigation, forms or downloads. Inline JS/CSS are intentional.
const interactiveFrameCsp=env=>"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors https://"+env.SHARE_HOST+"; sandbox allow-scripts";
const interactiveShellCsp=(env,token)=>"default-src 'none'; style-src 'unsafe-inline'; frame-src https://"+env.SHARE_HOST+"/s/"+token+"/interactive.html; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
function interactiveShell(env,record){
  return enc.encode('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(record.title)+' · 交互分享</title><style>html,body{margin:0;height:100%;font:14px system-ui,sans-serif;color-scheme:light dark}body{display:flex;flex-direction:column}header{padding:8px 12px;border-bottom:1px solid #aaa;overflow-wrap:anywhere}iframe{border:0;flex:1;width:100%;min-height:0}a{color:inherit}</style></head><body><header>交互分享 · '+esc(record.title)+(record.autoFallback?' · 静态分享不可用，未发布的资源可能不可见':'')+' · 到期 '+esc(new Date(record.expiresAt).toISOString())+' · <a href="'+esc(ownerOrigin(env)+"/"+record.path+"/")+'">原始报告（需要密码）</a></header><iframe title="交互原型" sandbox="allow-scripts" referrerpolicy="no-referrer" src="interactive.html"></iframe></body></html>').buffer;
}
const componentVersion=v=>v===4||v===5;
const fastVersion=v=>v===3||v===5;
const chooseRenderVersion=(source,fast)=>new TextDecoder().decode(source).includes('data-to-pages-report-script="components-v1"')?(fast?5:4):(fast?3:2);
async function reportShareCsp(env,token,version){
  const policy=shareCsp(env,token);
  if(!componentVersion(version))return policy;
  const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(COMPONENTS_V1)));
  const hash=btoa(String.fromCharCode(...bytes));
  // No same-origin, popups, forms, network, or arbitrary scripts.
  return policy.replace("script-src 'none'","script-src 'sha256-"+hash+"'").replace(/sandbox$/,"sandbox allow-scripts allow-downloads");
}
function citationURL(raw){
  if(!raw||/[\\\s\x00-\x1f]/.test(raw)||!raw.startsWith("https://"))return false;
  try{const u=new URL(raw);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&!!u.hostname;}catch{return false;}
}
const invalidShare=env=>common(new Response(page("分享链接已失效","<h1>分享链接已失效</h1><p>请联系分享者获取新的访问链接。</p>"),{status:404,headers:{"Content-Type":"text/html; charset=utf-8"}}),{"Content-Security-Policy":shareCsp(env)});
const ownerOrigin=env=>"https://"+env.ADMIN_HOST;
const shareOrigin=env=>"https://"+env.SHARE_HOST;

function nextPath(raw,env){
  if(typeof raw!=="string"||!raw.startsWith("/")||raw.startsWith("//")||
     /[\\\x00-\x1f\x7f]/.test(raw)||/%(?:0[0-9a-f]|1[0-9a-f]|7f|5c|2f)/i.test(raw))return "/";
  try{
    const u=new URL(raw,ownerOrigin(env));
    if(u.origin!==ownerOrigin(env)||u.pathname==="/__lp/login"||u.pathname==="/__lp/logout")return "/";
    return u.pathname+u.search;
  }catch{return "/";}
}
async function readForm(req){
  if(!req.headers.get("content-type")?.toLowerCase().startsWith("application/x-www-form-urlencoded"))throw new Error("bad form");
  const reader=req.body?.getReader();
  if(!reader)throw new Error("empty form");
  const chunks=[];let size=0;
  while(true){
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>8192){await reader.cancel();throw new Error("form too large");}
    chunks.push(value);
  }
  const data=new Uint8Array(size);let i=0;for(const chunk of chunks){data.set(chunk,i);i+=chunk.length;}
  const form=new URLSearchParams(new TextDecoder("utf-8",{fatal:true}).decode(data));
  const keys=new Set();for(const k of form.keys()){if(keys.has(k))throw new Error("duplicate form field");keys.add(k);}
  return form;
}
async function passwordMatches(env,pw){
  if(typeof pw!=="string"||pw.length>512)return false;
  // Compare fixed-length HMAC values using WebCrypto verify.
  const candidate=await tag(env,"password-check/v1:"+pw);
  return validTag(env,"password-check/v1:"+env.OWNER_PASSWORD,candidate);
}
async function throttle(req,env){
  const ip=req.headers.get("CF-Connecting-IP")||"unknown";
  const result=await env.LOGIN_LIMITER.limit({key:"owner-auth:"+ip.slice(0,128)});
  return result.success===true;
}
async function sessionValue(env){
  const prefix=(Date.now()+SESSION_TTL)+"."+random(16);
  const fingerprint=await digest(enc.encode(env.OWNER_PASSWORD));
  return prefix+"."+await tag(env,"owner-session/v1:"+fingerprint+":"+prefix);
}
function sessionCookie(value,maxAge){
  return COOKIE+"="+value+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age="+maxAge;
}
async function hasSession(req,env){
  const cookies=(req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+"="));
  if(cookies.length!==1)return false;
  const parts=cookies[0].slice(COOKIE.length+1).split(".");
  if(parts.length!==3||!/^\d{13}$/.test(parts[0])||!/^[0-9a-f]{32}$/.test(parts[1]))return false;
  const expires=Number(parts[0]),now=Date.now();
  if(expires<=now||expires>now+SESSION_TTL)return false;
  const fingerprint=await digest(enc.encode(env.OWNER_PASSWORD));
  return validTag(env,"owner-session/v1:"+fingerprint+":"+parts[0]+"."+parts[1],parts[2]);
}
function basicPassword(header){
  try{
    if(!header?.startsWith("Basic ")||header.length>4096)return null;
    const bytes=Uint8Array.from(atob(header.slice(6)),x=>x.charCodeAt(0));
    const value=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    return value.startsWith("lemon:")?value.slice(6):null;
  }catch{return null;}
}
function assetRequest(env,path,method="GET"){
  return new Request(ownerOrigin(env)+"/"+path,{method,redirect:"manual",headers:{"Accept-Encoding":"identity"}});
}
async function privateAsset(req,env,url,raw=false){
  if(!["GET","HEAD"].includes(req.method))return text("Method not allowed",405);
  let p=url.pathname.slice(1);
  // Do not let alternate encoding or dot segments select an unintended asset.
  try{p=decodeURIComponent(p);}catch{return text("Not found",404);}
  if(p.includes("\\")||p.includes("%")||p.includes("\0")||p.split("/").some(s=>s==="."||s===".."))return text("Not found",404);
  if(p===""||p.endsWith("/"))p+="index.html";
  else if(configuredReport(p)){
    if(raw)p+="/index.html";
    else return redirect("/"+p+"/"+url.search);
  }
  // Encode each segment, not the whole path. ASSETS receives no authorization or cookie.
  const encoded=p.split("/").map(encodeURIComponent).join("/");
  const res=await env.ASSETS.fetch(assetRequest(env,encoded,req.method));
  if(res.status!==200)return text("Not found",404);
  if(raw||req.method==="HEAD")return common(res);
  if(!/^(text\/html)(;|$)/i.test(res.headers.get("content-type")||""))return common(res);
  const reportPath=p.endsWith("/index.html")?p.slice(0,-"/index.html".length):"";
  const isHome=p==="index.html";
  const toolbar=ownerToolbar(isHome?"home":configuredReport(reportPath)?reportPath:null,ownerOrigin(env));
  let integrated=false;
  const rewrite=new HTMLRewriter().on("body",{element(e){
    if(!isHome){if(!integrated)e.prepend(toolbar,{html:true});integrated=true;}
    else e.onEndTag(end=>{if(!integrated)end.before(toolbar,{html:true});});
  }});
  // Omit the publisher-owned fallback on authenticated pages only. Raw assets
  // and share renderers retain their original bytes and version bindings.
  if(!isHome){
    // Older documents omit the optional body start tag. Place their toolbar
    // before the first report landmark, or at the end for a plain fragment.
    const landmark={element(e){
      if(!integrated){e.before(toolbar,{html:true});integrated=true;}
    }};
    rewrite.on("header",landmark).on("main",landmark);
    let fallback=false;
    rewrite.onDocument({comments(comment){
      const marker=comment.text.trim();
      if(marker==="to-pages:back-link:start"){fallback=true;comment.remove();}
      if(marker==="to-pages:back-link:end"){fallback=false;comment.remove();}
    },end(end){if(!integrated)end.append(toolbar,{html:true});}});
    for(const tag of ["style","a","script"])
      rewrite.on(tag,{element(e){if(fallback)e.remove();}});
  }
  // The managed homepage already has a header; keep owner actions in that
  // header instead of adding a second full-width toolbar.
  if(isHome)rewrite.on(".topbar-inner #sidebar-toggle",{element(e){
    if(!integrated){e.before(toolbar,{html:true});integrated=true;}
  }});
  // Only the authenticated homepage gets the current lightweight catalog.
  // The committed managed HTML, static fallback, and full-text index keep
  // their independent refresh cadence; raw machine verification stays exact.
  if(p==="index.html"){
    const live=JSON.stringify(archiveIndex).replace(/</g,"\\u003c");
    rewrite.on('script#archive-data[type="application/json"]',{element(e){e.setInnerContent(live,{html:true});}});
  }
  return common(rewrite.transform(res));
}
async function checkedAsset(env,path,file,info){
  const res=await env.ASSETS.fetch(assetRequest(env,path+"/"+file));
  if(res.status!==200)throw new Error("snapshot source unavailable");
  const bytes=await res.arrayBuffer();
  if(bytes.byteLength!==info.bytes||await digest(bytes)!==info.sha256)throw new Error("snapshot source version mismatch");
  return bytes;
}
function selectedImage(raw,env,path,files){
  if(!raw)return null;
  if(/^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i.test(raw))return {inline:raw};
  let u;
  try{u=new URL(raw,ownerOrigin(env)+"/"+path+"/");}catch{return null;}
  if(u.origin!==ownerOrigin(env))return null;
  const prefix="/"+path+"/";
  if(!u.pathname.startsWith(prefix))throw new Error("image outside selected report");
  let name;
  try{name=decodeURIComponent(u.pathname.slice(prefix.length));}catch{throw new Error("invalid image reference");}
  if(!pathOK(name)||name==="index.html"||!own(files,name)||!files[name].type.startsWith("image/"))throw new Error("image is not in report allowlist");
  return {name,fragment:u.hash};
}
const REMOVE=new Set(["script","iframe","frame","frameset","object","embed","portal","form","input","textarea","select","button","base","link","video","audio","source","track","template","noscript","foreignobject","animate","animatetransform","set"]);
async function staticSnapshot(env,path,report,source,expiresAt,renderVersion=1){
  const selected=new Set();
  const fallback=renderVersion===FALLBACK_VERSION;
  let missing=false;
  const rewrite=new HTMLRewriter()
    .on("*",{element(el){
      const name=el.tagName.toLowerCase();
      const id=el.getAttribute("id");
      const enhanced=componentVersion(renderVersion);
      const control=enhanced&&el.getAttribute("data-tp-control")==="1"&&(
        (name==="button"&&el.getAttribute("type")==="button")||
        (name==="input"&&["range","search","checkbox"].includes(el.getAttribute("type"))));
      if((REMOVE.has(name)&&!control)||id==="to-pages-back-link"||id==="lp-owner-tools"||
         (name==="meta"&&el.hasAttribute("http-equiv"))){el.remove();return;}
      for(const [attr] of [...el.attributes]){
        const key=attr.toLowerCase();
        if(key.startsWith("on")||["srcset","ping","action","formaction","target","download","poster","srcdoc","background"].includes(key)||(enhanced&&["form","autofocus"].includes(key)))el.removeAttribute(attr);
      }
      for(const attr of ["href","xlink:href","src"]){
        const raw=el.getAttribute(attr);
        if(raw===null)continue;
        if((name==="a"||name==="use")&&raw.startsWith("#"))continue;
        if(enhanced&&name==="a"&&attr==="href"&&el.getAttribute("data-tp-citation")==="1"&&citationURL(raw)){
          el.setAttribute("rel","noreferrer noopener");el.setAttribute("referrerpolicy","no-referrer");continue;
        }
        if((name==="img"&&attr==="src")||(name==="image"&&attr!=="src")){
          try{
            const image=selectedImage(raw,env,path,report.files);
            if(image?.inline){el.setAttribute(attr,image.inline);continue;}
            if(fastVersion(renderVersion)&&!image?.inline)missing=true;
            if(image?.name){
              selected.add(image.name);
              el.setAttribute(attr,image.name+(image.fragment||""));
              continue;
            }
          }catch{
            missing=true;
            if(fallback){
              el.setAttribute("data-lp-image-unavailable","1");
              if(name==="img"){
                el.setAttribute("alt",(el.getAttribute("alt")||"图片")+"（分享中不可用）");
                el.setAttribute("title","图片未随报告发布或不在分享范围内");
              }
            }
          }
        }
        el.removeAttribute(attr);
      }
    }})
    .on("body",{element(el){
      // Only this server-generated link leaves the sandboxed share. The
      // original URL is still protected by the normal owner authentication.
      const original=renderVersion>=2
        ?' · <a id="lp-original-report" href="'+esc(ownerOrigin(env)+"/"+path+"/")+'" rel="noreferrer" referrerpolicy="no-referrer" style="color:inherit;text-decoration:underline;display:inline-block;padding:6px 0">'+(fastVersion(renderVersion)?"原始报告（部署后可访问，需要密码）":"原始报告（需要密码）")+'</a>'
        :"";
      el.prepend('<div style="font:14px/1.5 system-ui;padding:12px 16px;border-bottom:1px solid #aaa;overflow-wrap:anywhere">Lemon Pages · '+(fastVersion(renderVersion)?"Commit 快照分享":fallback?"降级静态分享（部分图片不可用）":"临时分享")+' · 到期 '+esc(new Date(expiresAt).toISOString())+original+'</div>',{html:true});
      if(componentVersion(renderVersion))el.append('<script data-to-pages-report-script="components-v1">'+COMPONENTS_V1+'</script>',{html:true});
    }});
  const res=rewrite.transform(new Response(source,{headers:{"Content-Type":"text/html; charset=utf-8"}}));
  const body=await res.arrayBuffer();
  if(missing&&!fallback)throw new Error("required local image missing from share allowlist");
  if(body.byteLength>25*1024*1024||selected.size>100)throw new Error("snapshot size limit");
  let total=body.byteLength;
  for(const f of selected)total+=report.files[f].bytes;
  if(total>64*1024*1024)throw new Error("snapshot size limit");
  return {body,selected};
}
const registry=env=>env.SHARES.get(env.SHARES.idFromName("lemon-pages-share-registry-v1"));
const shareToken=async (env,id)=>id+"."+await tag(env,"share/v1:"+id);
const shareUrl=async (env,id)=>shareOrigin(env)+"/s/"+await shareToken(env,id)+"/";
async function getRecord(env,id){
  if(!shareId(id))return null;
  const r=await registry(env).read(id);
  if(!r||r.id!==id||!Number.isSafeInteger(r.expiresAt)||!r.files||typeof r.files!=="object")return null;
  return r;
}
// The link binds the original HTML and every referenced image, not a mutable
// report URL. Replacing any shared content invalidates the whole link.
// Publishing unrelated reports or changing catalog labels does not affect it.
function currentReport(record){
  if(!record||!configuredReport(record.path))return null;
  const report=reports[record.path];
  if(report.files["index.html"].sha256!==record.sourceSha256)return null;
  for(const [name,info] of Object.entries(record.files)){
    if(name==="index.html")continue;
    const live=own(report.files,name)?report.files[name]:null;
    if(!live||live.sha256!==info.sha256||live.bytes!==info.bytes||live.type!==info.type)return null;
  }
  return report;
}
const isHome=r=>r?.kind==="live-home"&&r.path==="home";
const isCommitSnapshot=r=>r?.kind==="commit-snapshot"&&pathOK(r.path)&&r.path.startsWith("reports/")&&/^[0-9a-f]{40}$/.test(r.commit||"");
const active=r=>r&&!r.revokedAt&&r.expiresAt>Date.now()&&(isHome(r)||isCommitSnapshot(r)||!!currentReport(r));
const browserSharePath=p=>p==="home"||configuredReport(p);
const shareTarget=p=>p==="home"?{title:"柠檬集 · 首页",version:"实时首页"}:{...reports[p],interactive:interactiveEligible(reports[p])};
function homeOptions(params){
  const view=params.get("view")==="recent"?"recent":"directory";
  const sort=params.get("sort")==="created"?"created":"updated";
  const raw=params.get("limit");
  return {view,sort,limit:["10","20","50","100","all"].includes(raw)?raw:"10"};
}
async function createHomeShare(env,minutes,options){
  const createdAt=Date.now();
  const record={id:random(16),kind:"live-home",path:"home",title:"柠檬集 · 首页",
    version:"实时首页",createdAt,expiresAt:createdAt+minutes*60000,revokedAt:null,files:{},options};
  await registry(env).insert(record);
  return record;
}
async function createShare(env,path,minutes,mode="static"){
  const report=reports[path];
  const id=random(16);
  const createdAt=Date.now(),expiresAt=createdAt+minutes*60000;
  const source=await checkedAsset(env,path,"index.html",report.files["index.html"]);
  // All alternatives are prepared before the single registry mutation.
  // Authentication, source integrity and registry errors never trigger retries.
  let renderVersion,prepared,autoFallback=false;
  const interactive=()=>{
    if(!interactiveEligible(report))throw new Error("interactive share requires a single HTML file");
    renderVersion=INTERACTIVE_VERSION;
    return {body:interactiveShell(env,{path,title:report.title,expiresAt,autoFallback}),selected:new Set()};
  };
  if(mode==="interactive"){
    prepared=interactive();
  }else{
    renderVersion=chooseRenderVersion(source,false);
    try{prepared=await staticSnapshot(env,path,report,source,expiresAt,renderVersion);}
    catch{
      autoFallback=true;
      try{prepared=interactive();}
      catch{
        renderVersion=FALLBACK_VERSION;
        prepared=await staticSnapshot(env,path,report,source,expiresAt,renderVersion);
      }
    }
  }
  const {body,selected}=prepared;
  const files={"index.html":{type:"text/html; charset=utf-8",sha256:await digest(body),bytes:body.byteLength}};
  // build.py has verified the exact deployment asset inventory. Each referenced
  // image is checked again by hash before being served. Avoid one subrequest per
  // image at creation, which would exceed Workers Free's request budget.
  for(const f of [...selected].sort())files[f]=report.files[f];
  if(expiresAt<=Date.now())throw new Error("share preparation exceeded TTL");
  const record={id,path,title:report.title,version:report.version,createdAt,expiresAt,revokedAt:null,
    sourceSha256:report.files["index.html"].sha256,renderVersion,files,...(autoFallback?{autoFallback:true}:{})};
  await registry(env).insert(record);
  return record;
}
async function prepareCommitShare(env,path,commit,expected,fetcher){
  // Resolve only a currently registered report on the fixed GitHub main
  // commit. This operation does not rely on the deployed asset manifest.
  const source=await commitSource(path,commit,expected,fetcher);
  const createdAt=Date.now(),expiresAt=createdAt+DAY;
  const renderVersion=chooseRenderVersion(source.bytes,true);
  const {body,selected}=await staticSnapshot(env,path,source.report,source.bytes,expiresAt,renderVersion);
  if(selected.size||body.byteLength===0||body.byteLength>512*1024)throw new Error("snapshot unsupported");
  const files={"index.html":{type:"text/html; charset=utf-8",sha256:await digest(body),bytes:body.byteLength}};
  return {record:{id:random(16),kind:"commit-snapshot",path,commit,title:source.report.title,
    version:source.report.version+" · Commit "+commit.slice(0,8),createdAt,expiresAt,revokedAt:null,
    sourceSha256:expected,renderVersion,files},body};
}
async function receiveShare(req,env,url){
  if(!["GET","HEAD"].includes(req.method))return invalidShare(env);
  // Do not resolve arbitrary paths, use an exact per-share manifest.
  const m=/^\/s\/([0-9a-f]{32})\.([0-9a-f]{64})\/(.*)$/.exec(url.pathname);
  if(!m||!await validTag(env,"share/v1:"+m[1],m[2]))return invalidShare(env);
  const record=await getRecord(env,m[1]);
  if(!active(record))return invalidShare(env);
  if(isHome(record)){
    if(m[3]!==""&&m[3]!=="index.html")return invalidShare(env);
    const options=homeOptions(new URLSearchParams({...record.options,...Object.fromEntries(url.searchParams)}));
    const body=liveHome(homeIndex,options,ownerOrigin(env),record.expiresAt);
    if(!active(await getRecord(env,record.id)))return invalidShare(env);
    return common(new Response(req.method==="HEAD"?null:body,{headers:{"Content-Type":"text/html; charset=utf-8"}}),
      {"Content-Security-Policy":shareCsp(env)});
  }
  if(url.search)return invalidShare(env);
  const name=m[3]||"index.html";
  if(isInteractive(record)){
    if(isCommitSnapshot(record)||!["index.html","interactive.html"].includes(name))return invalidShare(env);
    try{
      const report=currentReport(record);
      if(!interactiveEligible(report))return invalidShare(env);
      const source=await checkedAsset(env,record.path,"index.html",report.files["index.html"]);
      const frame=name==="interactive.html";
      const body=frame?source:interactiveShell(env,record);
      const info=record.files["index.html"];
      if(!frame&&(body.byteLength!==info.bytes||await digest(body)!==info.sha256))return invalidShare(env);
      if(!active(await getRecord(env,record.id)))return invalidShare(env);
      return common(new Response(req.method==="HEAD"?null:body,{headers:{"Content-Type":"text/html; charset=utf-8"}}),{
        "Content-Security-Policy":frame?interactiveFrameCsp(env):interactiveShellCsp(env,m[1]+"."+m[2]),
        "X-Frame-Options":frame?"SAMEORIGIN":"DENY"
      });
    }catch{return invalidShare(env);}
  }
  if(!pathOK(name)||!own(record.files,name))return invalidShare(env);
  const info=record.files[name];
  if(!info||typeof info.type!=="string"||!(name==="index.html"?info.type==="text/html; charset=utf-8":info.type.startsWith("image/")))return invalidShare(env);
  if(isCommitSnapshot(record)){
    if(name!=="index.html"||Object.keys(record.files).length!==1)return invalidShare(env);
    try{
      const body=await registry(env).readSnapshot(record.id);
      if(!body||body.byteLength!==info.bytes||await digest(body)!==info.sha256)return invalidShare(env);
      if(!active(await getRecord(env,record.id)))return invalidShare(env);
      return common(new Response(req.method==="HEAD"?null:body,{headers:{"Content-Type":info.type}}),
        {"Content-Security-Policy":await reportShareCsp(env,m[1]+"."+m[2],record.renderVersion)});
    }catch{return invalidShare(env);}
  }
  const report=currentReport(record);
  let bytes;
  try{
    if(name==="index.html"){
      const source=await checkedAsset(env,record.path,name,report.files[name]);
      const result=await staticSnapshot(env,record.path,report,source,record.expiresAt,record.renderVersion??1);
      if(result.selected.size!==Object.keys(record.files).length-1||
         [...result.selected].some(f=>!own(record.files,f)))return invalidShare(env);
      bytes=result.body;
      if(bytes.byteLength!==info.bytes||await digest(bytes)!==info.sha256)return invalidShare(env);
    }else{
      bytes=await checkedAsset(env,record.path,name,info);
    }
  }catch{return invalidShare(env);}
  // Read strongly consistent authorization again after fetching bytes.
  if(!active(await getRecord(env,record.id)))return invalidShare(env);
  // The document is sandboxed and therefore has an opaque origin. Its explicitly
  // authorized image subresources must be embeddable from that origin. common()
  // installs owner-safe defaults; pass the narrow exception as an explicit override.
  // Only after token, lifetime and per-share manifest checks have succeeded.
  const image=name!=="index.html";
  const policy=image
    ?"default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; sandbox"
    :await reportShareCsp(env,m[1]+"."+m[2],record.renderVersion);
  return common(new Response(req.method==="HEAD"?null:bytes,{headers:{"Content-Type":info.type}}),{
    "Content-Security-Policy":policy,
    "Cross-Origin-Resource-Policy":image?"cross-origin":"same-origin"
  });
}
async function admin(req,env,url,fetcher){
  const path=url.pathname,method=req.method;
  if(path==="/__lp/login"){
    if(method==="GET")return html(loginPage(nextPath(url.searchParams.get("next")||"/",env)));
    if(method!=="POST")return text("Method not allowed",405);
    if(req.headers.get("Origin")!==ownerOrigin(env))return text("Forbidden",403);
    if(!await throttle(req,env))return html(loginPage("/","尝试次数过多，请稍后再试。"),429);
    let form;try{form=await readForm(req);}catch{return text("Invalid request",400);}
    const next=nextPath(form.get("next"),env);
    if(!await passwordMatches(env,form.get("password")))return html(loginPage(next,"密码错误。"),401);
    return redirect(next,sessionCookie(await sessionValue(env),SESSION_TTL/1000));
  }
  // The owner password authorizes raw verification and this one narrowly
  // scoped publish operation, never a browser session or general share API.
  if(req.headers.has("Authorization")){
    const commitShare=path==="/__lp/publish-commit-share"&&method==="POST";
    const shareCapability=path==="/__lp/publish-commit-share"&&method==="GET";
    const interactiveShare=path==="/__lp/publish-interactive-share"&&method==="POST";
    const publishShare=(path==="/__lp/publish-share"&&method==="POST")||commitShare||interactiveShare;
    if(!publishShare&&!shareCapability&&(path.startsWith("/__lp/")||!["GET","HEAD"].includes(method)))return text("Forbidden",403);
    if((publishShare||shareCapability)&&(req.headers.has("Origin")||req.headers.has("Cookie")||
       req.headers.get("X-To-Pages-Publish")!=="1"||url.search))return text("Forbidden",403);
    if(!await passwordMatches(env,basicPassword(req.headers.get("Authorization")))){
      if(!await throttle(req,env))return text("Too many attempts",429);
      return text("Unauthorized",401);
    }
    if(shareCapability){
      // Read-only authenticated negotiation: no source fetch, no grant insertion.
      return common(new Response(JSON.stringify({protocol:"commit-snapshot-v1",max_source_bytes:512*1024}),{status:200,headers:{"Content-Type":"application/json; charset=utf-8"}}));
    }
    if(publishShare){
      let form;try{form=await readForm(req);}catch{return text("Invalid request",400);}
      const p=form.get("path"),expected=form.get("source_sha256");
      if(!/^[0-9a-f]{64}$/.test(expected||""))return text("Invalid content digest",400);
      if(commitShare){
        const commit=form.get("commit");
        if(!pathOK(p)||!p.startsWith("reports/")||!(/^[0-9a-f]{40}$/).test(commit||"")||
           [...form.keys()].length!==3)return text("Invalid commit snapshot request",400);
        let prepared;
        try{prepared=await prepareCommitShare(env,p,commit,expected,fetcher);}
        catch{return text("Commit snapshot unavailable or unsupported",409);}
        // No fallback/retry is safe once this mutation starts.
        await registry(env).insertSnapshot(prepared.record,prepared.body);
        const record=prepared.record;
        const result={url:await shareUrl(env,record.id),expires_at:record.expiresAt,
          source_sha256:record.sourceSha256,content_sha256:record.files["index.html"].sha256,
          content_bytes:record.files["index.html"].bytes,kind:"commit-snapshot",commit};
        return common(new Response(JSON.stringify(result),{status:201,headers:{"Content-Type":"application/json; charset=utf-8"}}));
      }
      if(!configuredReport(p))return text("Only an individually registered report version may be shared",403);
      if(reports[p].files["index.html"].sha256!==expected)return text("Published version differs",409);
      if(interactiveShare&&([...form.keys()].length!==2||!interactiveEligible(reports[p])))
        return text("Interactive share requires one HTML file at most 512 KiB",400);
      try{
        const record=await createShare(env,p,1440,interactiveShare?"interactive":"static");
        const result={url:await shareUrl(env,record.id),expires_at:record.expiresAt,
          source_sha256:record.sourceSha256,content_sha256:record.files["index.html"].sha256,
          content_bytes:record.files["index.html"].bytes,mode:isInteractive(record)?"interactive":record.renderVersion===FALLBACK_VERSION?"fallback":"static",...(record.autoFallback?{auto_fallback:true}:{})};
        return common(new Response(JSON.stringify(result),{status:201,headers:{"Content-Type":"application/json; charset=utf-8"}}));
      }catch{return text(interactiveShare?"Cannot create interactive share":"Cannot create static share",409);}
    }
    return privateAsset(req,env,url,true);
  }
  if(!await hasSession(req,env)){
    if(method==="GET"&&(req.headers.get("Accept")||"").includes("text/html")){
      return html(loginPage(nextPath(path+url.search,env)),401);
    }
    return text("Unauthorized",401);
  }
  if(path.startsWith("/__lp/")){
    if(!["GET","POST"].includes(method))return text("Method not allowed",405);
    if(method==="POST"&&req.headers.get("Origin")!==ownerOrigin(env))return text("Forbidden",403);
    if(path==="/__lp/logout"&&method==="POST")return redirect("/",sessionCookie("",0));
    const nonce=random(16);
    if(path==="/__lp/share"&&method==="GET"){
      const p=url.searchParams.get("path");
      if(!browserSharePath(p))return text("Only the homepage or an individually registered report version may be shared",403);
      return html(shareForm(p,shareTarget(p),nonce,"",homeOptions(url.searchParams)),200,nonce);
    }
    if(path==="/__lp/shares"&&method==="POST"){
      let form;try{form=await readForm(req);}catch{return text("Invalid request",400);}
      const p=form.get("path");
      if(!browserSharePath(p))return text("Only the homepage or an individually registered report version may be shared",403);
      const mode=form.get("mode")??"static";
      if(!["static","interactive"].includes(mode)||(mode==="interactive"&&(p==="home"||!interactiveEligible(reports[p]))))
        return html(shareForm(p,shareTarget(p),nonce,"交互分享仅支持单文件 HTML（不超过 512 KiB）。",homeOptions(form)),400,nonce);
      const ttl=form.get("ttl"),raw=ttl==="custom"?form.get("minutes"):ttl;
      const minutes=/^[0-9]{1,5}$/.test(raw||"")?Number(raw):0;
      if((ttl!=="custom"&&!["60","1440","10080","43200"].includes(ttl))||minutes<1||minutes>MAX_TTL)
        return html(shareForm(p,shareTarget(p),nonce,"有效期必须为 1 分钟至 30 天。",homeOptions(form)),400,nonce);
      try{
        const record=p==="home"?await createHomeShare(env,minutes,homeOptions(form)):await createShare(env,p,minutes,mode);
        return html(createdPage(record,await shareUrl(env,record.id),nonce),201,nonce);
      }catch{return html(shareForm(p,shareTarget(p),nonce,"无法创建分享，请重试。",homeOptions(form)),409,nonce);}
    }
    if(path==="/__lp/shares"&&method==="GET"){
      const cursor=url.searchParams.get("cursor")||"";
      if(cursor&&!shareId(cursor))return text("Invalid cursor",400);
      const rows=await registry(env).listRecords(cursor);
      const items=[];
      for(const record of rows.records){
        const enabled=active(record);
        items.push({record,url:enabled?await shareUrl(env,record.id):"",
          status:record.revokedAt?"已撤销":record.expiresAt<=Date.now()?"已过期":enabled?"有效":"原报告已变更"});
      }
      items.sort((a,b)=>b.record.createdAt-a.record.createdAt);
      return html(listPage(items,rows.cursor,nonce),200,nonce);
    }
    if(path==="/__lp/revoke"&&method==="POST"){
      let form;try{form=await readForm(req);}catch{return text("Invalid request",400);}
      const id=form.get("id");
      if(!shareId(id)||!await registry(env).revoke(id))return text("Not found",404);
      return redirect("/__lp/shares");
    }
    return text("Not found",404);
  }
  return privateAsset(req,env,url);
}
export function createApp(fetcher=fetch){return {
  async fetch(request,env){
    try{
      const issues=configIssues(env);
      if(issues.length){
        // Fixed field labels only; never emit secret values, URLs or exception details.
        console.error("LP_CONFIG",issues.join(","));
        return text("Service unavailable\nLP_CONFIG: "+issues.join(", "),503);
      }
      const url=new URL(request.url);
      if(url.protocol!=="https:"||url.port)return text("Not found",404);
      if(url.hostname===env.SHARE_HOST)return await receiveShare(request,env,url);
      if(url.hostname===env.ADMIN_HOST){
        // Form POSTs from a no-referrer document may carry Origin: null.
        // Keep strict same-origin validation, but preserve the origin on owner pages.
        const response=await admin(request,env,url,fetcher);
        const headers=new Headers(response.headers);
        headers.set("Referrer-Policy","same-origin");
        return new Response(response.body,{status:response.status,headers});
      }
      return text("Not found",404);
    }catch{
      // Do not emit request URLs, credentials, report content or capability tokens.
      console.error("LP_RUNTIME");
      return text("Service unavailable\nLP_RUNTIME",503);
    }
  }
};}
export default createApp();

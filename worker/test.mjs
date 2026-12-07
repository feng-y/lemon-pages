import {test} from "node:test";
import assert from "node:assert/strict";
import {Miniflare} from "miniflare";
import {readFile} from "node:fs/promises";
import {createHmac,createHash} from "node:crypto";
import {configIssues} from "./config.mjs";

const OWNER="https://pages.lemonyhn.top",SHARE="https://share.lemonyhn.top";
const PW="synthetic-owner-password";
const fixture=await readFile(new URL("./fixtures/public/reports/a/index.html",import.meta.url),"utf8");
const mf=new Miniflare({modules:true,modulesRoot:process.cwd(),scriptPath:"worker/test-entry.mjs",compatibilityDate:"2025-09-01",
  bindings:{OWNER_PASSWORD:PW,AUTH_KEY:"ab".repeat(32),ADMIN_HOST:"pages.lemonyhn.top",SHARE_HOST:"share.lemonyhn.top"},
  durableObjects:{SHARES:{className:"ShareRegistry",useSQLite:true}},modulesRules:[{type:"Text",include:["**/*.html","**/*.svg"],fallthrough:true},{type:"ESModule",include:["**/*.mjs"],fallthrough:true}]});
const request=(url,opts={})=>mf.dispatchFetch(url,{redirect:"manual",...opts});
const post=(path,data,cookie="",origin=OWNER)=>request(OWNER+path,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",Origin:origin,Cookie:cookie},body:new URLSearchParams(data)});
const get=(path,cookie="",headers={})=>request(OWNER+path,{headers:{Cookie:cookie,Accept:"text/html",...headers}});
let cookie,link,second;

test("config diagnostics identify missing bindings and malformed secrets without disclosing values",()=>{
  const valid={OWNER_PASSWORD:PW,AUTH_KEY:"ab".repeat(32),ADMIN_HOST:"owner.example",SHARE_HOST:"share.example",ASSETS:{},SHARES:{},LOGIN_LIMITER:{}};
  assert.deepEqual(configIssues(valid),[]);
  for(const key of Object.keys(valid)){
    const env={...valid};delete env[key];
    assert.deepEqual(configIssues(env),[key+"_MISSING"]);
  }
  assert.deepEqual(configIssues({...valid,OWNER_PASSWORD:"short",AUTH_KEY:"bad-key"}),["OWNER_PASSWORD_LENGTH","AUTH_KEY_FORMAT"]);
  assert.deepEqual(configIssues({...valid,SHARE_HOST:valid.ADMIN_HOST}),["HOST_CONFLICT"]);
});

test("invalid runtime config fails closed and returns only safe reason codes",async()=>{
  const broken=new Miniflare({modules:true,modulesRoot:process.cwd(),scriptPath:"worker/test-entry.mjs",compatibilityDate:"2025-09-01",
    bindings:{OWNER_PASSWORD:"short",ADMIN_HOST:"pages.lemonyhn.top",SHARE_HOST:"share.lemonyhn.top"},
    durableObjects:{SHARES:{className:"ShareRegistry",useSQLite:true}},modulesRules:[{type:"Text",include:["**/*.html","**/*.svg"],fallthrough:true},{type:"ESModule",include:["**/*.mjs"],fallthrough:true}]});
  try{
    const response=await broken.dispatchFetch(OWNER+"/reports/a/",{headers:{Accept:"text/html"}});
    assert.equal(response.status,503);
    assert.equal(await response.text(),"Service unavailable\nLP_CONFIG: OWNER_PASSWORD_LENGTH, AUTH_KEY_MISSING");
    assert.match(response.headers.get("cache-control"),/no-store/);
  }finally{await broken.dispose();}
});

test("all private routes denied before password, wrong password, host fail-closed",async()=>{
  for(const p of ["/","/reports/a/","/reports/a/index.html","/reports/a/pixel.svg","/index.html","/__lp/shares","/reports/b/"]){
    const r=await get(p);assert.equal(r.status,401);assert.equal(r.headers.get("referrer-policy"),"same-origin");assert.doesNotMatch(await r.text(),/PRIVATE_A|PRIVATE_B|PRIVATE_INDEX/);
  }
  assert.equal((await request("https://unrecognized.example/reports/a/")).status,404);
  assert.equal((await post("/__lp/login",{password:"wrong",next:"/reports/a/"})).status,401);
  assert.equal((await post("/__lp/login",{password:PW,next:"/reports/a/"},"",SHARE)).status,403);
  assert.equal((await post("/__lp/login",{password:PW,next:"/reports/a/"},"","null")).status,403);
  const r=await post("/__lp/login",{password:PW,next:"/reports/a/?tab=1"});
  assert.equal(r.status,303);assert.equal(r.headers.get("location"),"/reports/a/?tab=1");
  const value=r.headers.get("set-cookie");assert.match(value,/Secure; HttpOnly; SameSite=Lax/);assert.doesNotMatch(value,/Domain=/i);
  cookie=value.split(";")[0];
  assert.equal((await post("/__lp/login",{password:PW,next:"//evil.example/"})).headers.get("location"),"/");
});
test("private original URL, homepage share control, raw machine bytes",async()=>{
  const home=await(await get("/",cookie)).text();assert.match(home,/PRIVATE_INDEX/);assert.match(home,/__lp\/share\?path=home/);
  assert.equal((home.match(/id="lp-owner-tools"/g)||[]).length,1);
  assert.match(home,/<header class="topbar">[\s\S]*id="lp-owner-tools" class="lp-home-tools"[\s\S]*id="sidebar-toggle"[\s\S]*<\/header>/);
  const a=await(await get("/reports/a/",cookie)).text();assert.match(a,/PRIVATE_A/);assert.match(a,/__lp\/share\?path=reports%2Fa/);
  assert.match(a,/返回首页/);assert.doesNotMatch(a,/返回导航|分享管理|退出|window.oldNav|to-pages-back-link/);
  const fragment=await(await get("/reports/b/",cookie)).text();
  assert.match(fragment,/<nav id="lp-owner-tools"[^]*?<\/nav><main>/);
  assert.equal((fragment.match(/id="lp-owner-tools"/g)||[]).length,1);
  const raw=await get("/reports/a/index.html","",{Authorization:"Basic "+Buffer.from("lemon:"+PW).toString("base64")});
  assert.equal(raw.status,200);assert.equal(await raw.text(),fixture);
  assert.equal((await get("/__lp/shares","",{Authorization:"Basic "+Buffer.from("lemon:"+PW).toString("base64")})).status,403);
  assert.equal((await get("/reports/a/","",{Authorization:"Basic "+Buffer.from("lemon:wrong").toString("base64")})).status,401);
  assert.equal((await get("/reports/a/",cookie.slice(0,-1)+"z")).status,401);
});
test("owner homepage projects latest catalog without rebuilding stored homepage",async()=>{
  const home=await get("/?view=recent",cookie);assert.equal(home.status,200);
  const body=await home.text();
  const topics=JSON.parse(body.match(/<script id="archive-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const rook=topics.find(t=>t.id==="rook-kanban-issue-ui");
  assert.ok(rook);assert.equal(rook.project,"Rook");
  assert.deepEqual(rook.versions.map(v=>v.label),["v3","v2"]);
  assert.equal(rook.versions[0].href,"./reports/rook-kanban-issue-ui-v3/");
  assert.match(body,/"stale":"unchanged"/);
  const raw=await get("/index.html","",{Authorization:"Basic "+Buffer.from("lemon:"+PW).toString("base64")});
  assert.match(await raw.text(),/<script id="archive-data" type="application\/json">\[\]<\/script>/);
  const anonymous=await get("/?view=recent");assert.equal(anonymous.status,401);
  assert.doesNotMatch(await anonymous.text(),/rook-kanban-issue-ui/);
});
test("only registered report can be shared, CSRF, TTL",async()=>{
  for(const p of ["","index.html","/","reports/unknown","reports/a/index.html","reports/a/../b","reports/a/nested"]){
    assert.equal((await post("/__lp/shares",{path:p,ttl:"60"},cookie)).status,403);
  }
  assert.equal((await post("/__lp/shares",{path:"reports/a",ttl:"60"},cookie,SHARE)).status,403);
  assert.equal((await post("/__lp/shares",{path:"reports/a",ttl:"custom",minutes:"43201"},cookie)).status,400);
  assert.equal((await post("/__lp/shares",{path:"reports/a",ttl:"60"})).status,401);
});
test("share is independent, sanitized and only actual referenced asset",async()=>{
  for(let i=0;i<2;i++){
    const r=await post("/__lp/shares",{path:"reports/a",ttl:"60"},cookie);
    assert.equal(r.status,201,await r.clone().text());
    const s=await r.text(),url=s.match(/https:\/\/share\.lemonyhn\.top\/s\/[a-f0-9.]+\//)?.[0];assert.ok(url);
    if(i===0)link=url;else second=url;
  }
  assert.notEqual(link,second);
  const r=await request(link);assert.equal(r.status,200);
  assert.match(r.headers.get("cache-control"),/no-store/);
  assert.equal(r.headers.get("referrer-policy"),"no-referrer");
  assert.match(r.headers.get("content-security-policy"),/sandbox/);
  const body=await r.text();assert.match(body,/PRIVATE_A/);assert.doesNotMatch(body,/PRIVATE_B|<script|__lp\/|href="\/reports\/b|https:\/\/external.example|onerror=/);
  assert.equal(r.headers.get("cross-origin-resource-policy"),"same-origin");
  assert.match(body,/id="lp-original-report" href="https:\/\/pages\.lemonyhn\.top\/reports\/a\/" rel="noreferrer"/);
  assert.equal((await request(OWNER+"/reports/a/",{headers:{Accept:"text/html"}})).status,401);
  const image=await request(link+"pixel.svg");
  assert.equal(image.status,200);
  assert.equal(image.headers.get("cross-origin-resource-policy"),"cross-origin");
  assert.equal(image.headers.get("content-type"),"image/svg+xml");
  assert.match(image.headers.get("content-security-policy"),/sandbox/);
  assert.match(image.headers.get("cache-control"),/no-store/);
  assert.equal(image.headers.get("access-control-allow-origin"),null);
  assert.equal(await image.text(),await readFile(new URL("./fixtures/public/reports/a/pixel.svg",import.meta.url),"utf8"));
  const head=await request(link+"pixel.svg",{method:"HEAD"});
  assert.equal(head.headers.get("cross-origin-resource-policy"),"cross-origin");
  assert.equal(await head.text(),"");
  const ownImage=await get("/reports/a/pixel.svg",cookie);
  assert.equal(ownImage.headers.get("cross-origin-resource-policy"),"same-origin");
  assert.equal((await request(link+"unreferenced.svg")).headers.get("cross-origin-resource-policy"),"same-origin");
  for(const p of ["unreferenced.svg","../","../../reports/b/","%2e%2e%2freports/b/","%70ixel.svg","index.html?x=1","nested/index.html","other.html","../../../__lp/shares"]){
    assert.equal((await request(link+p)).status,404,p);
  }
  assert.equal((await request(link.replace(SHARE,OWNER))).status,401);
  assert.equal((await request(link.replace(/([a-f0-9])\/$/,(m,x)=>(x==="a"?"b":"a")+"/"))).status,404);
  assert.equal((await request(SHARE+"/")).status,404);
  assert.equal((await request(SHARE+"/reports/a/")).status,404);
});
test("revocation and expiry affect all resources, independent links remain valid",async()=>{
  const id=new URL(link).pathname.split("/")[2].split(".")[0];
  assert.equal((await post("/__lp/revoke",{id},cookie)).status,303);
  assert.equal((await request(link)).status,404);
  const revokedImage=await request(link+"pixel.svg");
  assert.equal(revokedImage.status,404);
  assert.equal(revokedImage.headers.get("cross-origin-resource-policy"),"same-origin");
  assert.equal((await request(second)).status,200);
  const ns=await mf.getDurableObjectNamespace("SHARES");
  const stub=ns.get(ns.idFromName("lemon-pages-share-registry-v1"));
  const id2=new URL(second).pathname.split("/")[2].split(".")[0];
  const record=await stub.read(id2);
  assert.equal(record.renderVersion,2);
  assert.equal(Object.keys(record.files).sort().join(","),"index.html,pixel.svg");
  const makeLink=id=>SHARE+"/s/"+id+"."+createHmac("sha256",Buffer.from("ab".repeat(32),"hex")).update("share/v1:"+id).digest("hex")+"/";
  const expired={...record,id:"c".repeat(32),createdAt:Date.now()-120000,expiresAt:Date.now()-60000};
  await stub.insert(expired);
  assert.equal((await request(makeLink(expired.id))).status,404);
  assert.equal((await request(makeLink(expired.id)+"pixel.svg")).status,404);
  const altered={...record,id:"d".repeat(32),sourceSha256:"0".repeat(64)};
  await stub.insert(altered);
  assert.equal((await request(makeLink(altered.id))).status,404);
  assert.equal((await request(makeLink(altered.id)+"pixel.svg")).status,404);
  const changedAsset={...record,id:"e".repeat(32),files:{...record.files,"pixel.svg":{...record.files["pixel.svg"],sha256:"f".repeat(64)}}};
  await stub.insert(changedAsset);
  assert.equal((await request(makeLink(changedAsset.id))).status,404);
  assert.equal((await request(makeLink(changedAsset.id)+"pixel.svg")).status,404);
  assert.equal((await request(second)).status,200);
  assert.match(await(await get("/__lp/shares",cookie)).text(),/已撤销/);
  assert.match(await(await get("/__lp/shares",cookie)).text(),/已过期/);
  assert.match(await(await get("/__lp/shares",cookie)).text(),/原报告已变更/);
});
test("publish-only machine share is 24 hours, version bound and readable without credentials",async()=>{
  const auth="Basic "+Buffer.from("lemon:"+PW).toString("base64");
  const hash=createHash("sha256").update(fixture).digest("hex");
  const machine=(data,headers={})=>request(OWNER+"/__lp/publish-share",{method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded","X-To-Pages-Publish":"1",Authorization:auth,...headers},
    body:new URLSearchParams(data)});
  const data={path:"reports/a",source_sha256:hash};
  assert.equal((await machine({...data,path:"index.html"})).status,403);
  assert.equal((await machine({...data,source_sha256:"0".repeat(64)})).status,409);
  assert.equal((await machine(data,{Origin:OWNER})).status,403);
  assert.equal((await machine(data,{Cookie:cookie})).status,403);
  assert.equal((await machine(data,{"X-To-Pages-Publish":""})).status,403);
  assert.equal((await machine(data,{Authorization:"Basic "+Buffer.from("lemon:wrong").toString("base64")})).status,401);
  assert.equal((await post("/__lp/publish-share",data,cookie)).status,404);
  const before=Date.now(),res=await machine(data);
  assert.equal(res.status,201);assert.equal(res.headers.get("set-cookie"),null);
  const result=await res.json();
  assert.ok(result.expires_at>=before+86400000&&result.expires_at<=Date.now()+86400000);
  assert.equal(result.source_sha256,hash);
  const shared=await request(result.url);
  assert.equal(shared.status,200);
  const bytes=Buffer.from(await shared.arrayBuffer());
  assert.equal(bytes.length,result.content_bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),result.content_sha256);
  assert.match(bytes.toString(),/PRIVATE_A/);assert.doesNotMatch(bytes.toString(),/PRIVATE_B/);
  assert.match(bytes.toString(),/id="lp-original-report" href="https:\/\/pages\.lemonyhn\.top\/reports\/a\/"/);
  assert.equal((await request(result.url+"pixel.svg")).status,200);
  assert.equal((await request(result.url+"unreferenced.svg")).status,404);
  assert.equal((await get("/__lp/shares","",{Authorization:auth})).status,403);
});
test("live homepage grant exposes metadata only, supports tabs and independent revocation",async()=>{
  const form=await get("/__lp/share?path=home&view=recent&limit=20",cookie);
  assert.equal(form.status,200);
  assert.match(await form.text(),/实时首页/);
  assert.equal((await post("/__lp/shares",{path:"home",ttl:"60"})).status,401);
  assert.equal((await post("/__lp/shares",{path:"home",ttl:"60"},cookie,SHARE)).status,403);
  const auth="Basic "+Buffer.from("lemon:"+PW).toString("base64");
  assert.equal((await request(OWNER+"/__lp/publish-share",{method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded","X-To-Pages-Publish":"1",Authorization:auth},
    body:new URLSearchParams({path:"home",source_sha256:"0".repeat(64)})})).status,403);
  const created=await post("/__lp/shares",{path:"home",ttl:"60",view:"recent",limit:"20"},cookie);
  assert.equal(created.status,201);
  const url=(await created.text()).match(/https:\/\/share\.lemonyhn\.top\/s\/[a-f0-9.]+\//)?.[0];
  assert.ok(url);
  const res=await request(url);
  assert.equal(res.status,200);
  assert.match(res.headers.get("content-security-policy"),/script-src 'none'/);
  assert.match(res.headers.get("cache-control"),/no-store/);
  const body=await res.text();
  assert.match(body,/Report A/);assert.match(body,/Report B/);
  assert.match(body,/class="topic"/);
  assert.doesNotMatch(body,/PRIVATE_A|PRIVATE_B|PRIVATE_INDEX|search-data|__lp\/|<script/);
  assert.match(await (await request(url+"?view=directory")).text(),/<details>/);
  assert.match(await (await request(url+"?view=recent&sort=created&limit=all")).text(),/Report A/);
  for(const p of ["reports/a/","reports/b/index.html","pixel.svg","__lp/shares"])assert.equal((await request(url+p)).status,404,p);
  assert.equal((await get("/reports/a/")).status,401);
  const head=await request(url,{method:"HEAD"});assert.equal(head.status,200);assert.equal(await head.text(),"");
  const id=new URL(url).pathname.split("/")[2].split(".")[0];
  const ns=await mf.getDurableObjectNamespace("SHARES");
  const stub=ns.get(ns.idFromName("lemon-pages-share-registry-v1"));
  const record=await stub.read(id);
  assert.equal(record.kind,"live-home");assert.deepEqual(record.files,{});
  assert.equal(record.sourceSha256,undefined);
  const expired={...record,id:"9".repeat(32),createdAt:Date.now()-120000,expiresAt:Date.now()-60000};
  await stub.insert(expired);
  const expiredURL=SHARE+"/s/"+expired.id+"."+createHmac("sha256",Buffer.from("ab".repeat(32),"hex")).update("share/v1:"+expired.id).digest("hex")+"/";
  assert.equal((await request(expiredURL)).status,404);
  assert.equal((await post("/__lp/revoke",{id},cookie)).status,303);
  assert.equal((await request(url)).status,404);
  assert.equal((await request(second)).status,200);
});
test("commit snapshot shares a new rich report before deployment with exact digest and revocation",async()=>{
  const auth="Basic "+Buffer.from("lemon:"+PW).toString("base64");
  const source='<!doctype html><html><body><h1>NEW_COMMIT_REPORT</h1><pre><code>const x = 1;</code></pre><math><mi>x</mi></math><table><tr><td>42</td></tr></table><svg viewBox="0 0 100 40"><text x="5" y="20">Ready</text></svg><script>alert(1)</script></body></html>';
  const sha=createHash("sha256").update(source).digest("hex");
  const commit="a".repeat(40),data={path:"reports/new",source_sha256:sha,commit};
  const machine=(value,headers={})=>request(OWNER+"/__lp/publish-commit-share",{method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded","X-To-Pages-Publish":"1",Authorization:auth,...headers},
    body:new URLSearchParams(value)});
  assert.equal((await get("/reports/new/",cookie)).status,404);
  assert.equal((await machine(data,{Authorization:"Basic "+Buffer.from("lemon:wrong").toString("base64")})).status,401);
  assert.equal((await machine(data,{Origin:OWNER})).status,403);
  assert.equal((await machine(data,{Cookie:cookie})).status,403);
  assert.equal((await machine(data,{"X-To-Pages-Publish":""})).status,403);
  assert.equal((await machine({...data,path:"reports/../b"})).status,400);
  assert.equal((await machine({...data,commit:"b".repeat(40)})).status,409);
  assert.equal((await machine({...data,source_sha256:"0".repeat(64)})).status,409);
  assert.equal((await machine({...data,path:"reports/unregistered"})).status,409);
  const external='<html><body><img src="https://example.invalid/asset.png"></body></html>';
  assert.equal((await machine({...data,path:"reports/external",source_sha256:createHash("sha256").update(external).digest("hex")})).status,409);
  const start=performance.now(),created=await machine(data);
  assert.equal(created.status,201);
  const receipt=await created.json();
  assert.equal(receipt.kind,"commit-snapshot");assert.equal(receipt.commit,commit);
  assert.equal(receipt.source_sha256,sha);
  const shared=await request(receipt.url);
  assert.equal(shared.status,200);
  const bytes=Buffer.from(await shared.arrayBuffer()),html=bytes.toString();
  assert.equal(bytes.length,receipt.content_bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),receipt.content_sha256);
  for(const value of ["NEW_COMMIT_REPORT","<code>const x = 1;</code>","<math>","<table>","<svg","Ready","Commit 快照分享","部署后可访问"])assert.ok(html.includes(value),value);
  assert.doesNotMatch(html,/<script|alert\(1\)|PRIVATE_A|PRIVATE_B/);
  assert.match(shared.headers.get("content-security-policy"),/script-src 'none'/);
  assert.equal((await request(receipt.url+"?x=1")).status,404);
  assert.equal((await request(receipt.url+"pixel.svg")).status,404);
  assert.equal((await get("/reports/new/",cookie)).status,404);
  console.log("COMMIT_SHARE_LOCAL_BENCHMARK",JSON.stringify({verified_ms:Math.round((performance.now()-start)*100)/100,owner_asset_status:404,scope:"Miniflare mocked GitHub; excludes real network and deployment"}));
  const id=new URL(receipt.url).pathname.split("/")[2].split(".")[0];
  const ns=await mf.getDurableObjectNamespace("SHARES");
  const stub=ns.get(ns.idFromName("lemon-pages-share-registry-v1"));
  const record=await stub.read(id);
  assert.equal(record.expiresAt-record.createdAt,86400000);
  assert.ok(await stub.readSnapshot(id));
  assert.equal((await post("/__lp/revoke",{id},cookie)).status,303);
  assert.equal((await request(receipt.url)).status,404);
  assert.equal(await stub.readSnapshot(id),null);
});
test("enhanced deployed and commit shares allow only the fixed offline helper",async()=>{
  const {COMPONENTS_V1}=await import("./components-v1.mjs");
  const source=await readFile(new URL("./fixtures/public/reports/components/index.html",import.meta.url));
  const auth="Basic "+Buffer.from("lemon:"+PW).toString("base64");
  const expected=createHash("sha256").update(source).digest("hex");
  const hash=createHash("sha256").update(COMPONENTS_V1).digest("base64");
  for(const fast of [false,true]){
    const form={path:"reports/components",source_sha256:expected};
    if(fast)form.commit="a".repeat(40);
    const created=await request(OWNER+(fast?"/__lp/publish-commit-share":"/__lp/publish-share"),{method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded","X-To-Pages-Publish":"1",Authorization:auth},
      body:new URLSearchParams(form)});
    assert.equal(created.status,201);
    const receipt=await created.json();
    const res=await request(receipt.url);
    assert.equal(res.status,200);
    const policy=res.headers.get("content-security-policy");
    assert.ok(policy.includes("script-src 'sha256-"+hash+"'"));
    assert.match(policy,/sandbox allow-scripts allow-downloads$/);
    assert.match(policy,/connect-src 'none'/);
    assert.match(policy,/form-action 'none'/);
    assert.doesNotMatch(policy,/allow-same-origin|allow-popups|unsafe-eval/);
    assert.equal(res.headers.get("referrer-policy"),"no-referrer");
    const html=await res.text();
    assert.equal(createHash("sha256").update(html).digest("hex"),receipt.content_sha256);
    assert.equal((html.match(/<script\b/g)||[]).length,1);
    assert.ok(html.includes(COMPONENTS_V1));
    assert.match(html,/data-tp-variable="n"/);
    assert.match(html,/data-tp-row=/);
    assert.match(html,/data-tp-columns=/);
    assert.match(html,/href="https:\/\/example\.com\/evidence"/);
    assert.doesNotMatch(html,/window\.attack|oninput=|href="javascript:|href="https:\/\/example\.com\/other"|<form/);
    const id=new URL(receipt.url).pathname.split("/")[2].split(".")[0];
    const ns=await mf.getDurableObjectNamespace("SHARES");
    const stub=ns.get(ns.idFromName("lemon-pages-share-registry-v1"));
    assert.equal((await stub.read(id)).renderVersion,fast?5:4);
    assert.equal((await post("/__lp/revoke",{id},cookie)).status,303);
    assert.equal((await request(receipt.url)).status,404);
  }
});
test("commit-share capability negotiation is authenticated and read-only",async()=>{
  const endpoint=OWNER+"/__lp/publish-commit-share";
  const auth="Basic "+Buffer.from("lemon:"+PW).toString("base64");
  const headers={Authorization:auth,"X-To-Pages-Publish":"1"};
  const ns=await mf.getDurableObjectNamespace("SHARES");
  const stub=ns.get(ns.idFromName("lemon-pages-share-registry-v1"));
  const snapshot=async()=>{
    const result=await stub.listRecords("");
    return {cursor:result.cursor,records:Array.from(result.records,r=>({id:r.id,path:r.path,createdAt:r.createdAt,revokedAt:r.revokedAt}))};
  };
  const before=await snapshot();
  const supported=await request(endpoint,{headers});
  assert.equal(supported.status,200);
  assert.deepEqual(await supported.json(),{protocol:"commit-snapshot-v1",max_source_bytes:524288});
  assert.equal((await request(endpoint,{headers:{...headers,Authorization:"Basic "+Buffer.from("lemon:wrong").toString("base64")}})).status,401);
  assert.equal((await request(endpoint,{headers:{...headers,Origin:OWNER}})).status,403);
  assert.equal((await request(endpoint,{headers:{...headers,Cookie:cookie}})).status,403);
  assert.equal((await request(endpoint,{headers:{Authorization:auth}})).status,403);
  assert.equal((await request(endpoint+"?x=1",{headers})).status,403);
  assert.deepEqual(await snapshot(),before);
});
test("explicit interactive Rook shares preserve source and revoke both routes",async()=>{
  const machine=(data,headers={})=>request(OWNER+"/__lp/publish-interactive-share",{method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded","X-To-Pages-Publish":"1",
      Authorization:"Basic "+Buffer.from("lemon:"+PW).toString("base64"),...headers},
    body:new URLSearchParams(data)});
  for(const version of ["v2","v3"]){
    const path="reports/rook-kanban-issue-ui-"+version;
    const source=await readFile(new URL("../public/"+path+"/index.html",import.meta.url));
    const data={path,source_sha256:createHash("sha256").update(source).digest("hex")};
    assert.equal((await machine({...data,extra:"1"})).status,400);
    assert.equal((await machine(data,{Origin:OWNER})).status,403);
    assert.equal((await machine({...data,source_sha256:"0".repeat(64)})).status,409);
    const created=await machine(data);assert.equal(created.status,201);
    const grant=await created.json();assert.equal(grant.mode,"interactive");
    const shell=await request(grant.url);assert.equal(shell.status,200);
    assert.match(shell.headers.get("Content-Security-Policy"),/frame-src https:\/\/share\.lemonyhn\.top\/s\//);
    const body=Buffer.from(await shell.arrayBuffer());
    assert.equal(createHash("sha256").update(body).digest("hex"),grant.content_sha256);
    assert.match(body.toString(),/<iframe[^>]*sandbox="allow-scripts"[^>]*src="interactive\.html"/);
    assert.doesNotMatch(body.toString(),/<script/);
    const frame=await request(grant.url+"interactive.html");assert.equal(frame.status,200);
    assert.deepEqual(Buffer.from(await frame.arrayBuffer()),source);
    const csp=frame.headers.get("Content-Security-Policy");
    assert.match(csp,/script-src 'unsafe-inline'/);assert.match(csp,/connect-src 'none'/);
    assert.match(csp,/sandbox allow-scripts$/);assert.doesNotMatch(csp,/allow-same-origin/);
    assert.equal((await request(grant.url+"other.html")).status,404);
    const id=new URL(grant.url).pathname.split("/")[2].split(".")[0];
    assert.equal((await post("/__lp/revoke",{id},cookie)).status,303);
    assert.equal((await request(grant.url)).status,404);
    assert.equal((await request(grant.url+"interactive.html")).status,404);
  }
});
test("default share selects static, isolated JS, then degraded static before inserting one grant",async()=>{
  const path="reports/missing-single";
  const source=await readFile(new URL("./fixtures/public/"+path+"/index.html",import.meta.url));
  const missingPath="reports/missing-assets";
  const missing=await readFile(new URL("./fixtures/public/"+missingPath+"/index.html",import.meta.url));
  const auth="Basic "+Buffer.from("lemon:"+PW).toString("base64");
  const machine=(path,source)=>request(OWNER+"/__lp/publish-share",{method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded","X-To-Pages-Publish":"1",Authorization:auth},
    body:new URLSearchParams({path,source_sha256:createHash("sha256").update(source).digest("hex")})});
  const ns=await mf.getDurableObjectNamespace("SHARES"),stub=ns.get(ns.idFromName("lemon-pages-share-registry-v1"));
  async function count(){
    let cursor="",n=0;
    do{const r=await stub.listRecords(cursor);n+=r.records.length;cursor=r.cursor;}while(cursor);
    return n;
  }
  for(const [p,src,mode] of [[path,source,"interactive"],[missingPath,missing,"fallback"]]){
    const before=await count();
    const response=await machine(p,src);
    assert.equal(response.status,201,await response.clone().text());
    const grant=await response.json();
    assert.equal(grant.mode,mode);
    assert.equal(grant.auto_fallback,true);
    assert.equal(await count(),before+1);
    const body=await request(grant.url);
    assert.equal(body.status,200);
    const html=await body.text();
    assert.equal(createHash("sha256").update(html).digest("hex"),grant.content_sha256);
    if(mode==="interactive"){
      assert.match(html,/sandbox="allow-scripts"/);
      const frame=await request(grant.url+"interactive.html");
      assert.equal(frame.status,200);
      assert.deepEqual(Buffer.from(await frame.arrayBuffer()),src);
      assert.match(frame.headers.get("content-security-policy"),/connect-src 'none'/);
    }else{
      assert.match(html,/FALLBACK_BODY/);
      assert.match(html,/降级静态分享/);
      assert.match(html,/data-lp-image-unavailable="1"/);
      assert.doesNotMatch(html,/src="missing.png"|src="..\/a\/pixel.svg"|<script/);
      assert.match(body.headers.get("content-security-policy"),/script-src 'none'/);
      assert.equal((await request(grant.url+"present.svg")).status,200);
      for(const name of ["missing.png","pixel.svg","interactive.html"])assert.equal((await request(grant.url+name)).status,404);
    }
    const id=new URL(grant.url).pathname.split("/")[2].split(".")[0];
    assert.equal((await post("/__lp/revoke",{id},cookie)).status,303);
    assert.equal((await request(grant.url)).status,404);
    assert.equal((await request(grant.url+"interactive.html")).status,404);
  }
  const created=await post("/__lp/shares",{path,ttl:"1440",mode:"static"},cookie);
  assert.equal(created.status,201);
  assert.match(await created.text(),/已自动切换交互分享/);
});
test("dispose",async()=>{await mf.dispose()});

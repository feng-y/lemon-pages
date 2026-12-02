import {Miniflare} from "miniflare";
import {webkit} from "@playwright/test";
import assert from "node:assert/strict";
import {createServer} from "node:https";
import {createHash} from "node:crypto";
import {lookup} from "node:dns/promises";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
const OWNER="https://owner.lemon-pages.test",SHARE="https://share.lemon-pages.test";
const PW="synthetic-owner-password";
const mf=new Miniflare({modules:true,scriptPath:"worker/test-entry.mjs",compatibilityDate:"2025-09-01",
  bindings:{OWNER_PASSWORD:PW,AUTH_KEY:"ab".repeat(32),ADMIN_HOST:"owner.lemon-pages.test",SHARE_HOST:"share.lemon-pages.test"},
  durableObjects:{SHARES:{className:"ShareRegistry",useSQLite:true}},modulesRules:[{type:"Text",include:["**/*.html","**/*.svg"],fallthrough:true},{type:"ESModule",include:["**/*.mjs"],fallthrough:true}]});
// Use an actual loopback HTTPS origin, so WebKit itself processes redirects,
 // secure cookies, Origin headers and CSP. Never contact the production site.
const origins=new Set([OWNER,SHARE]);
for(const origin of origins){
  const addresses=await lookup(new URL(origin).hostname,{all:true});
  assert.ok(addresses.length&&addresses.every(x=>x.address==="127.0.0.1"),"test host must resolve only to loopback");
}
const certDir=mkdtempSync(join(tmpdir(),"lemon-mobile-"));
const keyPath=join(certDir,"key.pem"),certPath=join(certDir,"cert.pem");
execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
  "-subj","/CN=owner.lemon-pages.test","-addext","subjectAltName=DNS:owner.lemon-pages.test,DNS:share.lemon-pages.test",
  "-keyout",keyPath,"-out",certPath],{stdio:"ignore"});
const server=createServer({key:readFileSync(keyPath),cert:readFileSync(certPath)},async(req,res)=>{
  try{
    const origin="https://"+req.headers.host;
    if(!origins.has(origin)){res.writeHead(400);res.end();return;}
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const headers=new Headers();
    for(const [key,value] of Object.entries(req.headers)){
      if(value!==undefined&&!["connection","transfer-encoding","content-length"].includes(key))
        headers.set(key,Array.isArray(value)?value.join(", "):value);
    }
    // Keep the browser-supplied Origin and Cookie headers unchanged.
    const result=await mf.dispatchFetch(origin+req.url,{method:req.method,headers,
      body:chunks.length?Buffer.concat(chunks):undefined,redirect:"manual"});
    const h=Object.fromEntries(result.headers.entries());
    delete h["content-encoding"];delete h["content-length"];delete h["transfer-encoding"];
    if(result.headers.getSetCookie) {
      const cookies=result.headers.getSetCookie();
      if(cookies.length)h["set-cookie"]=cookies;
    }
    if(req.method==="POST"){
      console.log("browser form",new URL(origin+req.url).pathname,"origin",headers.get("origin")===OWNER?"owner":"other","status",result.status);
    }
    if(origin===SHARE&&new URL(origin+req.url).pathname.endsWith("/pixel.svg")){
      console.log("shared SVG response",result.status,"CORP",h["cross-origin-resource-policy"],"content-type",h["content-type"]);
    }
    res.writeHead(result.status,h);
    res.end(Buffer.from(await result.arrayBuffer()));
  }catch(e){console.error("HTTPS fixture bridge failed:",e.message);res.writeHead(500);res.end();}
});
await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(443,"127.0.0.1",resolve);});
const browser=await webkit.launch();
async function context(){
  const ctx=await browser.newContext({viewport:{width:402,height:874},deviceScaleFactor:3,isMobile:true,hasTouch:true,ignoreHTTPSErrors:true});
  // Prevent unrelated requests, but do not intercept/fabricate responses.
  await ctx.route("**/*",route=>origins.has(new URL(route.request().url()).origin)?route.continue():route.abort());
  return ctx;
}
async function width(p){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));}
try{
 const owner=await context(),p=await owner.newPage();
 await p.goto(OWNER+"/reports/a/");
 await p.getByLabel("访问密码").fill("wrong");await p.getByRole("button",{name:"进入知识空间"}).click();
 await p.getByRole("alert").waitFor();assert.match(await p.getByRole("alert").innerText(),/密码错误/);
 await p.getByLabel("访问密码").fill(PW);await p.getByRole("button",{name:"进入知识空间"}).click();
 await p.getByRole("heading",{name:"PRIVATE_A"}).waitFor();assert.equal(p.url(),OWNER+"/reports/a/");await width(p);
 const boxes=await p.evaluate(()=>({bar:document.querySelector("#lp-owner-tools").getBoundingClientRect().bottom,heading:document.querySelector("h1").getBoundingClientRect().top}));assert.ok(boxes.bar<=boxes.heading+1,"toolbar overlaps heading");
 await p.getByRole("link",{name:"分享",exact:true}).click();await p.getByRole("heading",{name:"分享当前页面"}).waitFor();await width(p);
 await p.getByLabel("有效期").selectOption("60");await p.getByRole("button",{name:"生成分享链接"}).click();
 const url=await p.getByLabel("分享链接",{exact:true}).inputValue();assert.match(url,/^https:\/\/share\.lemon-pages\.test\/s\//);
 await width(p);
 // Native OS share sheet and clipboard permissions require physical iOS; here
 // assert the control works with an injected Web Share implementation.
 await p.evaluate(()=>{Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async t=>{window.copied=t}}})});
 await p.getByRole("button",{name:"复制链接"}).click();await p.waitForFunction(()=>typeof window.copied==="string");assert.equal(await p.evaluate(()=>window.copied),url);
 const visitor=await context(),v=await visitor.newPage();
 await v.goto(url);await v.getByRole("heading",{name:"PRIVATE_A"}).waitFor();
 assert.equal(await v.getByRole("link",{name:"分享",exact:true}).count(),0);await width(v);
 const img=v.locator("img[alt=diagram]");
 await img.evaluate(async image=>{await image.decode();if(!image.naturalWidth)throw Error("missing shared image")});
 assert.ok(await img.evaluate(image=>image.naturalWidth>=100&&image.naturalHeight>=50));
 console.log("WebKit decoded the authorized shared SVG");
 assert.equal(await v.evaluate(()=>window.untrusted),undefined);
 // The original link must really navigate out of the share to the password gate.
 const original=v.getByRole("link",{name:"原始报告（需要密码）",exact:true});
 assert.equal(await original.getAttribute("href"),OWNER+"/reports/a/");
 await original.click();
 await v.getByLabel("访问密码").waitFor();assert.equal(v.url(),OWNER+"/reports/a/");
 await v.getByLabel("访问密码").fill(PW);await v.getByRole("button",{name:"进入知识空间"}).click();
 await v.getByRole("heading",{name:"PRIVATE_A"}).waitFor();assert.equal(v.url(),OWNER+"/reports/a/");
 console.log("Shared report original link: anonymous login gate and authenticated navigation passed");
 await p.getByRole("link",{name:"分享管理",exact:true}).click();
 await p.getByRole("button",{name:"撤销链接"}).click();
 await p.getByText("已撤销",{exact:false}).waitFor();await width(p);
 await v.goto(url);await v.getByRole("heading",{name:"分享链接已失效"}).waitFor();
 console.log("WebKit mobile 402x874: login, original URL, share, copy, image, revoke passed");
 await p.goto(OWNER+"/");
 await p.getByRole("link",{name:"分享",exact:true}).click();
 await p.getByLabel("默认 Tab").selectOption("recent");
 await p.getByLabel("展示数量").selectOption("20");
 await p.getByRole("button",{name:"生成分享链接"}).click();
 const homeURL=await p.getByLabel("分享链接",{exact:true}).inputValue();
 // Use a new anonymous context: the original visitor logged into OWNER above.
 const anonymous=await context(),home=await anonymous.newPage();
 await home.goto(homeURL);
 await home.getByText("Report A",{exact:true}).waitFor();
 assert.equal(await home.getByText("PRIVATE_A",{exact:true}).count(),0);
 await width(home);
 await home.getByRole("link",{name:"项目",exact:true}).click();
 await home.locator("details summary").first().click();
 await home.getByText("Report A",{exact:true}).waitFor();
 await width(home);
 await home.getByRole("link",{name:"原始首页（需要密码）"}).click();
 await home.getByLabel("访问密码").waitFor();
 await anonymous.close();
 console.log("WebKit live homepage share: recent, project expansion, owner gate and mobile width passed");
 // Real WebKit processes the actual Worker CSP in an anonymous context.
 const source=readFileSync(new URL("./fixtures/public/reports/components/index.html",import.meta.url));
 const sha=createHash("sha256").update(source).digest("hex");
 for(const fast of [false,true]){
   const data={path:"reports/components",source_sha256:sha};
   if(fast)data.commit="a".repeat(40);
   const grant=await mf.dispatchFetch(OWNER+(fast?"/__lp/publish-commit-share":"/__lp/publish-share"),{
     method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded","X-To-Pages-Publish":"1",
       Authorization:"Basic "+Buffer.from("lemon:"+PW).toString("base64")},body:new URLSearchParams(data)});
   assert.equal(grant.status,201);
   const receipt=await grant.json(),viewer=await context(),report=await viewer.newPage();
   const response=await report.goto(receipt.url);
   assert.equal(response.status(),200);
   const control=report.locator("input[data-tp-variable=n]");
   await control.waitFor({state:"visible"});
   assert.equal(await report.locator("[data-tp-result]").innerText(),"4");
   await control.evaluate(n=>{n.value="5";n.dispatchEvent(new Event("input"));});
   assert.equal(await report.locator("[data-tp-result]").innerText(),"10");
   assert.equal(await report.evaluate(()=>window.attack),undefined);
   await report.locator("input[data-tp-action=filter]").fill("Beta");
   assert.equal(await report.locator("tbody tr:visible").count(),1);
   // Require an actual user-initiated download from the anonymous page.
   await report.getByRole("button",{name:"CSV preview"}).click();
   assert.match(await report.locator(".tp-csv").innerText(),/Beta/);
   assert.doesNotMatch(await report.locator(".tp-csv").innerText(),/Alpha/);
   const [download]=await Promise.all([report.waitForEvent("download"),report.getByRole("button",{name:"CSV export"}).click()]);
   assert.equal(download.suggestedFilename(),"report-data.csv");
   const exported=readFileSync(await download.path());
   assert.equal(exported.toString("utf8"),'\ufeff"Name","Value"\r\n"Beta",10');
   console.log("ANONYMOUS_CSV_DOWNLOAD",fast?"commit":"deployed","exact bytes passed");
   // Inline code inserted after loading is also blocked by the same CSP.
   await report.evaluate(()=>{const s=document.createElement("script");s.textContent="window.cspBypass=1";document.body.append(s);});
   assert.equal(await report.evaluate(()=>window.cspBypass),undefined);
   assert.equal(await report.getByRole("link",{name:"Evidence",exact:true}).getAttribute("href"),"https://example.com/evidence");
   await width(report);
   await viewer.close();
   console.log("WebKit enhanced anonymous share",fast?"commit":"deployed",": fixed runtime active, arbitrary scripts blocked");
 }
 // Exercise the exact Rook prototypes already registered in the real Pages repo.
 for(const version of [2,3]){
   const path="reports/rook-kanban-issue-ui-v"+version;
   const source=readFileSync(new URL("../public/"+path+"/index.html",import.meta.url));
   const grant=await mf.dispatchFetch(OWNER+"/__lp/publish-commit-share",{
     method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded","X-To-Pages-Publish":"1",
       Authorization:"Basic "+Buffer.from("lemon:"+PW).toString("base64")},
     body:new URLSearchParams({path,commit:"a".repeat(40),mode:"interactive",source_sha256:createHash("sha256").update(source).digest("hex")})});
   assert.equal(grant.status,201);
   const receipt=await grant.json(),viewer=await context(),report=await viewer.newPage();
   await report.setViewportSize({width:1280,height:900});
   const res=await report.goto(receipt.url);assert.equal(res.status(),200);
   const frame=report.frameLocator("iframe[title='交互原型']");
   await frame.locator("#inviteBtn").click();
   await frame.locator("#inviteRounds").selectOption("2");
   await frame.locator("#inviteInstruction").fill("synthetic context");
   await frame.locator("#inviteConfirm").click();
   await frame.locator("#agentList").getByText("实现",{exact:true}).waitFor();
   await frame.locator("#timeline").getByText("synthetic context",{exact:false}).first().waitFor();
   await frame.locator("#timeline").getByText("第 2/2 轮",{exact:false}).first().waitFor();
   await frame.locator("#comment").fill("@实现 请继续处理");
   await frame.locator("#sendBtn").click();
   await frame.locator("#timeline").getByText("请继续处理",{exact:false}).first().waitFor();
   await frame.locator("#labelsBtn").click();
   const tag=frame.locator("[data-label]").first();
   const before=await tag.getAttribute("aria-pressed");await tag.click();
   assert.notEqual(await tag.getAttribute("aria-pressed"),before);
   if(version===3){
     await frame.locator("#projectBtn").click();
     await frame.locator("[data-project=none]").click();
     assert.match(await frame.locator("#projectValue").innerText(),/未关联|未设置|无项目/);
   }
   const bounds=await frame.locator("body").evaluate(async()=>{
     let parentBlocked=false,cookieBlocked=false,storageBlocked=false,fetchBlocked=false;
     try{void parent.document.body;}catch{parentBlocked=true;}
     try{void document.cookie;}catch{cookieBlocked=true;}
     try{void localStorage.length;}catch{storageBlocked=true;}
     try{await fetch("https://owner.lemon-pages.test/");}catch{fetchBlocked=true;}
     return {parentBlocked,cookieBlocked,storageBlocked,fetchBlocked};
   });
   assert.deepEqual(bounds,{parentBlocked:true,cookieBlocked:true,storageBlocked:true,fetchBlocked:true});
   await report.setViewportSize({width:402,height:874});await width(report);
   await viewer.close();
   console.log("ROOK_INTERACTIVE_SHARE",version,"invite, rounds, mention, labels, project, isolated origin passed");
 }
 await visitor.close();await owner.close();
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await mf.dispose();rmSync(certDir,{recursive:true,force:true});}

import {Miniflare} from "miniflare";
import {webkit} from "@playwright/test";
import assert from "node:assert/strict";
import {createServer} from "node:https";
import {lookup} from "node:dns/promises";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
const OWNER="https://owner.lemon-pages.test",SHARE="https://share.lemon-pages.test";
const PW="synthetic-owner-password";
const mf=new Miniflare({modules:true,modulesRoot:".",scriptPath:"worker/test-entry.mjs",compatibilityDate:"2025-09-01",
  bindings:{TEST_MANAGED_HOME:true,OWNER_PASSWORD:PW,AUTH_KEY:"ab".repeat(32),ADMIN_HOST:"owner.lemon-pages.test",SHARE_HOST:"share.lemon-pages.test"},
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
 // Exercise the actual generated homepage through the authenticated Worker,
 // not an isolated fixture with only a heading. Never log report titles, data,
 // screenshots or the session credential in the CI output.
 const homeErrors=[];
 p.on("pageerror",()=>homeErrors.push("page script error"));
 for(const w of [402,1440]){
   await p.setViewportSize({width:w,height:874});
   await p.goto(OWNER+"/");
   await p.waitForFunction(()=>!document.querySelector(".layout")?.hidden&&document.querySelector("#static-archive")?.hidden===true);
   assert.equal(homeErrors.length,0,"managed home script failed");
   await width(p);
   const layout=await p.evaluate(()=>{
     const menu=document.querySelector("#lp-owner-tools");
     const bar=document.querySelector(".topbar-inner");
     const heading=document.querySelector(".page-heading");
     const rect=node=>node.getBoundingClientRect();
     return {menuInHeader:menu?.parentElement===bar,count:document.querySelectorAll("#lp-owner-tools").length,
       menuClosed:menu?.open===false,menuBelowHeader:rect(menu).bottom>rect(bar).bottom+1,
       overlapsHeading:rect(menu).bottom>rect(heading).top+1};
   });
   assert.deepEqual(layout,{menuInHeader:true,count:1,menuClosed:true,menuBelowHeader:false,overlapsHeading:false});
   assert.equal(await p.locator('a[href^="/__lp/share?path="]').count(),0,"homepage must not be shareable");
   assert.equal(await p.locator(".home-directory").evaluate(e=>e.open),false);
   const recent=await p.locator(".home-recent .archive-row").count();
   assert.ok(recent>0&&recent<=10,"home must show at most ten latest reports");
   assert.equal(await p.locator(".home-directory .memory-row").first().isVisible(),false);
   await p.locator(".home-directory > summary").click();
   assert.equal(await p.locator(".home-directory .memory-row").first().isVisible(),true);
   await width(p);
   await p.locator(".home-directory > summary").click();
   await p.locator("#sidebar-toggle").click();
   assert.equal(await p.locator("#sidebar-toggle").getAttribute("aria-expanded"),"true");
   await p.locator("#sidebar-toggle").click();
   assert.equal(await p.locator("#sidebar-toggle").getAttribute("aria-expanded"),"false");
   await p.locator('[data-view="recent"]').click();
   await p.waitForFunction(()=>document.querySelector("#project-title")?.textContent==="最近更新");
   const n=await p.locator("#directory-groups .archive-row").count();
   assert.ok(n>0&&n<=10,"recent view must have at most ten document rows");
   await p.locator("#brand-home").click();
   await p.waitForFunction(()=>document.querySelector("#project-title")?.textContent==="项目与知识");
   // A stable search term derived from actual data without printing its value.
   const term=await p.evaluate(()=>JSON.parse(document.querySelector("#archive-data").textContent)[0].title);
   await p.locator("#search").fill(term);
   await p.waitForFunction(()=>document.querySelector("#project-title")?.textContent==="搜索结果");
   assert.ok(await p.locator("#directory-groups .archive-row").count()>0,"search did not find the known report");
   await p.locator("#brand-home").click();
   await p.locator("#lp-owner-tools > summary").click();
   assert.equal(await p.locator("#lp-owner-tools").evaluate(e=>e.open),true);
   await width(p);
   const visible=await p.locator("#lp-owner-tools .lp-menu-items").evaluate(e=>{
     const r=e.getBoundingClientRect();return r.left>=0&&r.right<=window.innerWidth+1;
   });
   assert.ok(visible,"owner menu overflow");
   await p.locator("#lp-owner-tools").getByRole("link",{name:"分享管理",exact:true}).click();
   await p.getByRole("heading",{name:"分享管理",exact:true}).waitFor();
   console.log("Managed homepage authenticated WebKit navigation passed at "+w+"px");
 }
 await p.goto(OWNER+"/");
 await p.locator("#lp-owner-tools > summary").click();
 await p.locator("#lp-owner-tools").getByRole("button",{name:"退出",exact:true}).click();
 await p.getByLabel("访问密码").waitFor();
 await visitor.close();await owner.close();
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await mf.dispose();rmSync(certDir,{recursive:true,force:true});}

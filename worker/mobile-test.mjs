import {Miniflare} from "miniflare";
import {webkit} from "@playwright/test";
import assert from "node:assert/strict";
const OWNER="https://pages.lemonyhn.top",SHARE="https://share.lemonyhn.top";
const PW="synthetic-owner-password";
const mf=new Miniflare({modules:true,scriptPath:"worker/test-entry.mjs",compatibilityDate:"2025-09-01",
  bindings:{OWNER_PASSWORD:PW,AUTH_KEY:"ab".repeat(32),ADMIN_HOST:"pages.lemonyhn.top",SHARE_HOST:"share.lemonyhn.top"},
  r2Buckets:["SHARES"],modulesRules:[{type:"Text",include:["**/*.html","**/*.svg"],fallthrough:true},{type:"ESModule",include:["**/*.mjs"],fallthrough:true}]});
const browser=await webkit.launch();
async function context(){
  const ctx=await browser.newContext({viewport:{width:402,height:874},deviceScaleFactor:3,isMobile:true,hasTouch:true});
  // The browser still sees two distinct HTTPS origins; dispatch into local workerd.
  await ctx.route("**/*",async route=>{
    const r=route.request(),u=new URL(r.url());
    if(![OWNER,SHARE].includes(u.origin)){await route.abort();return;}
    const headers=await r.allHeaders();
    const result=await mf.dispatchFetch(r.url(),{method:r.method(),headers,body:r.postDataBuffer()||undefined,redirect:"manual"});
    if(r.method()==="POST")console.log("browser form",u.origin===OWNER?"owner":"share",u.pathname.startsWith("/__lp/")?u.pathname:"other","origin",headers.origin===OWNER?"owner":headers.origin==="null"?"null":"missing/other","status",result.status);
    const h=Object.fromEntries(result.headers.entries());
    // Playwright response fulfillment decodes the body; avoid stale transfer headers.
    delete h["content-encoding"];delete h["content-length"];delete h["transfer-encoding"];
    await route.fulfill({status:result.status,headers:h,body:Buffer.from(await result.arrayBuffer())});
  });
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
 const url=await p.getByLabel("分享链接",{exact:true}).inputValue();assert.match(url,/^https:\/\/share\.lemonyhn\.top\/s\//);
 await width(p);
 // Native OS share sheet and clipboard permissions require physical iOS; here
 // assert the control works with an injected Web Share implementation.
 await p.evaluate(()=>{Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async t=>{window.copied=t}}})});
 await p.getByRole("button",{name:"复制链接"}).click();await p.waitForFunction(()=>typeof window.copied==="string");assert.equal(await p.evaluate(()=>window.copied),url);
 const visitor=await context(),v=await visitor.newPage();
 await v.goto(url);await v.getByRole("heading",{name:"PRIVATE_A"}).waitFor();
 assert.equal(await v.getByRole("link",{name:"分享",exact:true}).count(),0);await width(v);
 await v.locator("img[alt=diagram]").evaluate(async img=>{await img.decode();if(!img.naturalWidth)throw Error("missing shared image")});
 assert.equal(await v.evaluate(()=>window.untrusted),undefined);
 await p.getByRole("link",{name:"分享管理",exact:true}).click();
 await p.getByRole("button",{name:"撤销链接"}).click();
 await p.getByText("已撤销",{exact:false}).waitFor();await width(p);
 await v.goto(url);await v.getByRole("heading",{name:"分享链接已失效"}).waitFor();
 console.log("WebKit mobile 402x874: login, original URL, share, copy, image, revoke passed");
 await visitor.close();await owner.close();
}finally{await browser.close();await mf.dispose();}

import {createApp} from "./index.mjs";
export {ShareRegistry} from "./index.mjs";
import homepage from "./fixtures/public/index.html";
import a from "./fixtures/public/reports/a/index.html";
import b from "./fixtures/public/reports/b/index.html";
import pixel from "./fixtures/public/reports/a/pixel.svg";
import other from "./fixtures/public/reports/a/unreferenced.svg";
import components from "./fixtures/public/reports/components/index.html";
import rookV2 from "../public/reports/rook-kanban-issue-ui-v2/index.html";
import rookV3 from "../public/reports/rook-kanban-issue-ui-v3/index.html";
import regression from "./fixtures/public/reports/missing-single/index.html";
import missingAssets from "./fixtures/public/reports/missing-assets/index.html";
import present from "./fixtures/public/reports/missing-assets/present.svg";
const assets={"/reports/missing-single/index.html":regression,"/reports/missing-assets/index.html":missingAssets,"/reports/missing-assets/present.svg":present,"/reports/rook-kanban-issue-ui-v2/index.html":rookV2,"/reports/rook-kanban-issue-ui-v3/index.html":rookV3,"/reports/components/index.html":components,"/index.html":homepage,"/reports/a/index.html":a,"/reports/b/index.html":b,"/reports/a/pixel.svg":pixel,"/reports/a/unreferenced.svg":other};
// A synthetic new report exists in GitHub at the current commit, but is
// intentionally absent from the deployed ASSETS and generated manifest.
const COMMIT="a".repeat(40);
const rich='<!doctype html><html><body><h1>NEW_COMMIT_REPORT</h1><pre><code>const x = 1;</code></pre><math><mi>x</mi></math><table><tr><td>42</td></tr></table><svg viewBox="0 0 100 40"><text x="5" y="20">Ready</text></svg><script>alert(1)</script></body></html>';
const catalog={schema:2,output_dir:"public",topics:[{title:"New report",versions:[{path:"reports/new",label:"v1"},{path:"reports/external",label:"v2"},{path:"reports/components",label:"v3"}]}]};
const root="https://raw.githubusercontent.com/feng-y/lemon-pages/"+COMMIT+"/";
const sources={
  "https://api.github.com/repos/feng-y/lemon-pages/git/ref/heads/main":JSON.stringify({ref:"refs/heads/main",object:{type:"commit",sha:COMMIT}}),
  [root+".to-pages/catalog.json"]:JSON.stringify(catalog),
  [root+"public/reports/new/index.html"]:rich,
  [root+"public/reports/components/index.html"]:components,
  [root+"public/reports/external/index.html"]:'<html><body><img src="https://example.invalid/asset.png"></body></html>',
  [root+"public/reports/unregistered/index.html"]:rich,
};
const app=createApp(async url=>Object.hasOwn(sources,url)?new Response(sources[url]):new Response("Not found",{status:404}));
export default {fetch(request,env){
  const injected={...env,LOGIN_LIMITER:{async limit(){return {success:true}}},ASSETS:{async fetch(req){
    const p=new URL(req.url).pathname;
    if(!Object.hasOwn(assets,p))return new Response("Not found",{status:404});
    return new Response(req.method==="HEAD"?null:assets[p],{headers:{"Content-Type":p.endsWith(".svg")?"image/svg+xml":"text/html; charset=utf-8"}});
  }}};
  return app.fetch(request,injected);
}};

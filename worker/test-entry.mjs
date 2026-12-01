import app from "./index.mjs";
export {ShareRegistry} from "./index.mjs";
import homepage from "./fixtures/public/index.html";
import managedHomepage from "../public/index.html";
import a from "./fixtures/public/reports/a/index.html";
import b from "./fixtures/public/reports/b/index.html";
import pixel from "./fixtures/public/reports/a/pixel.svg";
import other from "./fixtures/public/reports/a/unreferenced.svg";
const assets={"/index.html":homepage,"/reports/a/index.html":a,"/reports/b/index.html":b,"/reports/a/pixel.svg":pixel,"/reports/a/unreferenced.svg":other};
export default {fetch(request,env){
  const injected={...env,LOGIN_LIMITER:{async limit(){return {success:true}}},ASSETS:{async fetch(req){
    const p=new URL(req.url).pathname;
    if(!Object.hasOwn(assets,p))return new Response("Not found",{status:404});
    return new Response(req.method==="HEAD"?null:p==="/index.html"&&env.TEST_MANAGED_HOME?managedHomepage:assets[p],{headers:{"Content-Type":p.endsWith(".svg")?"image/svg+xml":"text/html; charset=utf-8"}});
  }}};
  return app.fetch(request,injected);
}};

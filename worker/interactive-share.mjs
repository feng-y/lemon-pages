// Explicit opt-in for owner-reviewed, self-contained prototypes.
// The only untrusted markup is escaped into a sandboxed srcdoc attribute.
// Inline scripts and handlers are required by existing prototypes; they never
// run in the owner or outer document. No credential or remote resource is supplied.
import {esc} from "./ui.mjs";
const LIMIT=512*1024;
const enc=new TextEncoder();
export const isInteractiveVersion=v=>v===6||v===7;
export const shareMode=value=>value===null||value==="static"?"static":value==="interactive"?"interactive":null;
export const interactiveCsp="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; connect-src 'none'; worker-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-scripts";
export async function interactiveSnapshot(env,path,report,source,expiresAt,version){
  if(!source.byteLength||source.byteLength>LIMIT)throw new Error("interactive source too large");
  // Keep ordinary UI controls and inline JS. Remove owner chrome and nested
  // active browsing contexts; the CSP also applies to dynamic subresources.
  const clean=await new HTMLRewriter()
    .on("#to-pages-back-link, #lp-owner-tools, base, iframe, frame, frameset, object, embed, portal, link, meta[http-equiv], script[src]",{element(el){el.remove();}})
    .transform(new Response(source,{headers:{"Content-Type":"text/html; charset=utf-8"}})).text();
  const original="https://"+env.ADMIN_HOST+"/"+path+"/";
  const label=version===7?"交互分享 · Commit 快照":"交互分享 · 固定版本";
  const body='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(report.title)+' · Lemon Pages</title><style>html,body{height:100%;margin:0}body{display:flex;flex-direction:column;background:#f5f6f7;color:#25313c;font:14px/1.4 system-ui}header{padding:8px 12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;border-bottom:1px solid #dce1e6}header a{color:inherit}iframe{flex:1;min-height:0;min-width:0;width:100%;border:0;background:#fff}</style></head><body><header><strong>'+label+'</strong><span>到期 '+esc(new Date(expiresAt).toISOString())+'</span><a href="'+esc(original)+'" rel="noreferrer">原始报告（需要密码）</a></header><iframe title="交互原型" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="'+esc(clean)+'"></iframe></body></html>';
  const bytes=enc.encode(body);
  if(bytes.byteLength>LIMIT)throw new Error("interactive snapshot too large");
  return {body:bytes.buffer,selected:new Set()};
}

const esc = v => String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export {esc};
const style = '<style>:root{color-scheme:light dark;--bg:#faf8f4;--fg:#202421;--muted:#626b63;--line:#deded7;--accent:#215b4c;--panel:#fff}'+
'@media(prefers-color-scheme:dark){:root{--bg:#151815;--fg:#e8ebe6;--muted:#aeb9ae;--line:#424b42;--accent:#80d3b7;--panel:#1d231e}}'+
'*{box-sizing:border-box}html{font:16px/1.55 system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--fg)}body{margin:0;min-height:100vh;padding:max(20px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(20px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));display:flex;align-items:center;justify-content:center}main{width:min(100%,560px);min-width:0;padding:28px;background:var(--panel);border:1px solid var(--line);border-radius:14px}h1{font-size:24px;margin:0 0 12px;line-height:1.35}h2{font-size:17px;margin:20px 0 8px}p{margin:0 0 12px;overflow-wrap:anywhere}.muted,small{color:var(--muted)}label{display:block;margin:12px 0 5px;font-weight:550}input,select,button{font:inherit;color:inherit;min-height:48px;border:1px solid var(--line);border-radius:8px;padding:10px 12px;background:var(--panel);max-width:100%}input:not([type=radio]),select{width:100%;font-size:16px}button{cursor:pointer;font-weight:600}button.primary{background:var(--accent);color:var(--bg);width:100%;border:0;margin-top:14px}a{color:var(--accent);overflow-wrap:anywhere}a.back{display:inline-block;padding:12px 0}button.secondary{margin-top:8px;width:100%}.error{color:#b33c31;font-weight:600}.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.row>*{min-width:0}article{padding:16px 0;border-top:1px solid var(--line)}article h2{margin:0 0 5px}article form{display:inline}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}[hidden]{display:none!important}'+
'@media(max-width:600px){body{align-items:flex-end;padding-inline:0}main{border-radius:18px 18px 0 0;padding:24px max(18px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left));border-inline:0}body.login{align-items:center;padding:16px}body.login main{border-radius:14px;border:1px solid var(--line)}}'+
'</style>';

export function page(title,body,{login=false,nonce=""}={}){
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>'+esc(title)+' · Lemon Pages</title>'+style+'</head><body'+(login?' class="login"':'')+'><main>'+body+'</main>'+(nonce?'<script nonce="'+esc(nonce)+'">'+uiScript+'</script>':'')+'</body></html>';
}
export function loginPage(next,error=""){
  return page("登录",'<h1>柠檬集</h1><p class="muted">私人知识空间 · Lemon Pages</p>'+(error?'<p class="error" role="alert">'+esc(error)+'</p>':'')+
    '<form method="post" action="/__lp/login"><input type="hidden" name="next" value="'+esc(next)+'"><label for="password">访问密码</label><input id="password" name="password" type="password" required autocomplete="current-password" maxlength="512"><button type="submit" class="primary">进入知识空间</button></form>',{login:true});
}
function linkBox(url,id="share-url"){
  return '<label for="'+id+'">分享链接</label><input id="'+id+'" type="url" readonly value="'+esc(url)+'" aria-label="分享链接"><div class="row"><button type="button" data-copy="'+id+'">复制链接</button><button type="button" data-share="'+id+'" hidden>系统分享</button></div><p role="status" class="muted" data-status="'+id+'"></p>';
}
export function shareForm(path,record,nonce,error=""){
  return page("分享当前报告",'<a class="back" href="/'+esc(path)+'/">返回报告</a><h1>分享当前页面</h1><p><strong>'+esc(record.title)+'</strong></p><p class="muted">固定版本 '+esc(record.version)+' · 仅此报告及必要图片 · 静态阅读</p>'+
    (error?'<p role="alert" class="error">'+esc(error)+'</p>':'')+
    '<form method="post" action="/__lp/shares"><input type="hidden" name="path" value="'+esc(path)+'"><label for="ttl">有效期</label><select name="ttl" id="ttl"><option value="60">1 小时</option><option value="1440" selected>24 小时</option><option value="10080">7 天</option><option value="43200">30 天</option><option value="custom">自定义</option></select><label for="custom-minutes">自定义分钟数（1–43200）</label><input id="custom-minutes" name="minutes" type="number" inputmode="numeric" min="1" max="43200" step="1" placeholder="仅选择自定义时填写"><p class="muted">持有链接的人无需密码即可查看。分享会禁用脚本与外部资源，不会包含首页或其他报告。</p><button type="submit" class="primary">生成分享链接</button></form><a class="back" href="/__lp/shares">管理已创建的链接</a>',{nonce});
}
export function createdPage(record,url,nonce){
  return page("分享链接已生成",'<h1>分享链接已生成</h1><p><strong>'+esc(record.title)+'</strong></p><p class="muted">固定版本 '+esc(record.version)+' · 到期 '+esc(new Date(record.expiresAt).toISOString())+'</p>'+linkBox(url)+
    '<p class="muted">链接允许查看版本绑定静态页面；已禁用交互脚本与外部资源。可以提前撤销，但无法收回对方已经保存的内容。</p><a class="back" href="/__lp/share?path='+encodeURIComponent(record.path)+'">再创建一个链接</a> · <a href="/__lp/shares">分享管理</a> · <a href="/'+esc(record.path)+'/">返回报告</a>',{nonce});
}
export function listPage(items,next,nonce){
  let body='<a class="back" href="/">返回资料库</a><h1>分享管理</h1><p class="muted">每个链接独立计时。撤销后后续访问立即失效。</p>';
  if(!items.length)body+='<p>暂无分享。</p>';
  for(const {record,url,status} of items){
    body+='<article><h2>'+esc(record.title)+'</h2><p class="muted">'+esc(record.version)+' · '+esc(status)+' · 到期 '+esc(new Date(record.expiresAt).toISOString())+'</p>';
    if(status==="有效")body+=linkBox(url,"link-"+record.id)+'<form method="post" action="/__lp/revoke"><input type="hidden" name="id" value="'+esc(record.id)+'"><button type="submit">撤销链接</button></form>';
    body+='</article>';
  }
  if(next)body+='<a class="back" href="/__lp/shares?cursor='+encodeURIComponent(next)+'">下一页</a>';
  body+='<form method="post" action="/__lp/logout"><button type="submit" class="secondary">退出登录</button></form>';
  return page("分享管理",body,{nonce});
}

// The managed homepage already owns its responsive header. Keep the
// authentication controls inside it, with no new full-width layout row.
export function homeOwnerMenu(){
  return '<style id="lp-home-menu-style">'+
    'header.topbar>.topbar-inner{justify-content:flex-start;flex-wrap:wrap}'+
    'header.topbar>.topbar-inner>.brand{margin-right:auto;min-width:0}'+
    '#lp-owner-tools{position:relative;flex:none;z-index:20;font-size:13px;color:var(--ink,#26332e)}'+
    '#lp-owner-tools>summary{display:flex;align-items:center;justify-content:center;gap:4px;min-height:44px;padding:8px 10px;border:1px solid var(--line,#dfe4dd);border-radius:8px;background:var(--paper,#fff);cursor:pointer;list-style:none;white-space:nowrap}'+
    '#lp-owner-tools>summary::-webkit-details-marker{display:none}'+
    '#lp-owner-tools[open]>summary{background:var(--selected,#e9efdf)}'+
    '#lp-owner-tools .lp-menu-items{position:absolute;top:calc(100% + 8px);right:0;width:140px;padding:6px;border:1px solid var(--line,#dfe4dd);border-radius:8px;background:var(--paper,#fff);box-shadow:0 8px 24px #18251c18}'+
    '#lp-owner-tools .lp-menu-items a,#lp-owner-tools .lp-menu-items button{display:flex;align-items:center;width:100%;min-height:44px;padding:8px 10px;border:0;border-radius:5px;background:transparent;color:inherit;font:inherit;text-align:left;text-decoration:none}'+
    '#lp-owner-tools .lp-menu-items a:hover,#lp-owner-tools .lp-menu-items button:hover{background:var(--surface,#eef1eb)}'+
    '#lp-owner-tools form{margin:0}'+
    '@media(max-width:720px){header.topbar>.topbar-inner{gap:8px}#lp-owner-tools>summary{padding:8px;min-height:44px}}'+
    '</style><details id="lp-owner-tools" aria-label="私人资料操作"><summary>管理</summary><div class="lp-menu-items"><a href="/__lp/shares">分享管理</a><form method="post" action="/__lp/logout"><button type="submit">退出</button></form></div></details>';
}
export function ownerToolbar(path){
  const share=path?'<a href="/__lp/share?path='+encodeURIComponent(path)+'">分享</a>':'';
  return '<nav id="lp-owner-tools" aria-label="私人资料操作" style="position:relative;z-index:2;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;align-items:center;box-sizing:border-box;width:100%;min-width:0;grid-column:1/-1;flex:0 0 100%;background:#faf8f4;color:#173a36;padding:4px max(12px,env(safe-area-inset-right)) 4px max(12px,env(safe-area-inset-left));border-bottom:1px solid #bacbc1;font:600 14px/1.4 system-ui"><style>#lp-owner-tools a,#lp-owner-tools button{color:#173a36!important;background:transparent!important;border:0;text-decoration:none;padding:10px 6px;min-height:44px;display:inline-flex;align-items:center;font:inherit}#lp-owner-tools form{margin:0;display:inline-flex}</style>'+share+'<a href="/__lp/shares">分享管理</a><form method="post" action="/__lp/logout"><button type="submit">退出</button></form></nav>';
}
const uiScript = 'document.querySelectorAll("[data-copy],[data-share]").forEach(b=>{const id=b.dataset.copy||b.dataset.share;const input=document.getElementById(id);const status=document.querySelector("[data-status=\\\""+id+"\\\"]");if(b.dataset.share&&typeof navigator.share==="function")b.hidden=false;b.addEventListener("click",async()=>{try{if(b.dataset.share){await navigator.share({title:"Lemon Pages",url:input.value});status.textContent="已打开系统分享";}else{await navigator.clipboard.writeText(input.value);status.textContent="已复制链接";}}catch(e){input.focus();input.select();status.textContent="请长按链接复制，或使用系统分享。";}});});';

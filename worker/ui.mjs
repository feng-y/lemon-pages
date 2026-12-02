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
export function shareForm(path,record,nonce,error="",options={view:"directory",sort:"updated",limit:"10"}){
  if(path==="home"){
    const select=(name,label,choices)=>'<label for="home-'+name+'">'+label+'</label><select id="home-'+name+'" name="'+name+'">'+choices.map(([value,text])=>'<option value="'+value+'"'+(options[name]===value?' selected':'')+'>'+text+'</option>').join("")+'</select>';
    return page("分享首页",'<a class="back" href="/">返回首页</a><h1>分享当前页面</h1><p>实时首页 · 只读专题目录</p><p class="muted">仅分享标题、分组和时间，不分享报告正文或全文搜索索引。链接随站点更新。</p>'+(error?'<p class="error" role="alert">'+esc(error)+'</p>':"")+'<form method="post" action="/__lp/shares"><input type="hidden" name="path" value="home">'+select("view","默认 Tab",[["directory","项目"],["recent","最新"]])+select("sort","排序",[["updated","最近更新"],["created","首次发布"]])+select("limit","展示数量",[["10","10 条"],["20","20 条"],["50","50 条"],["100","100 条"],["all","全部"]])+'<label for="ttl">有效期</label><select id="ttl" name="ttl"><option value="60">1 小时</option><option value="1440" selected>24 小时</option><option value="10080">7 天</option><option value="43200">30 天</option></select><button class="primary" type="submit">生成分享链接</button></form><a class="back" href="/__lp/shares">管理已创建的链接</a>',{nonce});
  }
  return page("分享当前报告",'<a class="back" href="/'+esc(path)+'/">返回报告</a><h1>分享当前页面</h1><p><strong>'+esc(record.title)+'</strong></p><p class="muted">固定版本 '+esc(record.version)+' · 仅此报告</p>'+
    (error?'<p role="alert" class="error">'+esc(error)+'</p>':'')+
    '<form method="post" action="/__lp/shares"><input type="hidden" name="path" value="'+esc(path)+'">'+(record.interactive?'<label for="share-mode">分享模式</label><select id="share-mode" name="mode"><option value="static" selected>标准分享（静态）</option><option value="interactive">交互分享（JavaScript）</option></select><p class="muted">交互分享仅适用于已审查的自包含 HTML，允许在隔离框架内执行页面脚本。</p>':'')+'<label for="ttl">有效期</label><select name="ttl" id="ttl"><option value="60">1 小时</option><option value="1440" selected>24 小时</option><option value="10080">7 天</option><option value="43200">30 天</option><option value="custom">自定义</option></select><label for="custom-minutes">自定义分钟数（1–43200）</label><input id="custom-minutes" name="minutes" type="number" inputmode="numeric" min="1" max="43200" step="1" placeholder="仅选择自定义时填写"><p class="muted">持有链接的人无需密码即可查看。标准分享禁用自定义脚本；交互分享限制外部资源，不授权首页或其他报告。</p><button type="submit" class="primary">生成分享链接</button></form><a class="back" href="/__lp/shares">管理已创建的链接</a>',{nonce});
}
export function createdPage(record,url,nonce){
  if(record.kind==="live-home")return page("分享链接已生成",'<h1>分享链接已生成</h1><p>实时首页 · 到期 '+esc(new Date(record.expiresAt).toISOString())+'</p>'+linkBox(url)+'<p class="muted">只读目录，不授权报告正文，可随时撤销。</p><a class="back" href="/">返回首页</a> · <a href="/__lp/shares">分享管理</a>',{nonce});
  return page("分享链接已生成",'<h1>分享链接已生成</h1><p><strong>'+esc(record.title)+'</strong></p><p class="muted">固定版本 '+esc(record.version)+' · 到期 '+esc(new Date(record.expiresAt).toISOString())+'</p>'+linkBox(url)+
    '<p class="muted">'+(record.renderVersion===6?'交互分享：在隔离框架内运行当前 HTML。':'链接允许查看版本绑定静态页面；已禁用自定义脚本与外部资源。')+'可以提前撤销，但无法收回对方已经保存的内容。</p><a class="back" href="/__lp/share?path='+encodeURIComponent(record.path)+'">再创建一个链接</a> · <a href="/__lp/shares">分享管理</a> · <a href="/'+esc(record.path)+'/">返回报告</a>',{nonce});
}
export function listPage(items,next,nonce){
  let body='<a class="back" href="/">返回资料库</a><h1>分享管理</h1><p class="muted">每个链接独立计时。撤销后后续访问立即失效。</p>';
  if(!items.length)body+='<p>暂无分享。</p>';
  for(const {record,url,status} of items){
    body+='<article><h2>'+esc(record.title)+'</h2><p class="muted">'+esc(record.version)+(record.renderVersion===6?' · 交互分享':'')+' · '+esc(status)+' · 到期 '+esc(new Date(record.expiresAt).toISOString())+'</p>';
    if(status==="有效")body+=linkBox(url,"link-"+record.id)+'<form method="post" action="/__lp/revoke"><input type="hidden" name="id" value="'+esc(record.id)+'"><button type="submit">撤销链接</button></form>';
    body+='</article>';
  }
  if(next)body+='<a class="back" href="/__lp/shares?cursor='+encodeURIComponent(next)+'">下一页</a>';
  body+='<form method="post" action="/__lp/logout"><button type="submit" class="secondary">退出登录</button></form>';
  return page("分享管理",body,{nonce});
}

export function ownerToolbar(path,inline=false){
  if(path==="home"&&inline){
    return '<nav id="lp-owner-tools" class="lp-home-tools" aria-label="私人资料操作"><style>'+
      '.lp-home-tools{display:flex;flex:none;align-items:center;gap:4px;margin-left:auto;color:var(--ink,#26332e);font:500 14px/1.4 system-ui,sans-serif}'+
      '.lp-home-tools a,.lp-home-tools button,.lp-home-tools summary{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:44px;padding:0 10px;border:0;border-radius:7px;color:inherit;background:transparent;font:inherit;text-decoration:none;white-space:nowrap;cursor:pointer}'+
      '.lp-home-tools a:hover,.lp-home-tools button:hover,.lp-home-tools summary:hover{background:var(--surface,#eef1eb)}'+
      '.lp-home-tools details{position:relative;margin:0}.lp-home-tools summary{list-style:none;min-width:40px;padding:0;font-size:21px;line-height:1}.lp-home-tools summary::-webkit-details-marker{display:none}'+
      '.lp-home-tools .lp-menu{position:absolute;right:0;top:calc(100% + 5px);z-index:30;min-width:126px;padding:4px;background:var(--paper,#fff);border:1px solid var(--line,#dfe4dd);border-radius:8px;box-shadow:0 6px 18px #26332e18}'+
      '.lp-home-tools .lp-menu a,.lp-home-tools .lp-menu button{width:100%;justify-content:flex-start;padding:0 10px}.lp-home-tools form{margin:0}'+
      '@media(max-width:480px){.topbar{padding-inline:12px}.topbar-inner{gap:6px}.topbar .brand-en{display:none}.lp-home-tools{gap:0;font-size:13px}.lp-home-tools>a{padding-inline:6px}.lp-home-tools summary{min-width:32px}.topbar .sidebar-toggle{padding-inline:8px;gap:5px}}'+
      '@media(max-width:360px){.topbar .brand{gap:6px}.topbar .brand-name{font-size:15px}.topbar .sidebar-toggle span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}}'+
      '</style><a href="/__lp/share?path=home">分享</a><details><summary title="更多操作" aria-label="更多操作">···</summary><div class="lp-menu"><a href="/__lp/shares">分享管理</a><form method="post" action="/__lp/logout"><button type="submit">退出</button></form></div></details></nav>';
  }
  const share=path?'<a href="/__lp/share?path='+encodeURIComponent(path)+'">分享</a>':'';
  return '<nav id="lp-owner-tools" aria-label="私人资料操作" style="position:relative;z-index:2;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;align-items:center;box-sizing:border-box;width:100%;min-width:0;grid-column:1/-1;flex:0 0 100%;background:#faf8f4;color:#173a36;padding:4px max(12px,env(safe-area-inset-right)) 4px max(12px,env(safe-area-inset-left));border-bottom:1px solid #bacbc1;font:600 14px/1.4 system-ui"><style>#lp-owner-tools a,#lp-owner-tools button{color:#173a36!important;background:transparent!important;border:0;text-decoration:none;padding:10px 6px;min-height:44px;display:inline-flex;align-items:center;font:inherit}#lp-owner-tools form{margin:0;display:inline-flex}</style>'+share+'<a href="/__lp/shares">分享管理</a><form method="post" action="/__lp/logout"><button type="submit">退出</button></form></nav>';
}
const uiScript = 'document.querySelectorAll("[data-copy],[data-share]").forEach(b=>{const id=b.dataset.copy||b.dataset.share;const input=document.getElementById(id);const status=document.querySelector("[data-status=\\\""+id+"\\\"]");if(b.dataset.share&&typeof navigator.share==="function")b.hidden=false;b.addEventListener("click",async()=>{try{if(b.dataset.share){await navigator.share({title:"Lemon Pages",url:input.value});status.textContent="已打开系统分享";}else{await navigator.clipboard.writeText(input.value);status.textContent="已复制链接";}}catch(e){input.focus();input.select();status.textContent="请长按链接复制，或使用系统分享。";}});});';

/** Live homepage scope: only the build-generated metadata projection, never owner HTML. */
export function liveHome(index,options,owner,expiresAt){
  const {view,sort,limit}=options;
  const url=(v,s=sort,n=limit)=>"?view="+encodeURIComponent(v)+"&amp;sort="+encodeURIComponent(s)+"&amp;limit="+encodeURIComponent(n);
  const date=g=>g[sort]||"";
  const groups=[...index].sort((a,b)=>date(b).localeCompare(date(a))||a.title.localeCompare(b.title)||a.project.localeCompare(b.project));
  const line=g=>'<div class="topic"><span title="'+esc(g.title)+'">'+esc(g.title)+'</span><span title="'+esc(g.project||"待归属")+'">'+esc(g.project||"待归属")+'</span><time datetime="'+esc(date(g))+'" title="'+esc(date(g).slice(0,10))+'">'+esc(date(g).slice(5,10)||"—")+'</time></div>';
  const header='<div class="topic head"><span>专题</span><span>分组</span><span>时间</span></div>';
  const projects=new Map();
  for(const g of groups){const name=g.project||"待归属";if(!projects.has(name))projects.set(name,[]);projects.get(name).push(g);}
  const directory=[...projects].sort(([a,x],[b,y])=>y.length-x.length||a.localeCompare(b)).map(([name,rows])=>'<details><summary>'+esc(name)+' <small>'+rows.length+'</small></summary>'+header+rows.map(line).join("")+'</details>').join("");
  const controls='<div class="controls"><a'+(sort==="updated"?' aria-current="true"':'')+' href="'+url("recent","updated")+'">最近更新</a><a'+(sort==="created"?' aria-current="true"':'')+' href="'+url("recent","created")+'">首次发布</a> '+["10","20","50","100","all"].map(n=>'<a'+(n===limit?' aria-current="true"':'')+' href="'+url("recent",sort,n)+'">'+(n==="all"?"全部":n)+'</a>').join("")+'</div>';
  const content=view==="recent"?controls+header+groups.slice(0,limit==="all"?groups.length:Number(limit)).map(line).join(""):'<div class="projects">'+directory+'</div>';
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>柠檬集 · 实时首页分享</title><style>'+
  ':root{font:14px/1.4 system-ui,sans-serif;color:#26332e;background:#f4f5f2}*{box-sizing:border-box}body{margin:0}main{max-width:1180px;margin:auto;padding:12px 24px}h1{font-size:20px;margin:0 0 8px}nav,.controls{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:6px 0 10px;border-bottom:1px solid #dfe4dd}a{color:inherit}nav a{text-decoration:none;padding:5px 2px}a[aria-current]{font-weight:650;border-bottom:2px solid #38553d}.topic{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,140px) 90px;gap:12px;align-items:center;height:34px;padding:0 8px;border-bottom:1px solid #dfe4dd;background:white}.topic>*{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.topic>:last-child{text-align:right;font-variant-numeric:tabular-nums}.head,small,time,.topic>:nth-child(2){color:#65716a;font-size:12px}.projects{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:8px;align-items:start}details{background:white;border:1px solid #dfe4dd;border-radius:5px;min-width:0}details[open]{grid-column:1/-1}summary{padding:7px 10px;cursor:pointer;overflow-wrap:anywhere}footer{font-size:12px;color:#65716a;margin-top:12px}@media(max-width:720px){main{padding:12px}.projects{grid-template-columns:repeat(2,minmax(0,1fr))}.topic{grid-template-columns:minmax(0,1fr) minmax(0,72px) 40px;gap:6px;padding:0 4px;font-size:13px}.topic>:nth-child(2),time{font-size:11px}}'+
  '</style></head><body><main><h1>柠檬集 · Lemon Pages</h1><nav><a '+(view==="directory"?'aria-current="page" ':'')+'href="'+url("directory")+'">项目</a><a '+(view==="recent"?'aria-current="page" ':'')+'href="'+url("recent")+'">最新</a><small>'+groups.length+' 个专题 · 只读分享</small></nav>'+content+'<footer>有效期至 '+esc(new Date(expiresAt).toISOString())+' · <a href="'+esc(owner)+'/">原始首页（需要密码）</a></footer></main></body></html>';
}

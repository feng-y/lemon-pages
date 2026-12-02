// Fast shares resolve the current committed version, not mutable asset URLs.
// Keep the source origin fixed: no caller-controlled host, branch or URL.
const REPO="feng-y/lemon-pages", MAX_SOURCE=512*1024, MAX_CATALOG=2*1024*1024;
const safePath=p=>typeof p==="string"&&p.length<=1000&&p.startsWith("reports/")&&p.split("/").every(s=>/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(s));
const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
async function read(fetcher,url,limit){
  const res=await fetcher(url,{redirect:"manual",headers:{"Accept":url.startsWith("https://api.github.com/")?"application/vnd.github+json":"application/octet-stream","User-Agent":"lemon-pages-commit-share"},
    signal:AbortSignal.timeout(8000)});
  if(res.status!==200||!res.body)throw new Error("commit source unavailable");
  const length=Number(res.headers.get("Content-Length"));
  if(length>limit)throw new Error("commit source exceeds limit");
  const reader=res.body.getReader(),parts=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit)throw new Error("commit source exceeds limit");
      parts.push(value);
    }
  }finally{await reader.cancel().catch(()=>{});}
  const bytes=new Uint8Array(size);let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
  return bytes.buffer;
}
const json=b=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
export async function commitSource(path,commit,expected,fetcher=fetch){
  if(!safePath(path)||!(/^[0-9a-f]{40}$/).test(commit)||!(/^[0-9a-f]{64}$/).test(expected))
    throw new Error("invalid commit source");
  const raw="https://raw.githubusercontent.com/"+REPO+"/"+commit+"/";
  const [refBytes,catalogBytes,bytes]=await Promise.all([
    read(fetcher,"https://api.github.com/repos/"+REPO+"/git/ref/heads/main",65536),
    read(fetcher,raw+".to-pages/catalog.json",MAX_CATALOG),
    read(fetcher,raw+"public/"+path+"/index.html",MAX_SOURCE),
  ]);
  const ref=json(refBytes);
  if(ref.ref!=="refs/heads/main"||ref.object?.type!=="commit"||ref.object.sha!==commit)
    throw new Error("commit is not current main");
  const catalog=json(catalogBytes);
  if(catalog.output_dir!=="public"||![1,2].includes(catalog.schema)||!Array.isArray(catalog.topics))
    throw new Error("invalid catalog");
  const matches=[];
  for(const topic of catalog.topics){
    if(!Array.isArray(topic.versions))throw new Error("invalid catalog versions");
    for(const version of topic.versions)if(version.path===path)matches.push({title:topic.title,version:version.label});
  }
  if(matches.length!==1||typeof matches[0].title!=="string"||typeof matches[0].version!=="string"||
     !bytes.byteLength||await hash(bytes)!==expected)throw new Error("unregistered or changed report");
  // Invalid UTF-8 cannot become a differently interpreted snapshot.
  new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  return {bytes,report:{...matches[0],files:{"index.html":{sha256:expected,bytes:bytes.byteLength,type:"text/html; charset=utf-8"}}}};
}

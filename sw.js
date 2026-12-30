// 文件按内容编号存放。只有整套文件写完才改目录，旧标签页继续用打开时的目录。
const root=self.registration.scope;
const address=path=>new URL(path,root).href;
const storage=()=>caches.open("walk:"+root);
const stateKey=address(".versions");
const catalog="data/index.json", weekly="weekly.json";

async function state(cache) {
  return await (await cache.match(stateKey))?.json() ?? {tabs:{}};
}
function save(cache,versions) {
  return cache.put(stateKey,Response.json(versions));
}
function entries(index) {
  const paths=new Map();
  for (const {file,v} of index.front) if (file!==weekly) paths.set(file,v);
  for (const group of Object.values(index.files))
    for (const {file,v} of group) paths.set("data/"+file,v);
  if (!paths.has("index.html")) throw Error("缺首页");
  for (const [path,v] of paths) {
    if (!/^[\w.-]+(\/[\w.-]+)*$/.test(path) || address(path)!==root+path ||
        !/^[a-f0-9]{10}$/.test(v)) throw Error("目录不完整");
  }
  return paths;
}
function fileKey(path,v) {
  return address(path+"?v="+v);
}
async function download(url,timeout=15000) {
  // Last-Modified 只精确到秒，同秒发布可能误回 304。目录和周报直接取正文。
  // 带编号的文件已经由 store 按内容复用，只有缓存里缺的才来这里。
  const response=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(timeout)});
  if (response.status!==200) throw Error("下载未完成");
  return response;
}
async function store(cache,url,v) {
  if (await cache.match(url)) return;
  const response=await download(url);
  // 与 export._mark 一致，防止发布过程中取到另一版的文件。
  const bytes=await crypto.subtle.digest("SHA-1",await response.clone().arrayBuffer());
  const mark=Array.from(new Uint8Array(bytes,0,5),b=>b.toString(16).padStart(2,"0")).join("");
  if (mark!==v) throw Error("文件编号不符");
  await cache.put(url,response);
}
async function pruneTabs(versions) {
  const open=new Set((await self.clients.matchAll({includeUncontrolled:true})).map(c=>c.id));
  for (const id of Object.keys(versions.tabs)) if (!open.has(id)) delete versions.tabs[id];
}
async function refresh(cache,versions) {
  const index=await (await download(address(catalog))).json();
  const paths=entries(index);
  await pruneTabs(versions);
  // 清掉上次断网留下的废件，保留仍在看的页面、已备好的更新和这次可复用的文件。
  const keep=new Set([stateKey,address(weekly)]);
  for (const item of [index,versions.active,versions.pending,...Object.values(versions.tabs)])
    if (item) for (const [path,v] of entries(item)) keep.add(fileKey(path,v));
  for (const {url} of await cache.keys()) if (!keep.has(url)) await cache.delete(url);
  await Promise.all([...paths].map(([path,v])=>store(cache,fileKey(path,v),v)));
  if (!versions.active) versions.active=index;
  versions.pending=JSON.stringify(index)===JSON.stringify(versions.active)?null:index;
  await save(cache,versions);
}

// 目录变更串行写。下载时页面仍可直接读以前存好的文件。
let queue=Promise.resolve();
function change(fn) {
  const next=queue.then(async()=>{
    const cache=await storage();
    return fn(cache,await state(cache));
  });
  queue=next.catch(()=>{});
  return next;
}
async function markets(cache) {
  const url=address(weekly);
  try {
    const response=await download(url,2000);
    const data=await response.clone().json();
    if (!Array.isArray(data?.markets) || !Array.isArray(data?.gone)) throw Error();
    await cache.put(url,response.clone());
    return response;
  } catch {
    return await cache.match(url) ?? Response.json({gone:[],markets:[]});
  }
}
self.addEventListener("install",event=>{
  event.waitUntil(change(async(cache,versions)=>{
    if (!versions.active) await Promise.all([refresh(cache,versions),markets(cache)]);
  }));
});
self.addEventListener("activate",event=>{
  event.waitUntil(change(async(cache,versions)=>{
    await self.clients.claim();
    // 首次安装时已经打开的页面没经过下面的导航，也要留住当时的目录。
    for (const client of await self.clients.matchAll()) versions.tabs[client.id]??=versions.active;
    await save(cache,versions);
  }));
});

self.addEventListener("message",event=>{
  const type=event.data?.type;
  if (type!=="check" && type!=="apply") return;
  event.waitUntil(change(async(cache,versions)=>{
    if (type==="check") {
      try { await refresh(cache,versions); } catch { versions=await state(cache); }
      if (versions.pending || JSON.stringify(versions.tabs[event.source.id]??versions.active)!==JSON.stringify(versions.active))
        event.source.postMessage({type:"ready"});
    } else {
      if (versions.pending) {
        versions.active=versions.pending;
        versions.pending=null;
        try { await save(cache,versions); }
        catch {
          event.source.postMessage({type:"retry"});
          return;
        }
      }
      event.source.postMessage({type:"reload"});
    }
  }));
});

async function fromIndex(cache,index,path,request) {
  if (!index) return fetch(request);
  if (path===catalog) return Response.json(index);
  const v=entries(index).get(path);
  if (!v) return fetch(request);
  return await cache.match(fileKey(path,v)) ?? Response.error();
}
async function serve(event,path) {
  const cache=await storage();
  if (path===weekly) return markets(cache);
  const versions=await state(cache);
  const index=versions.tabs[event.clientId]??versions.active;
  return fromIndex(cache,index,path,event.request);
}
self.addEventListener("fetch",event=>{
  const {request, resultingClientId:id}=event;
  if (request.method!=="GET" || request.headers.has("Authorization") || !request.url.startsWith(root)) return;
  // 刷新时请求可能带着 #/places 等路由，缓存只按文件路径查找。
  const path=request.url.slice(root.length).split(/[?#]/,1)[0]||"index.html";
  if ((id || request.mode==="navigate") && path==="index.html") {
    event.respondWith(change(async(cache,versions)=>{
      // 断网重开也回收已关闭的标签页。写不进新记录时，仍可读已存好的页面。
      try {
        await pruneTabs(versions);
        if (id) versions.tabs[id]=versions.active;
        await save(cache,versions);
      } catch {}
      // 导航用刚分给新文档的目录。发起刷新的页面可能还在用旧版。
      return fromIndex(cache,versions.active,path,request);
    }));
  } else event.respondWith(serve(event,path));
});

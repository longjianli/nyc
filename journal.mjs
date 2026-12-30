// 收藏、取消、打卡和偏好清零都只追加，旧备份不能把取消过的收藏带回来。
export const ratings=["超预期","符合预期","踩雷"];
const validId=/^\d{13}-[a-f0-9]{32}$/;
function check(ok) {
  if (!ok) throw new Error("记录或同步响应不完整");
}
function clean({id,type,slug,name,area="",kind="",rating,note=""}) {
  check(typeof id==="string" && validId.test(id));
  if (type==="reset") return {id,type};
  check(["save","remove","visit"].includes(type));
  check([slug,name,area,kind].every(x=>typeof x==="string") && slug && name);
  const row={id,type,slug,name,area,kind};
  if (type==="visit") {
    check(ratings.includes(rating) && typeof note==="string" && note.length<=200);
    return {...row,rating,note};
  }
  return row;
}
export function entry(type,shop={},rating,note) {
  const id=Date.now()+"-"+crypto.randomUUID().replaceAll("-","");
  return clean({id,type,slug:shop.slug,name:shop.name,area:shop.area||shop.town,kind:shop.kind,rating,note});
}
export function merge(...groups) {
  const byId=new Map();
  for (const rows of groups) {
    check(Array.isArray(rows));
    for (const raw of rows) {
      const row=clean(raw);
      const found=byId.get(row.id);
      check(!found || JSON.stringify(found)===JSON.stringify(row));
      byId.set(row.id,row);
    }
  }
  return [...byId.values()].sort((a,b)=>a.id<b.id?1:a.id>b.id?-1:0);
}
export const backup=rows=>JSON.stringify(merge(rows),null,2);

export function summary(rows,data) {
  const saved=new Map(), seen=new Set(), visits=[], feedback=[], visited=new Set();
  let active=true;
  for (const row of merge(rows)) {
    if (row.type==="reset") {active=false; continue;}
    const slug=data.resolve(row.slug);
    if (row.type==="visit") {
      visits.push({...row,slug});
      if (active) {
        const shop=data.shop(slug);
        const area=shop?.area||row.area;
        feedback.push({rating:row.rating,kind:shop?.kind||row.kind,area});
        if (area) visited.add(area);
      }
    } else if (!seen.has(slug)) {
      seen.add(slug);
      if (row.type==="save") saved.set(slug,{...row,slug});
    }
  }
  return {saved,visits,feedback,visited:[...visited]};
}

// 一个事务内按编号合并，避免另一标签页或后台同步覆盖刚写入的打卡。
let opening;
function openDB() {
  return opening??=new Promise((resolve,reject)=>{
    const request=indexedDB.open("nyc-journal",1);
    request.onupgradeneeded=()=>{
      request.result.createObjectStore("records",{keyPath:"id"});
      request.result.createObjectStore("device");
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
export async function local(rows=[],token,ack) {
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(["records","device"],rows.length || token!==undefined || ack?"readwrite":"readonly");
    const records=tx.objectStore("records"), device=tx.objectStore("device");
    if (token!==undefined) {
      device.delete("confirmed");
      if (token) device.put(token,"token");
      else device.delete("token");
    }
    const key=device.get("token"), confirmed=device.get("confirmed"), read=records.getAll();
    let result;
    read.onsuccess=()=>{
      try {
        if (ack && key.result!==ack.token) {tx.abort(); return;}
        if (ack) device.put(ack.ids,"confirmed");
        const synced=new Set(ack?.ids??confirmed.result);
        const all=merge(read.result,rows);
        const known=new Set(read.result.map(r=>r.id));
        for (const row of all) if (!known.has(row.id)) records.add(row);
        result={rows:all,added:all.length-known.size,token:key.result,
          pending:all.filter(r=>!synced.has(r.id)).length};
      } catch { tx.abort(); }
    };
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(tx.error);
  });
}

function encode(row) {
  const bytes=new TextEncoder().encode(JSON.stringify(row));
  return btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(""));
}
function decode(content) {
  const bytes=Uint8Array.from(atob(content),c=>c.charCodeAt(0));
  return clean(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)));
}

// 只向令牌所属账号的私有库写入。只新建，永不传覆盖已有文件所需的 sha。
export async function sync(token,rows,request=fetch,signal) {
  async function api(path,body) {
    const response=await request("https://api.github.com"+path,{
      headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json",
        ...(body?{"Content-Type":"application/json"}:{})},
      cache:"no-store",redirect:"error",credentials:"omit",referrerPolicy:"no-referrer",
      signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000),
      method:body?"PUT":"GET",body:body?JSON.stringify(body):undefined
    });
    check(response.ok);
    return response.json();
  }
  const {login}=await api("/user");
  check(/^[a-zA-Z0-9-]+$/.test(login));
  const base="/repos/"+login+"/nyc-checkins";
  const repo=await api(base);
  check(repo.private===true && repo.owner.login===login);
  const tree=await api(base+"/git/trees/"+encodeURIComponent(repo.default_branch)+"?recursive=1");
  check(!tree.truncated);
  const known=new Set(rows.map(r=>r.id)), remote=new Set(), incoming=[];
  for (const {type,path} of tree.tree) {
    if (type!=="blob" || !path.startsWith("records/") || !path.endsWith(".json")) continue;
    const id=path.slice(8,-5);
    check(validId.test(id));
    remote.add(id);
    if (known.has(id)) continue;
    const row=decode((await api(base+"/contents/"+path)).content);
    check(row.id===id);
    incoming.push(row);
  }
  const outgoing=merge(rows).filter(r=>!remote.has(r.id));
  let pending=outgoing.length;
  for (const row of outgoing) {
    try {
      await api(base+"/contents/records/"+row.id+".json",{message:"同步记录",content:encode(row)});
      remote.add(row.id);
      pending--;
    } catch {break;}
  }
  return {rows:merge(rows,incoming),pending,confirmed:[...remote]};
}

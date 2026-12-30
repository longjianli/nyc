import {backup,entry,local,merge,ratings,summary,sync} from "./journal.mjs";
import {esc,dateText,sourceTag} from "./pages.mjs";
import {nyDate} from "./data.mjs";

function cards(rows,data) {
  return '<div class="grid">'+rows.map(row=>{
    const shop=data.shop(row.slug);
    const title=shop?`<a href="#/shop/${encodeURIComponent(shop.slug)}">${esc(shop.name)}</a>`:esc(row.name);
    const date=dateText(nyDate(new Date(Number(row.id.slice(0,13)))));
    const info=[date,row.area,shop && shop.name!==row.name?"原名 "+row.name:""].filter(Boolean);
    return `<article class="tile"><p class="meta">${info.map(esc).join(" · ")}</p><h3>${title}</h3>
      ${row.rating?`<b>${row.rating}</b>`:""}${row.note?`<p>${esc(row.note)}</p>`:""}
      ${shop?sourceTag(shop):""}
      ${row.type==="save"?`<button data-remove="${row.id}">取消收藏</button>`:""}</article>`;
  }).join("")+"</div>";
}

function lists(view,data) {
  const {saved,visits}=view;
  return `<section><h2>想去 · ${saved.size}</h2>${saved.size?cards([...saved.values()],data):
    '<p>在地点页点「收藏」，把想去的店放在这里。</p><a class="out" href="#/places">去挑几家店</a>'}</section>
    <section><h2>去过 · ${visits.length} 次</h2>${visits.length?cards(visits,data):
    '<p>逛完在地点页打卡，记下下次还想看的东西。</p>'}</section>`;
}
export function journalPage(view,data) {
  return `<div class="journal"><h1>收藏与打卡</h1>
    <a class="out" href="#/settings">设置与同步</a><span class="sync meta"></span>
    <div role="status"></div><div id="lists">${lists(view,data)}</div>
    <section><h2>动线偏好</h2><p>条件相同时，「超预期」让同类或同街区的店稍微靠前，「踩雷」让同类店稍微靠后。「符合预期」不影响排序。</p><p>两种影响相抵，多次打卡不叠加。探索时优先去没打过卡的街区。</p>
    <p>清零后从下一次打卡重新算，收藏和打卡都保留。</p><button id="reset">偏好清零</button><div role="status"></div></section>
    <section><h2>备份与恢复</h2><p>文件包含收藏、打卡和备注，请私下保存。导入时只补新记录。</p>
    <div class="actions"><button id="export">导出 JSON</button><button id="choose">导入 JSON</button>
    <input hidden type="file" id="import" accept=".json,application/json"></div><div role="status"></div></section></div>`;
}
export function settingsPage(enabled) {
  return `<div class="journal reading"><a href="#/me">返回收藏与打卡</a><h1>设置</h1>
    <section><h2>带出门用</h2>
    <p>在 iPhone 上用 Safari 打开本站，点「分享」，选「添加到主屏幕」。先联网从主屏幕打开一次，页脚出现「离线可用」后，坐地铁没信号也能查店、看地图和打卡。</p>
    <p>以后从同一个入口打卡。长期不用时系统可能清除本机数据，请定期备份或开启同步。</p></section>
    <section><h2>私有同步</h2><p class="sync" aria-live="polite"></p>
    <p>开启后会把本机收藏、打卡、备注和偏好清零记录同步到自己的 GitHub 私有仓库。换设备时用同一账号的令牌取回记录。</p>
    <ol><li>打开 <a rel="noreferrer" href="https://github.com/settings/personal-access-tokens/new">GitHub 新建令牌页</a>，填写名称和有效期。</li>
    <li>在 Repository access 选 Only select repositories，只选私有仓库 nyc-checkins。</li>
    <li>在 Permissions 里只加 Contents，选 Read and write。生成后把令牌粘贴到下面。</li></ol>
    <p>令牌只保存在本机浏览器里。请只在自己的设备上使用。到期后可重新生成。</p>
    <label>GitHub 令牌<input type="password" autocomplete="off" spellcheck="false" id="key"></label>
    <div class="actions"><button id="enable">${enabled?"更换令牌":"开启同步"}</button>
    ${enabled?'<button id="retry">立即同步</button><button id="forget">移除本机令牌</button>':""}</div>
    <div role="status"></div>
    <p>移除后停止本机同步，保留所有记录。要撤销令牌，请到 <a rel="noreferrer" href="https://github.com/settings/personal-access-tokens">GitHub 令牌列表</a> 找到它，点 Delete。</p></section></div>`;
}
export function controls(saved) {
  return `<div class="journal"><div class="actions">
    <button id="favorite" aria-pressed="${saved}">${saved?"取消收藏":"收藏"}</button>
    <button id="checkin" aria-expanded="false" aria-controls="visit">打卡</button>
    <a href="#/me">我的记录</a></div>
    <div id="visit" hidden><label>短备注（选填）<input maxlength="200" autocomplete="off" id="memo"></label>
    <div class="actions">${ratings.map(r=>`<button data-rating="${r}">${r}</button>`).join("")}</div></div>
    <div role="status"></div><small class="sync"></small></div>`;
}

let status="", active, again=false;
function report(message) {
  status=message;
  const el=document.querySelector(".journal .sync");
  if (el) el.textContent=status;
}
function update(main,data,view,shop) {
  const list=main.querySelector("#lists");
  if (list) list.innerHTML=lists(view,data);
  const favorite=main.querySelector("#favorite");
  if (favorite && shop) {
    const saved=view.saved.has(shop.slug);
    favorite.textContent=saved?"取消收藏":"收藏";
    favorite.setAttribute("aria-pressed",String(saved));
  }
}
let refresh;
export async function synchronize() {
  if (active) {again=true; return;}
  const task=active=new AbortController();
  let pending=0;
  try {
    const device=await local();
    const {token,rows}=device;
    pending=device.pending;
    if (!token || task.signal.aborted) return;
    report("正在同步…");
    const result=await sync(token,rows,fetch,task.signal);
    if (task.signal.aborted) return;
    const saved=await local(result.rows,undefined,{token,ids:result.confirmed});
    if (task.signal.aborted) return;
    if (saved.added) refresh?.(saved.rows);
    report(saved.pending?`有 ${saved.pending} 条还没同步，下次自动重试。`:"已同步");
  } catch {
    if (!task.signal.aborted) report((pending?`有 ${pending} 条还没同步。`:"同步未完成。")+"请检查网络和令牌，下次自动重试。");
  } finally {
    active=undefined;
    if (again) {again=false; synchronize();}
  }
}
export function mountJournal(main,data,state,shop) {
  const root=main.querySelector(".journal");
  if (!root) return;
  const get=s=>root.querySelector(s);
  const tell=(text,section)=>{
    const target=section?.querySelector('[role="status"]')??get('[role="status"]');
    target.textContent=text;
  };
  report(state.token?status||"等待同步":"只保存在本机");
  let view=summary(state.rows,data);
  refresh=rows=>{
    if (!root.isConnected) return;
    view=summary(rows,data);
    update(root,data,view,shop);
  };
  async function add(rows,message,section) {
    const result=await local(rows);
    if (root.isConnected) {
      view=summary(result.rows,data);
      update(root,data,view,shop);
      tell(message??`新增 ${result.added} 条记录`,section);
    }
    if (result.token) synchronize();
  }
  async function run(button,work) {
    if (button.disabled) return;
    const buttons=button.dataset.rating ? root.querySelectorAll("[data-rating]") : [button];
    for (const b of buttons) b.disabled=true;
    for (const el of root.querySelectorAll('[role="status"]')) el.textContent="";
    try {await work();}
    catch {tell("没能保存。请检查文件格式和浏览器存储空间。",button.closest("section"));}
    finally {for (const b of buttons) b.disabled=false;}
  }
  if (get("#import")) get("#import").onchange=async e=>{
    const file=e.target.files[0];
    e.target.value="";
    if (file) await run(get("#choose"),async()=>add(merge(JSON.parse(await file.text())),undefined,get("#import").closest("section")));
  };
  root.onclick=e=>{
    const b=e.target.closest("button");
    if (!b) return;
    if (b.id==="checkin") {
      const panel=get("#visit");
      panel.hidden=!panel.hidden;
      b.setAttribute("aria-expanded",String(!panel.hidden));
      if (!panel.hidden) get("#memo").focus();
      return;
    }
    if (b.id==="choose") return get("#import").click();
    run(b,async()=>{
      if (b.id==="favorite") {
        const saved=view.saved.has(shop.slug);
        await add([entry(saved?"remove":"save",shop)],saved?"已取消收藏":"已收藏");
      } else if (b.dataset.rating) {
        const memo=get("#memo");
        await add([entry("visit",shop,b.dataset.rating,memo.value.trim())],"已记下 · "+b.dataset.rating);
        memo.value="";
        get("#visit").hidden=true;
        get("#checkin").setAttribute("aria-expanded","false");
        get("#checkin").focus();
      } else if (b.dataset.remove) {
        const row=[...view.saved.values()].find(r=>r.id===b.dataset.remove);
        await add([entry("remove",row)],"已取消收藏");
      } else if (b.id==="reset") {
        await add([entry("reset")],"偏好已清零，记录已保留",b.closest("section"));
      } else if (b.id==="export") {
        const a=document.createElement("a");
        a.href=URL.createObjectURL(new Blob([backup((await local()).rows)],{type:"application/json"}));
        a.download="nyc-"+nyDate()+".json";
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),60000);
      } else if (b.id==="retry") synchronize();
      else if (b.id==="enable" || b.id==="forget") {
        const token=b.id==="enable"?get("#key").value.trim():"";
        if (b.id==="enable" && !token) return tell("请先粘贴令牌。");
        active?.abort();
        const next=await local([],token);
        if (root.isConnected) {
          main.innerHTML=settingsPage(!!token);
          mountJournal(main,data,next);
        }
        if (token) synchronize();
      }
    });
  };
}

import {nyNow} from "./data.mjs";
import {plan,prepareSubway} from "./plan.mjs";
import {bullet,dateText,esc,external,link,nyDate,railLine,routable,sourceTag,time} from "./pages.mjs";
import {tripMap} from "./tripmap.mjs";

const topics={shop:"小店",culture:"看展",coffee:"咖啡",food:"吃饭",event:"限时活动"};
const key=item=>item.slug??"event:"+item.id;
const title=item=>item.name??item.title;
const boroughs={Manhattan:"曼哈顿",Brooklyn:"布鲁克林",Queens:"皇后区"};
const presets=[
  ["小店和咖啡",["shop","coffee"],"clear",false],
  ["雨天看展",["culture"],"rain",false],
  ["轻松逛三站",["shop","food"],"clear",true],
];

export function defaults(instant=new Date()) {
  const {min,day}=nyNow(instant);
  const today=day>=5 && min<=960;
  const d=new Date(nyDate(instant)+"T12:00Z");
  if (!today) d.setUTCDate(d.getUTCDate()+((5-day+7)%7||7));
  return {date:d.toISOString().slice(0,10),depart:today?Math.max(660,Math.ceil(min/30)*30):660,
    interests:[],people:1,explore:50};
}

export function readOptions(form) {
  const [h,m]=form.get("depart").split(":").map(Number);
  return {date:form.get("date"),depart:h*60+m,fullDay:form.has("fullDay"),lazy:form.has("lazy"),
    weather:form.get("weather"),maxTravel:Number(form.get("maxTravel")),people:Number(form.get("people")),
    interests:form.getAll("interests"),explore:Number(form.get("explore")),anchor:form.get("anchor"),where:form.get("where")??""};
}

export async function loadSubway(index,request=fetch) {
  const entry=index.front?.find(f=>f.file==="subway.json");
  if (!entry) return;
  try {
    const response=await request(entry.file+"?v="+encodeURIComponent(entry.v));
    if (response.ok) return prepareSubway(await response.json());
  } catch { return; }
}

export function loadNightVenues(data) {
  return Promise.all(data.shops.map(async s=>{
    if (!s.day_only || s.layer==="town" || s.town) return s;
    try {
      const card=await data.detail(s.slug);
      return {...s,day_only_where:card?.day_only_where};
    } catch { return s; }
  }));
}

function directions(t) {
  if (!t.legs) return "";
  const rows=t.legs.map(({line,direction,board,to},i)=>{
    const via=i && t.legs[i-1].to!==board ? "走到 "+esc(board)+"，" : "";
    return `<p>${bullet(line)}${via}${i?"换":"坐"} ${esc(railLine(line))}到 ${esc(to)}<br><small>往 ${esc(direction)} 方向</small></p>`;
  });
  return `<div class="rail">${rows.join("")}</div>`;
}

const pill=(text,icons="")=>`<span class="pill">${icons}${text}</span>`;
const hop=text=>`<li class="hop">${pill(text)}</li>`;

// 时间轴的头一行：几点、从哪出发、怎么坐。细节折起来。
function commute({travel:t,depart}) {
  const street=t.legs ? (t.legs[0].line==="1"?"百老汇大道":"中央公园西侧") : "";
  const subway=t.changes==null?"":pill(`地铁约 ${t.minutes} 分钟 · ${t.changes?"换乘 "+t.changes+" 次":"直达"}`,
    (t.legs??[]).map(l=>bullet(l.line)).join(""));
  const taxi=t.taxi==null?"":`打车约 ${t.taxi} 分钟${t.fare?"，约 "+t.fare+" 美元":""}`+
    (t.recommendTaxi==null?"":t.recommendTaxi?"，建议打车":"，坐地铁就好");
  const front=taxi && (!subway || t.recommendTaxi);
  const more=directions(t)+(subway?"<p>时间按周六白天的班次估算。</p>":"")+(taxi && !front?`<p>${taxi}</p>`:"");
  return `<li class="depart"><small>${time(depart)}</small><b class="node" aria-hidden="true"></b>
    <div><p>从${street} 103 St 地铁站出发</p><div class="pills">${subway}${front?pill(taxi):""}</div>
    ${more?`<details><summary>怎么坐</summary>${more}</details>`:""}</div></li>
    ${t.legs?hop("下车后步行 "+t.walk+" 分钟"):""}`;
}

async function stop(data,{item,start,end,walk,checkHours},i,anchor) {
  const venue=item.slug??item.shop;
  const shop=venue && (checkHours || item.booking==="required" || item.day_only)
    ? await data.detail(venue) ?? {} : {};
  const dest=item.slug && link("shop",item.slug,item.name);
  const map="https://maps.apple.com/?q="+encodeURIComponent(title(item))+"&sll="+item.lat+","+item.lon;
  const verify="出门前先看一眼营业时间";
  const book=item.booking==="required" ? external(shop.booking_url,"先订好") || "<b>先订好</b>" :
    item.booking==="advised" ? "<span>最好先订</span>" : "";
  const notes=book+(checkHours?external(shop.website||item.url,verify)||external(map,verify):"")+
    (item.day_only?"<span>建议白天前往</span>":"");
  const more=`<p>停留约 ${end-start} 分钟</p>`+(item.day_only && shop.day_only_where?`<p>${esc(shop.day_only_where)}</p>`:"")+
    (item.slug?external(map,"在地图上看").replace("<a ",`<a aria-label="在地图上看 ${esc(item.name)}" `)+sourceTag(item):"");
  const where=item.slug ? [item.area,item.kind] : [item.venue||item.address,item.kind];
  return `${walk?hop("步行 "+walk+" 分钟"):""}<li data-stop="${esc(key(item))}">
    <small>${time(start)}<i>–${time(end)}</i></small>
    <button type="button" class="node" aria-label="在小地图上看第 ${i+1} 站"><span>${i+1}</span></button>
    <div><h3>${item.slug?dest:external(item.url,item.title)||esc(item.title)}</h3>
    <p class="meta">${[...where,key(item)===anchor && "你点的店"].filter(Boolean).map(esc).join(" · ")}</p>
    ${item.line||item.why?`<p class="why">${esc(item.line||item.why)}</p>`:""}
    ${notes?`<div class="notes">${notes}</div>`:""}
    <details><summary>细节</summary>${more}</details></div></li>`;
}

// 小地图在前，时间轴在后。电脑上左右并排，手机上地图停在顶端。
async function itinerary(data,p,anchor) {
  const rows=await Promise.all(p.stops.map((s,i)=>stop(data,s,i,anchor)));
  return `<div class="route">${tripMap(p,data.subway)}<ol class="timeline">${commute(p)}${rows.join("")}</ol></div>`;
}

// 只列有店的街区。
function places({shops,areas},current="") {
  const ready=new Set(shops.filter(routable).map(s=>s.area));
  const option=(value,label)=>`<option value="${esc(value)}"${value===current?" selected":""}>${esc(label)}</option>`;
  return option("","哪都行")+[...new Set(areas.map(a=>a.borough))].map(b=>{
    const names=areas.filter(a=>a.borough===b && ready.has(a.name)).map(a=>a.name).sort();
    if (!b || !names.length) return "";
    const label=boroughs[b]??b;
    return `<optgroup label="${esc(label)}">${option("borough:"+b,label+"都行")}${names.map(n=>option(n,n)).join("")}</optgroup>`;
  }).join("");
}

export function candidates(data,options,veto) {
  return plan(data,{...options,veto}).plans.flatMap(p=>p.stops.map(s=>s.item));
}

export async function results(data,options) {
  const {plans,holiday,walksOnly}=plan(data,options);
  const walks='<a class="out" href="#/walks">挑一条散步路线</a>';
  if (walksOnly) return `<h2>${holiday}去散步</h2><p>多数店会休息，今天只排散步。</p>${walks}`;
  const note=holiday?`<p>这天是${holiday}，有的店会改时间。</p>`:"";
  if (!plans.length) return note+"<p>"+(options.anchor?
    "点名的地方在这组条件下排不进来。换个时间，或取消点名。":options.where?
    "这一块在这组条件下排不出行程。换一天、换个时间，或把范围放大一点。":
    "这段时间凑不出合适的行程。试试中午出发，或放宽车程。")+"</p>"+walks;
  // 几套都在同一个街区时，街区名分不出谁是谁，改用打头那家的名字。
  const same=plans.length>1 && new Set(plans.map(p=>p.area)).size<plans.length;
  const name=p=>same ? title(p.stops.find(s=>key(s.item)===p.anchor).item) : p.area;
  const cards=await Promise.all(plans.map(async (p,i)=>{
    return `<article class="trip" tabindex="-1"${i?" hidden":""}><header><div><p class="meta">方案 ${i+1} · ${p.stops.length} 站 · ${time(p.stops.at(-1).end)} 结束</p>
      <h2>${esc(name(p))}</h2></div>
      <a class="secondary" href="#/share/${shareKey(p,options)}">分享这条动线</a></header>
      ${await itinerary(data,p,p.anchor===options.anchor?p.anchor:null)}</article>`;
  }));
  const shortcuts=plans.length<2?"":`<div class="jumps" role="group" aria-label="选一套方案">${plans.map((p,i)=>
    `<button type="button" data-jump="${i}" aria-pressed="${!i}"><small>方案 ${i+1}</small><span>${esc(name(p))}</span>
     <small>${p.stops.length} 站 · 步行 ${p.stops.reduce((sum,s)=>sum+s.walk,0)} 分钟</small></button>`
  ).join("")}</div>`;
  const oneArea=options.where && !options.where.startsWith("borough:");
  const more=options.anchor || oneArea || options.people===2 ? "" :
    '<button type="button" class="secondary" id="more-areas">换一批街区</button>';
  return note+shortcuts+cards.join("")+more;
}

// 浏览器后退时，按这版数据重新取详情。过了出发日期就重新排。
export function restore(data,saved,today=nyDate()) {
  if (!saved || saved.options.date<today) return;
  return saved.keys ? subset(data,saved.keys) : data;
}

function subset(data,keys) {
  const keep=new Set(keys);
  return {...data,shops:data.shops.filter(s=>keep.has(key(s))),
    events:data.events.filter(e=>keep.has(key(e))),venues:data.venues??data.shops};
}

export async function itineraryPage(data,o,model=data) {
  const anchors=data.shops.filter(routable)
    .sort((a,b)=>a.name.localeCompare(b.name,"en"));
  const options=(rows,current)=>rows.map(([v,label])=>
    `<option value="${esc(v)}"${v===current?" selected":""}>${esc(label)}</option>`).join("");
  return `<h1>排一条动线</h1>
    <form id="trip">
    <div class="presets">${presets.map(([name],i)=>`<button type="button" data-preset="${i}">${name}</button>`).join("")}</div>
    <div class="fields">
    <label>哪一天<input required type="date" name="date" min="${nyDate()}" value="${esc(o.date)}"></label>
    <label>纽约出发时间<input required type="time" name="depart" value="${time(o.depart)}"></label>
    <label>想在哪一块<select name="where">${places(data,o.where)}</select></label>
    <label>同行<select name="people">${options([[1,"一个人"],[2,"两个人轮流选"]],o.people)}</select></label>
    <button type="submit">${o.people===2?"开始轮流选":"重新排"}</button></div>
    <details class="more-options"${o.anchor?" open":""}><summary>更多条件</summary>
    <div class="interests" role="group" aria-label="想逛什么">${Object.entries(topics).map(([v,label])=>
      `<label><input type="checkbox" name="interests" value="${v}" ${o.interests.includes(v)?"checked":""}>${label}</label>`).join("")}</div>
    <div class="fields">
    <label>天气<select name="weather">${options([["clear","晴或多云"],["rain","下雨"],["cold","很冷"]],o.weather)}</select></label>
    <label>单程<select name="maxTravel">${options([[Infinity,"远近都行"],[30,"半小时内"],[45,"45 分钟内"],[60,"一小时内"]],o.maxTravel)}</select></label>
    <label>点名一家<select name="anchor">${options([["","帮我挑"],...anchors.map(s=>[s.slug,[s.name,s.area].filter(Boolean).join(" · ")])],o.anchor)}</select></label>
    </div>
    <div class="tuning">
    <label><input name="fullDay" type="checkbox" ${o.fullDay?"checked":""}>逛一天</label>
    <label><input name="lazy" type="checkbox" ${o.lazy?"checked":""}>懒人模式</label>
    <label>稳妥<input type="range" name="explore" value="${esc(o.explore)}">探索</label></div>
    <p>选了哪一块，每一站都在那一块里。默认半天。懒人模式只逛一个街区，最多三站。没写明营业时间的店按平常开门的钟点排，出门前先看一眼。</p>
    <h3>怎么选店和估时间</h3><p>先看你想逛什么，再看推荐顺序。拉到稳妥只选前两档。半天留四小时，一天留八小时，都从出发时算起。</p>
    <p>地铁参考 MTA 周六白天常规班次，含候车、换乘和下车后的步行。没有合适的下车站时按街区估时。临时改线请在出发前核对。打车参考周末同时段。步行按直线距离乘 1.3，每分钟走 80 米。</p>
    <p>天黑后，按站中心估算，避开提醒里提到的地铁站周边。认不出站名时按店址和附近车站估算。实际出口和走哪条街，请出发前核对。</p></details>
    <small id="weather-now"></small>
    </form><section id="choices" tabindex="-1" aria-live="polite">${await results(model,o)}</section>`;
}

// 两轮只用同一批候选。取消点名后也不能偷偷补进双方都没看过的地方。
export function remaining(data,items,veto) {
  return subset(data,items.map(key).filter(k=>!veto.includes(k)));
}

export function mountItinerary(main,data,forecast,restored,mountTrip=()=>{}) {
  const form=main.querySelector("#trip"), fields=form.elements;
  const panel=main.querySelector("#choices");
  let redraws=[], shown=0;
  // 三套一次只摊开一套。记在这一页的历史里，看完店返回还是原来那套。
  function choose(i) {
    const cards=panel.querySelectorAll("article.trip");
    if (!cards.length) return;
    shown=cards[i]?i:0;
    for (const [n,card] of cards.entries()) card.hidden=n!==shown;
    for (const [n,b] of panel.querySelectorAll("[data-jump]").entries()) b.setAttribute("aria-pressed",String(n===shown));
    if (redraws[shown]) redraws[shown]();
    else redraws[shown]=mountTrip(cards[shown]);
  }
  panel.addEventListener("click",e=>{
    if (e.target.closest("#more-areas")) return another();
    const jump=e.target.closest("button[data-jump]");
    if (!jump) return;
    choose(Number(jump.dataset.jump));
    history.replaceState({...history.state,choice:shown},"");
  });
  let revision=0, auto=!restored, skip=restored ? history.state?.trip?.options.skip??[] : [];
  const read=()=>readOptions(new FormData(form));
  const show=(html,focus=true)=>{
    panel.innerHTML=html;
    redraws=[];
    choose(focus?0:history.state?.choice??0);
    if (focus) {
      panel.focus({preventScroll:true});
      panel.scrollIntoView({block:"start"});
    }
  };
  async function render(model,opts,focus=true) {
    const run=++revision;
    try {
      const html=await results(model,opts);
      if (revision!==run || !form.isConnected) return;
      show(html,focus);
      if (focus) {
        const keys=model===data ? undefined : [...model.shops,...model.events].map(key);
        history.replaceState({trip:{options:opts,keys}},"");
      }
    } catch {
      if (revision===run) show("<p>行程没能打开，请检查连接后重新排。</p>");
    }
  }
  // 跳过看过的街区再排。都看过一遍了，就从头来。
  function another() {
    auto=false;
    const opts=read();
    skip=[...skip,...plan(data,{...opts,skip}).plans.map(p=>p.area)];
    if (!plan(data,{...opts,skip}).plans.length) skip=[];
    render(data,{...opts,skip});
  }
  function vote(items,opts,first) {
    const rows=items.filter(i=>!first?.includes(key(i)));
    if (!rows.length) return show("<p>全划掉了。换一组条件再排一次吧。</p>");
    show(`<h2>${first?"第二位来选":"第一位先选"}</h2>
      <p>勾选不想去的地方。都想去就直接继续。</p>
      <div class="ballot">${rows.map(i=>`<label><input type="checkbox" value="${esc(key(i))}">
        <span>${esc(title(i))}<small>${esc([i.area,i.kind,i.line||i.why].filter(Boolean).join(" · "))}</small></span></label>`).join("")}</div>
      <button>${first?"按剩下的排":"交给第二位"}</button>`);
    panel.querySelector("button").onclick=()=>{
      const selected=Array.from(panel.querySelectorAll("input:checked"),i=>i.value);
      if (!first) return vote(items,opts,selected);
      const veto=first.concat(selected);
      if (veto.includes(opts.anchor)) {
        opts.anchor="";
        fields.anchor.value="";
      }
      if (veto.length===items.length) return show("<p>全划掉了。换一组条件再排一次吧。</p>");
      render(remaining(data,items,veto),opts);
    };
  }
  function changed() {
    auto=false;
    skip=[];
    revision++;
    submit.textContent=fields.people.value==="2" ? "开始轮流选" : "重新排";
    show("<p>条件已改，选好后再排。</p>",false);
  }
  const submit=form.querySelector('[type="submit"]');
  form.oninput=changed;
  form.addEventListener("input",e=>{
    // 点名和选街区二选一，后选的算数。
    if (e.target===fields.where && fields.where.value) fields.anchor.value="";
    if (e.target===fields.anchor && fields.anchor.value) fields.where.value="";
    if (e.target===fields.date && fields.date.value===nyDate()) {
      const change=revision;
      forecast.then(weather=>{
        if (weather && fields.date.value===nyDate() && revision===change) fields.weather.value=weather;
      });
    }
  });
  form.onsubmit=e=>{
    e.preventDefault();
    auto=false;
    skip=[];
    revision++;
    const opts=read(), items=opts.people===2 ? candidates(data,opts,[]) : [];
    if (items.length) vote(items,opts);
    else render(data,opts);
  };
  for (const button of form.querySelectorAll("[data-preset]")) {
    button.onclick=()=>{
      const [,topics,weather,lazy]=presets[button.dataset.preset];
      for (const box of fields.interests) box.checked=topics.includes(box.value);
      fields.weather.value=weather;
      fields.lazy.checked=lazy;
      fields.fullDay.checked=false;
      changed();
    };
  }
  forecast.then(weather=>{
    if (!weather || !form.isConnected) return;
    const info=form.querySelector("#weather-now");
    const condition={clear:"晴或多云",rain:"下雨",cold:"很冷"}[weather];
    info.insertAdjacentHTML("beforeend",`纽约现在${condition} · ${external("https://open-meteo.com/","Open-Meteo")}`);
    if (auto && fields.date.value===nyDate()) {
      fields.weather.value=weather;
      render(data,read(),false);
    }
  });
  choose(history.state?.choice??0);
  return ()=>redraws[shown]?.();
}

// 只保存这一套的公开地点和时间。同行人数决定打车建议。
function shareKey(p,{date,people=1,fullDay=false}) {
  const stops=p.stops.map(({item,start,end})=>[key(item),start,end]);
  return encodeURIComponent(JSON.stringify([1,date,p.depart,people,fullDay,stops]));
}

export async function sharedPage(data,raw,today=nyDate()) {
  const again='<a class="out" href="#/go">重新排一条动线</a>';
  const invalid='<h1>分享链接无效</h1>'+again;
  if (!raw || raw.length>4096) return invalid;
  let parsed;
  try { parsed=JSON.parse(raw); } catch { return invalid; }
  if (!Array.isArray(parsed) || parsed.length!==6) return invalid;
  const [version,date,depart,people,fullDay,fixed]=parsed;
  if (version!==1 || typeof date!=="string" || !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date ||
      !Number.isInteger(depart) || depart<0 || depart>=1440 || ![1,2].includes(people) ||
      typeof fullDay!=="boolean" || !Array.isArray(fixed) || !fixed.length || fixed.length>8 ||
      fixed.some(row=>!Array.isArray(row) || row.length!==3 || typeof row[0]!=="string" ||
        !Number.isInteger(row[1]) || !Number.isInteger(row[2]))) return invalid;
  if (date<today) return '<h1>动线日期已过</h1><p>'+dateText(date)+'</p>'+again;
  for (const row of fixed) {
    if (!row[0].startsWith("event:") && data.resolve) row[0]=data.resolve(row[0]);
  }
  const {plans:[p],holiday}=plan(data,{date,depart,people,fullDay,fixed});
  if (!p) return '<h1>这条动线无法照原样走</h1><p>地点、活动或时间可能有变，请重新安排。</p>'+again;
  return `<section id="choices"><h1>分享的动线</h1>
    <p>${dateText(date)} · ${p.stops.length} 站 · 纽约时间</p>
    ${holiday?`<p>这天是${holiday}，有的店会改时间。</p>`:""}
    <button id="copy-trip">复制动线链接</button><p role="status"></p>
    <article class="trip">${await itinerary(data,p)}</article>${again}</section>`;
}

export function mountShare(main) {
  const button=main.querySelector("#copy-trip");
  if (!button) return;
  const status=button.nextElementSibling;
  const url=new URL("./",location.href);
  url.hash=location.hash;
  button.onclick=async()=>{
    try {
      await navigator.clipboard.writeText(url.href);
      status.textContent="动线链接已复制";
    } catch {
      const field=document.createElement("input");
      field.readOnly=true;
      field.value=url.href;
      field.setAttribute("aria-label","动线链接");
      status.replaceChildren("请手动复制链接",field);
      field.select();
    }
  };
}

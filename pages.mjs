import {immediate} from "./plan.mjs";
import {nyNow, nyDate, sourceLabel} from "./data.mjs";

const esc = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const para = text => text ? `<p>${esc(text)}</p>` : "";
const meta = (...items) => items.some(Boolean) ?
  `<p class="meta">${items.filter(Boolean).map(esc).join(" · ")}</p>` : "";
const section = (title, body, more) => body ? `<section><h2>${esc(title)}${
  more ? `<a class="more" href="${more}" aria-label="全部${esc(title)}">全部</a>` : ""}</h2>${body}</section>` : "";
const grid = items => items.length ? `<div class="grid">${items.join("")}</div>` : "";
const link = (type, key, text) => `<a href="#/${type}/${encodeURIComponent(key)}">${esc(text)}</a>`;
function external(url, text) {
  if (!/^https?:\/\//i.test(url)) return "";
  return `<a class="out" rel="noreferrer" href="${esc(url)}">${esc(text)}</a>`;
}

export {nyDate};
export function dateText(date) {
  if (!date) return "";
  const [y,m,d] = date.split("-").map(Number);
  return `${y} 年 ${m} 月 ${d} 日`;
}
export function recent(last, today) {
  if (!/^\d{4}-\d{2}$/.test(last)) return "";
  const [year,month] = last.split("-").map(Number);
  const [y,m] = today.split("-").map(Number);
  const age = (y-year)*12 + m-month;
  return age >= 0 && age < 12 ? `（${year} 年 ${month} 月还有人提到）` : "";
}

const weekday = day => "周" + "一二三四五六日"[day];
const pad = n => String(n).padStart(2,"0");
const time = n => (n >= 1440 ? "次日 " : "") + pad(Math.floor(n/60)%24) + ":" + pad(n%60);
const intervals = row => row.length ? row.map(([a,b]) => time(a)+"–"+time(b)).join("、") : "不开";

export function schedule({hours, hours_text, website}, {day,min}) {
  let text = "";
  if (hours) {
    const carry = hours[(day+6)%7]?.find(([,end]) => end > min+1440);
    if (carry) text += para("昨晚营业到今天 " + time(carry[1]-1440));
    if (hours[day]?.length) text += para("今天 " + intervals(hours[day]));
    else if (hours[day] && !carry) text += para("今天不开");
    const rows = hours.map(row => row && intervals(row));
    const week = [];
    for (let i=0; i<7; i++) {
      if (!rows[i]) continue;
      const start = i;
      while (i<6 && rows[i+1] === rows[start]) i++;
      week.push(weekday(start) + (i>start ? "到"+weekday(i) : "") + " " + rows[i]);
    }
    if (week.length) text += para((hours[day] ? "" : "写明的是") + week.join("，"));
  }
  text += [hours_text].flat().map(para).join("");
  return text || external(website,"营业时间看店家网站");
}

function source(shop) {
  return `<details><summary>${esc(sourceLabel(shop))}</summary>
    <p>初版根据标签列出的材料整理，包括本地讨论、榜单或店家网站。</p>
    <p>已读完 Google 评论表示逐条读过评论，重新写了卡片。超过 1,000 条的大店，读的是最新、最相关和分最低的 100 条。</p></details>`;
}
// 卡片上只留一行小标签，怎么读的写在地点页。
export function sourceTag(shop) {
  return `<small class="source">${esc(sourceLabel(shop))}</small>`;
}
const bookingTip = {advised:"最好先订",required:"需要预约"};
function tags(shop) {
  const second = bookingTip[shop.booking] || shop.tags?.find(t=>t!==shop.kind);
  const chips = [shop.kind,second].filter(Boolean).map(t=>`<span>${esc(t)}</span>`).join("");
  return `<p class="tags">${chips}</p>${sourceTag(shop)}`;
}
function tile(shop, note) {
  return `<article class="tile">${meta(note, shop.area || shop.town)}
    <h3>${link("shop",shop.slug,shop.name)}</h3>${para(shop.line)}${tags(shop)}</article>`;
}
function list(items, today) {
  if (!items?.length) return "";
  return "<ul>" + items.map(({what,last}) =>
    `<li>${esc(what)}<small>${today ? recent(last,today) : ""}</small></li>`).join("") + "</ul>";
}
function travel(shop, area) {
  let body = "";
  const subway = Object.values(area?.subway ?? {});
  const taxi = Object.values(area?.taxi ?? {});
  const range = times => Math.min(...times) === Math.max(...times) ? Math.min(...times)
    : Math.min(...times)+"–"+Math.max(...times);
  if (subway.length || taxi.length) {
    body += para("从 103 St 地铁站出发，到 " + area.name) +
      meta(subway.length && "周六白天地铁约 "+Math.min(...subway)+" 分钟",
           taxi.length && "打车约 "+range(taxi)+" 分钟", area.fare && "约 $"+area.fare);
  }
  if (Number.isFinite(shop.lat) && Number.isFinite(shop.lon)) {
    const coords = shop.lat+","+shop.lon;
    body += external("https://maps.apple.com/?q="+encodeURIComponent(shop.name)+"&sll="+coords,"在地图上看") +
      external("https://maps.apple.com/?daddr="+coords+"&dirflg=r","坐车过去");
  }
  return body;
}

// 能排进动线的：市内的、知道在哪的店。
export const routable = s => !s.town && s.layer!=="town" && Number.isFinite(s.lat) && Number.isFinite(s.lon);

export async function shopPage(data, slug, actions="") {
  const shop = await data.detail(slug);
  if (!shop) return missing;
  const area = shop.area && (await data.group("areas")).find(a => a.name === shop.area);
  const nearby = (shop.near ?? []).flatMap(([id,minutes]) => {
    const other = data.shop(id);
    return other ? [tile(other,"步行 "+minutes+" 分钟")] : [];
  });
  const booking = {no:"推门就进", advised:"最好先订", required:"需要预约"}[shop.booking];
  const coffee = {yes:"适合坐下喝",no:"不适合久坐"}[shop.coffee_sit];
  const beans = {yes:"可以专程买豆",no:"不用专程买豆"}[shop.coffee_beans];
  const route = routable(shop) ?
    `<a class="secondary" href="#/go/${encodeURIComponent(shop.slug)}">围绕这里排动线</a>` : "";
  const facts = [
    ["地址",para(shop.address)],
    ["营业时间",schedule(shop,nyNow())],
    ["预约",para(booking)+para(shop.booking_note)+external(shop.booking_url,"去预约")],
    ["不预约直接去",para(shop.walk_in)],
    ["逛多久",para([shop.stay && shop.stay+" 分钟",coffee,beans].filter(Boolean).join(" · "))+para(shop.stay_why)],
    ["怎么去",travel(shop,area)+(shop.town ? link("t",shop.town,"逛逛 "+shop.town) : "")+route],
    ["店家网站",(shop.hours || shop.hours_text) && external(shop.website,site(shop.website))],
  ].filter(([,body])=>body);
  const must = section(shop.layer==="food" ? "必点" : "别错过",list(shop.must));
  const cons = section("真实槽点",list(shop.cons,nyDate()));
  return `<div class="reading place"><header>${meta(shop.kind,shop.area || shop.town)}
    <h1>${esc(shop.name)}</h1>
    ${shop.line ? '<p class="lead">'+esc(shop.line)+'</p>' : ""}
    ${source(shop)}${actions}</header>
    <div class="story">${section("为什么有意思",para(shop.why))}
    ${must || cons ? `<div class="pair">${must}${cons}</div>` : ""}
    ${section("去之前",para(shop.tips)+(shop.day_only && !shop.town ? para("建议白天前往")+para(shop.day_only_where) : ""))}</div>
    ${facts.length ? `<aside class="facts" aria-label="实用信息"><h2>实用信息</h2><dl>${facts.map(([title,body])=>
      `<div><dt>${title}</dt><dd>${body}</dd></div>`).join("")}</dl></aside>` : ""}
    </div>${section("附近还有什么",grid(nearby))}
    ${meta(shop.checked && (shop.cover==="google" ? "核对于 " : "整理于 ")+dateText(shop.checked))}`;
}
function site(url) {
  try { return new URL(url).hostname.replace(/^www\./,""); } catch { return "店家网站"; }
}

export const missing = '<h1>找不到这一页</h1><a href="#/">回首页看看</a>';

export function ending(events, today) {
  return events.filter(e => !e.always && e.ends_on >= today)
    .sort((a,b) => a.ends_on.localeCompare(b.ends_on)).slice(0,3);
}
function eventTile(e) {
  const short = value => {
    const [,m,d] = value.split("-").map(Number);
    return m+" 月 "+d+" 日";
  };
  const date = e.always ? "每周都有" : e.starts_on===e.ends_on ? short(e.ends_on)+" 当天" :
    e.starts_on && e.starts_on>nyDate() ? short(e.starts_on)+" 至 "+short(e.ends_on) : short(e.ends_on)+" 结束";
  const facts = para(e.address)+para(e.hours_text)+para(e.price);
  return `<article class="tile event">${meta(date,e.kind)}<h3>${esc(e.title)}</h3>
    ${e.why ? `<p class="why">${esc(e.why)}</p>` : ""}${meta(e.venue || e.area)}
    ${facts ? `<details><summary>时间、地址和票价</summary>${facts}</details>` : ""}
    ${external(e.url,e.source || "查看活动")}</article>`;
}
export async function eventsPage(data, kind) {
  const events = await data.group("events");
  const kinds = [...new Set(events.map(e=>e.kind).filter(Boolean))];
  if (!kinds.includes(kind)) kind="";
  const links = kinds.length>1 ? '<div class="filters">'+["",...kinds].map(k=>
    `<a href="#/e${k?"/"+encodeURIComponent(k):""}"${k===kind?' aria-current="page"':""}>${esc(k||"全部")}</a>`
  ).join("")+"</div>" : "";
  const selected = kind ? events.filter(e=>e.kind===kind) : events;
  const limited = selected.filter(e=>!e.always);
  const regular = selected.filter(e=>e.always);
  return "<h1>活动</h1>" + links + (events.length ?
    grid(limited.map(eventTile)) + section("每周市集",grid(regular.map(eventTile))) :
    '<p>最近没有排期中的活动。</p><a href="#/walks">选一条散步路线</a>');
}
function walkTile(w, type) {
  return `<article class="tile walk">${meta(w.area)}
    <h3>${link(type,w.id,w.title)}</h3>${meta(w.minutes && "步行 "+w.minutes+" 分钟",w.shops?.length && w.shops.length+" 家店")}</article>`;
}
export async function homePage(data) {
  const [events,micro,routes] = await Promise.all(["events","micro","routes"].map(data.group));
  const featured = micro[0];
  return `<div class="hero"><div>${meta(new Date().toLocaleDateString("zh-CN",{
      timeZone:"America/New_York",month:"long",day:"numeric",weekday:"long"}))}
    <h1>今天怎么逛</h1>
    <p>书店、手作、展览和一顿好饭，按顺路的次序走。</p>
    <div class="cta"><a class="primary" href="#/now">现在就想出门</a>
    <a class="secondary" href="#/go">排条动线</a></div></div>
    ${featured ? `<a class="map" href="#/micro/${encodeURIComponent(featured.id)}">
      <canvas aria-hidden="true"></canvas><span>${esc(featured.title)}</span></a>` : ""}</div>
    ${section("快结束的活动",grid(ending(events,nyDate()).map(eventTile)),"#/e")}
    ${section("微街区",grid(micro.map(w=>walkTile(w,"micro"))))}
    ${section("散步路线",grid(routes.map(w=>walkTile(w,"routes"))),"#/walks")}`;
}
export async function walksPage(data) {
  return "<h1>散步路线</h1>"+grid((await data.group("routes")).map(w=>walkTile(w,"routes"))) +
    section("微街区",grid((await data.group("micro")).map(w=>walkTile(w,"micro"))));
}
const layers = {shop:"小店",culture:"看展散步",coffee:"咖啡",food:"美食",town:"周边小镇"};
function filters(options, value, base) {
  return '<div class="filters">'+options.map(([key,label]) =>
    `<a href="#/places/${base}${key}"${key===value ? ' aria-current="page"' : ""}>${label}</a>`).join("")+"</div>";
}
export function placesPage(data, layer, cover="all", page=1) {
  const available = Object.entries(layers).filter(([key])=>data.shops.some(s=>s.layer===key));
  if (!available.length) return missing;
  if (!available.some(([key])=>key===layer)) layer = available[0][0];
  const rows = data.shops.filter(s=>s.layer===layer);
  const mixed = new Set(rows.map(s=>s.cover)).size>1;
  if (!mixed || !["google","first"].includes(cover)) cover = "all";
  const matches = rows.filter(s=>cover==="all" || s.cover===cover);
  const size = 12, count = Math.ceil(matches.length/size);
  const current = Math.min(count, Math.max(1, Number.parseInt(page,10)||1));
  const covers = [["all","全部"],["google","已核验"],["first","初版"]];
  const pages = Array.from({length:count},(_,i)=>[i+1,i+1]);
  return `<h1>地点 · ${layers[layer]}</h1>`+meta(matches.length+" 家") + filters(available, layer, "") +
    (mixed ? filters(covers,cover,layer+"/") : "") +
    grid(matches.slice((current-1)*size,current*size).map(s=>tile(s))) +
    (count>1 ? '<div class="pages" role="group" aria-label="翻页">'+filters(pages,current,layer+"/"+cover+"/")+"</div>" : "");
}
export function railLine(line) {
  if (line==="GS") return "42 街接驳车";
  if (line==="FS") return "Franklin Av 接驳车";
  return line+(/^\d+$/.test(line)?" 号线":" 线");
}

// 线路圆标只作装饰，旁边总有文字写着几号线。
export function bullet(line) {
  return `<i class="bullet" data-line="${esc(line)}" aria-hidden="true">${esc(line==="GS"||line==="FS"?"S":line)}</i>`;
}

// 首页的即时入口只列时间表能确认的店，给路程和停留留出时间。
export async function nowPage(data, instant = new Date(), weather) {
  const [areas,shops]=await Promise.all([data.group("areas"),Promise.all(data.shops.map(async item=>{
    if (item.layer==="town" || item.booking!=="required" || !item.hours) return item;
    return data.detail(item.slug).catch(()=>item);
  }))]);
  const {choices,holiday,walksOnly,min}=immediate(shops,areas,instant,weather,data.subway,data.venues);
  const header="<h1>现在就想出门</h1>";
  const walks='<a class="primary" href="#/walks">挑条路线散步</a>';
  if (walksOnly) return header+para("今天是"+holiday+"，店家可能改时间。出去走一段吧。")+walks;
  const buttons=Object.entries({clear:"晴或多云",rain:"下雨",cold:"很冷"}).map(([key,label])=>
    `<a href="#/now/${key}" aria-current="${key===weather}">${label}</a>`).join("");
  const controls=`<div class="weather" role="group" aria-label="选择天气">${buttons}</div>`;
  const warning=holiday ? para("今天是"+holiday+"，有的店会改时间。") : "";
  const cards=choices.map(({item,end,trip})=>{
    const ride=trip?.minutes ? (trip.changes==null?"打车":"地铁")+"约 "+trip.minutes+" 分钟" : "";
    const lines=trip?.legs?.map(l=>railLine(l.line)).join(" → ");
    return `<article class="tile">${meta(item.kind,item.area)}<h3>${link("shop",item.slug,item.name)}</h3>${para(item.line)}
      <div class="ride">${meta(ride,time(end)+" 打烊")}
      ${lines?`<span class="lines">${trip.legs.map(l=>bullet(l.line)).join("")}<small>${esc(lines)}到 ${esc(trip.legs.at(-1).to)} · 步行 ${trip.walk} 分钟</small></span>`:""}</div>
      ${item.booking==="required" ? para(item.walk_in) : ""}${sourceTag(item)}</article>`;
  });
  const note=weather==="rain" || weather==="cold" ? "优先少换车、路上时间短的店。" : "";
  const credit='<p class="meta">可手动选择天气。自动天气来自 <a rel="noreferrer" href="https://open-meteo.com/">Open-Meteo</a></p>';
  return header+controls+warning+(cards.length ?
    meta("纽约时间 "+time(min),"从 103 St 站出发，按周六估算。"+note)+
    `<div class="grid quick">${cards.join("")}</div>` :
    para("算上路程和停留时间，现在没有合适的店。可以挑条散步路线。")+walks)+credit;
}

export {esc,tile,eventTile,walkTile,layers};

export {external,link,meta,para,source,tags,time};

function tripSummary(trip) {
  return meta(trip?.kind,trip?.minutes && "周末单程约 "+trip.minutes+" 分钟");
}
function townRoute(trip, data) {
  if (!trip) return "";
  const facts = [
    ["上车",trip.board],["路线",trip.how],["班次",trip.every],["返程",trip.last_train],
    ["票价",trip.fare],["休息日",trip.closed],
  ].filter(([,value])=>value);
  const transit = facts.length ? '<dl class="transit">'+facts.map(([title,value])=>
    `<dt>${title}</dt><dd>${esc(value)}</dd>`).join("")+"</dl>" : "";
  const stops = (trip.stops ?? []).map((stop,i)=>{
    const shop = stop.shop && data.shop(stop.shop);
    const title = shop ? link("shop",shop.slug,shop.name) : esc(stop.name);
    if (!title) return "";
    const from = i ? "" : "从车站";
    const move = stop.walk===0 ? (i ? "紧挨上一站" : "紧挨车站") :
      stop.walk ? from+"步行 "+stop.walk+" 分钟" : stop.ride ? from+"坐车 "+stop.ride+" 分钟" : "";
    const place = Number.isFinite(stop.lat) && Number.isFinite(stop.lon) ?
      external("https://maps.apple.com/?q="+encodeURIComponent(stop.name)+"&sll="+stop.lat+","+stop.lon,"在地图上看") : "";
    return `<li>${meta(move,stop.stay && "停留 "+stop.stay+" 分钟")}
      <h3>${title}</h3>${para(stop.do)}${shop ? sourceTag(shop) : place}</li>`;
  }).join("");
  const links = (trip.links ?? []).map((url,i)=>{
    try { return external(url,new URL(url).hostname.replace(/^www\./,"")+" "+(i+1)); }
    catch { return ""; }
  }).join("");
  return (trip.intro ? `<p class="intro">${esc(trip.intro)}</p>` : "")+section("怎么去",transit+meta(trip.timetable && "时刻表自 "+dateText(trip.timetable)+" 起生效"))+
    section("按顺序逛",stops && '<ol class="town-route">'+stops+'</ol>')+
    section("出发前核对",links+meta(trip.checked && "核对于 "+dateText(trip.checked)));
}
export async function townPage(data,id) {
  const towns = await data.group("towns");
  const stores = town => (town.shops ?? []).map(data.shop).filter(Boolean);
  if (!id) {
    const tiles = towns.filter(t=>t.trip || stores(t).length).map(t=>{
      const highlights = [...new Set(stores(t).map(s=>s.tags?.[0] || s.kind).filter(Boolean))];
      return `<article class="tile">${tripSummary(t.trip)}<h3>${link("t",t.name,t.name)}</h3>
        ${para(highlights.slice(0,4).join("、"))}</article>`;
    });
    return '<h1>周边小镇</h1><a class="more" href="#/map/town">看小镇地图</a>'+grid(tiles);
  }
  const town = towns.find(t=>t.name===id);
  if (!town) return missing;
  const onRoute = new Set(town.trip?.stops?.filter(s=>s.shop).map(s=>data.shop(s.shop)?.slug));
  const other = stores(town).filter(s=>!onRoute.has(s.slug));
  return `<div class="reading"><a class="back" href="#/t">周边小镇</a>
    ${tripSummary(town.trip)}<h1>${esc(town.name)}</h1>${townRoute(town.trip,data)}</div>
    ${section(onRoute.size ? "顺路再逛" : "镇上的店",grid(other.map(s=>tile(s))))}`;
}

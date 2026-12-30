import {local,summary} from "./journal.mjs";
import {controls,journalPage,settingsPage,mountJournal,synchronize} from "./notebook.mjs";
import {loadData,withWeekly,nyDate,nextMidnight} from "./data.mjs";
import {defaults,loadSubway,loadNightVenues,itineraryPage,mountItinerary,restore,sharedPage,mountShare} from "./itinerary.mjs";
import {weatherNow} from "./plan.mjs";
import {loadBasemap} from "./basemap.mjs";
import {dateText, eventsPage, homePage, townPage, shopPage, routable, walksPage, placesPage, nowPage, missing} from "./pages.mjs";

const main = document.querySelector("main");
const theme = matchMedia("(prefers-color-scheme: dark)");
import {mapPage,mapData,mountMap} from "./map.mjs";
import {mountTrip} from "./tripmap.mjs";
import {walkPage} from "./walks.mjs";
let redrawMap;
let data, drawing, version = 0;
let forecast, observed, subway, venues;

async function preview(canvas) {
  const [area] = await data.group("micro");
  const draw = await basemap();
  if (!canvas.isConnected) return;
  const {width,height} = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = devicePixelRatio;
  canvas.width = width*ratio;
  canvas.height = height*ratio;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio,ratio);
  const metersPerPixel = Math.max(4, (area.radius || 400)*3 / Math.min(width,height));
  const point = draw(ctx,{center:{lat:area.lat-24*metersPerPixel/111200,lon:area.lon},
    width,height,metersPerPixel,dark:theme.matches});
  for (const shop of area.shops.map(data.shop).filter(Boolean)) {
    if (!Number.isFinite(shop.lat) || !Number.isFinite(shop.lon)) continue;
    ctx.beginPath();
    ctx.arc(...point(shop),5.5,0,Math.PI*2);
    ctx.fillStyle = theme.matches ? "#dda58c" : "#94492f";
    ctx.fill();
    ctx.strokeStyle = theme.matches ? "#141413" : "#faf8f5";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}
function basemap() {
  // 没取到就清掉，下次重画时再试。
  return drawing ??= loadBasemap(data.index).catch(error=>{ drawing=undefined; throw error; });
}
function redraw() {
  if (redrawMap) return redrawMap();
  const canvas = main.querySelector(".map canvas");
  if (canvas) preview(canvas).catch(()=>{
    drawing = undefined;
    canvas.hidden = true;
  });
}
let renderedDate, midnightTimer;
async function route() {
  const now=new Date();
  renderedDate=nyDate(now);
  clearTimeout(midnightTimer);
  midnightTimer=setTimeout(refreshDate,nextMidnight(now)-now.getTime()+50);
  const current = ++version;
  let html, init;
  try {
    data ??= withWeekly(await loadData());
    const [,page,key,cover,number] = location.hash.split("/");
    let id;
    try { id = decodeURIComponent(key ?? ""); } catch { id=""; }
    let device, view;
    if (["shop","me","settings","go"].includes(page)) {
      device=await local().catch(()=>null);
      view=summary(device?.rows??[],data);
    }
    const unavailable="<p>浏览器无法打开本机记录。请允许此网站存储数据后重试。</p>";
    switch (page) {
      case "me": case "settings":
        html=device ? (page==="me"?journalPage(view,data):settingsPage(!!device.token)) :
          "<h1>我的记录</h1>"+unavailable;
        if (device) init=()=>mountJournal(main,data,device);
        break;
      case undefined: case "": html = await homePage(data); break;
      case "map": {
        const towns=id==="town";
        const model=await mapData(data,towns);
        const draw=towns ? null : await basemap();
        html=mapPage(model.rows,towns);
        init=()=>mountMap(main,model,towns,draw,theme);
        break;
      }
      case "e": html = await eventsPage(data,id); break;
      case "t": html = await townPage(data,id); break;
      case "shop": {
        const shop=data.shop(id);
        html=await shopPage(data,id,device?controls(view.saved.has(shop?.slug)):unavailable);
        if (device && shop) init=()=>mountJournal(main,data,device,shop);
        break;
      }
      case "micro": case "routes": 
        html = await walkPage(data,page,id);
        init=()=>mountTrip(main.querySelector(".walk-stops"),basemap,theme);
        break;
      case "places": html = placesPage(data,id,cover,number); break;
      case "walks": html = await walksPage(data); break;
      case "share": {
        const [areas,events]=await Promise.all(["areas","events"].map(data.group));
        subway ??= await loadSubway(data.index);
        venues ??= await loadNightVenues(data);
        html=await sharedPage({...data,areas,events,subway,venues},cover===undefined?id:"");
        init=()=>{
          mountShare(main);
          return mountTrip(main.querySelector("#choices article"),basemap,theme);
        };
        break;
      }
      case "go": {
        forecast ??= weatherNow().then(value=>observed=value);
        const [areas,events]=await Promise.all(["areas","events"].map(data.group));
        subway ??= await loadSubway(data.index);
        venues ??= await loadNightVenues(data);
        const {feedback,visited}=view;
        const model={...data,areas,events,subway,venues,preferences:{feedback,visited}};
        const saved=history.state?.trip;
        const restored=restore(model,saved);
        const options=restored ? saved.options : defaults();
        const selected=data.shop(id);
        if (!restored && selected && routable(selected)) options.anchor=selected.slug;
        html=await itineraryPage(model,options,restored);
        init=()=>mountItinerary(main,model,forecast,restored,card=>mountTrip(card,basemap,theme));
        break;
      }
      case "now": {
        const manual=["clear","rain","cold"].includes(id);
        const instant=new Date();
        if (!manual) forecast ??= weatherNow().then(value=>observed=value);
        const weather=manual?id:observed;
        subway ??= await loadSubway(data.index);
        venues ??= await loadNightVenues(data);
        const model={...data,subway,venues};
        html=await nowPage(model,instant,weather);
        if (!weather) init=()=>{
          forecast.then(async value=>{
            if (!value || version!==current) return;
            const next=await nowPage(model,instant,value);
            if (version===current && !main.querySelector("details[open],a:focus,summary:focus")) main.innerHTML=next;
          }).catch(()=>{});
        };
        break;
      }
      default: html = missing;
    }
    document.querySelector("footer span").textContent = data.index.updated ?
      "更新到 "+dateText(data.index.updated) : "";
  } catch {
    drawing=undefined;
    html = '<h1>页面没能打开</h1><p>请检查连接后再试一次。</p><button>重新加载</button>';
  }
  if (version !== current) return;
  main.innerHTML = html;
  main.querySelector(":scope > button")?.addEventListener("click",route);
  document.title = main.querySelector("h1").textContent+" · 纽约漫游";
  for (const a of document.querySelectorAll("nav a")) {
    if (a.hash === (location.hash || "#/") || (["#/t","#/e"].includes(a.hash) && location.hash.startsWith(a.hash+"/"))) a.setAttribute("aria-current","page");
    else a.removeAttribute("aria-current");
  }
  main.focus({preventScroll:true});
  scrollTo(0,0);
  redrawMap=init?.();
  if (!redrawMap) redraw();
}
// 纽约午夜更新仍开着的活动列表。手机从后台回来也检查一次。
function refreshDate() {
  if (!document.hidden && renderedDate!==nyDate() &&
      ["","e","map","go","share","now"].includes(location.hash.split("/")[1] || "")) route();
}
document.addEventListener("visibilitychange",refreshDate);
addEventListener("pageshow",refreshDate);
theme.addEventListener("change",redraw);
addEventListener("resize",redraw);
addEventListener("hashchange",route);
route();
addEventListener("online",synchronize);
document.addEventListener("visibilitychange",()=>{
  if (!document.hidden) synchronize();
});
synchronize();

// 更新只在本人点选后生效。断网重开时沿用已存好的一套。
if ("serviceWorker" in navigator) {
  const worker=navigator.serviceWorker;
  const showStatus=()=>{
    document.querySelector("#offline").textContent=worker.controller?"离线可用":"";
  };
  const check=()=>{
    if (worker.controller) worker.controller.postMessage({type:"check"});
    else worker.register("sw.js").catch(()=>{});
  };
  worker.addEventListener("controllerchange",showStatus);
  showStatus();
  worker.addEventListener("message",({data})=>{
    if (data?.type==="reload") location.reload();
    const current=document.querySelector("#update");
    if (current && data?.type==="retry") current.textContent="更新没能保存，点此重试";
    if (data?.type!=="ready" || current) return;
    const button=document.createElement("button");
    button.id="update";
    button.textContent="有新内容，点此更新";
    button.onclick=()=>worker.controller?.postMessage({type:"apply"});
    main.before(button);
  });
  check();
  addEventListener("online",check);
}

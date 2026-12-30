// 微街区和散步路线的单页：小地图和一站站的列表并排，点哪边另一边都跟着亮。
import {esc,external,link,meta,missing,para,tags,tile} from "./pages.mjs";
import {tripMap} from "./tripmap.mjs";

const located=p=>Number.isFinite(p.lat) && Number.isFinite(p.lon);

// 有一处没有坐标就不画图，免得序号对不上。
function mapped(items,rows) {
  const map=items.length>1 && items.every(located) ? tripMap({stops:items.map(item=>({item})),travel:{}}) : "";
  const list=`<ol class="town-route">${rows.map((row,i)=>`<li data-stop="${i+1}"><div>${row}</div></li>`).join("")}</ol>`;
  return map ? `<div class="route">${map}${list}</div>` : list;
}

export async function walkPage(data,type,id) {
  const w=(await data.group(type)).find(item=>item.id===id);
  if (!w) return missing;
  const points=[w.start,...(w.points??[]),w.end].filter(Boolean);
  const shops=(w.shops??[]).map(data.shop).filter(Boolean);
  const stops=points.length ? mapped(points,points.map(p=>`<h3>${esc(p.name)}</h3>${para(p.say)}`)) :
    shops.length ? mapped(shops,shops.map(s=>`<h3>${link("shop",s.slug,s.name)}</h3>${para(s.line)}${tags(s)}`)) : "";
  return `<header class="reading">${meta(w.area,w.minutes && "步行 "+w.minutes+" 分钟")}
    <h1>${esc(w.title)}</h1>${w.intro ? `<p class="intro">${esc(w.intro)}</p>` : ""}</header>
    <article class="walk-stops">${stops}</article>
    ${points.length && shops.length ? `<section><h2>沿途的店</h2><div class="grid">${shops.map((s,i)=>
      tile(s,"第 "+(i+1)+" 家")).join("")}</div></section>` : ""}
    ${(w.links??[]).map((url,i)=>external(url,"出处 "+(i+1))).join("")}`;
}

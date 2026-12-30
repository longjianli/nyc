// 动线小地图。底图来自 basemap.json（由 land120.geojson 简化），不请求外部瓦片。
import {fit} from "./map.mjs";
import {project} from "./basemap.mjs";
import {esc} from "./pages.mjs";

const at=({lat,lon})=>[+lat.toFixed(5),+lon.toFixed(5)];
const place=([lat,lon])=>({lat,lon});

// 地铁段沿班次里真有的站画。只用能对上线路、方向和换乘的站，对不上就不画那一段。
export function railPath(network,legs=[]) {
  const stations=network?.stations??[], rails=[];
  let from;
  legs.forEach((leg,i)=>{
    const rows=stations.flatMap(s=>s.paths.filter(({legs:way})=>way.length===i+1 &&
      legs.slice(0,i).every((l,j)=>l.line===way[j].line && l.to===way[j].to) &&
      way[i].line===leg.line && way[i].board===leg.board && way[i].direction===leg.direction)
      .map(p=>({point:at(s),minutes:p.minutes,to:p.legs[i].to})));
    const end=rows.find(r=>r.to===leg.to);
    if (!end) { from=undefined; return; }
    const between=rows.filter(r=>r.minutes<end.minutes).sort((a,b)=>a.minutes-b.minutes);
    rails.push({line:leg.line,to:leg.to,
      points:[...(from?[from]:[]),...between.map(r=>r.point),end.point]});
    from=end.point;
  });
  return rails;
}

export function tripPath(p,network) {
  return {stops:p.stops.map(({item})=>({name:item.name??item.title,point:at(item)})),
    rail:railPath(network,p.travel.legs)};
}

// 挨得太近的序号轻轻推开，点得准，也看得清先后。
export function spread(points,gap,width,height) {
  const out=points.map(p=>[...p]), edge=gap/2;
  for (let round=0;round<60;round++) {
    let moved=false;
    for (let i=0;i<out.length;i++) for (let j=0;j<i;j++) {
      let dx=out[i][0]-out[j][0], dy=out[i][1]-out[j][1], d=Math.hypot(dx,dy);
      if (d>=gap-.5) continue;
      if (d<.01) { dx=Math.cos(i*2.4); dy=Math.sin(i*2.4); d=1; }
      const push=(gap-Math.min(d,gap))/2+.25;
      out[i][0]+=dx/d*push; out[i][1]+=dy/d*push;
      out[j][0]-=dx/d*push; out[j][1]-=dy/d*push;
      moved=true;
    }
    for (const p of out) {
      p[0]=Math.min(width-edge,Math.max(edge,p[0]));
      p[1]=Math.min(height-edge,Math.max(edge,p[1]));
    }
    if (!moved) break;
  }
  return out;
}

export function tripMap(p,network) {
  const path=tripPath(p,network);
  return `<figure class="tripmap" data-trip="${esc(JSON.stringify(path))}">
    <div class="stage"><canvas aria-hidden="true"></canvas><svg aria-hidden="true"></svg>
    <div class="pins" role="group" aria-label="地图上的各站"></div></div>
    <figcaption><span class="legend"><i class="walk"></i>步行${path.rail.length?'<i class="ride"></i>地铁':""}</span>
    ${path.rail.length?'<button type="button" class="whole" aria-pressed="false">看全程</button>':""}</figcaption></figure>`;
}

// 站名放在不压住序号、不出边的一侧。四边都放不下就不写，时间轴里还有。
function caption([x,y],text,pins,width,height,used) {
  const w=[...text].length*6.6+4;
  for (const [left,top,anchor] of [[x+10,y+4,"start"],[x-10,y+4,"end"],[x,y-12,"middle"],[x,y+20,"middle"]]) {
    const l=anchor==="start"?left:anchor==="end"?left-w:left-w/2, r=l+w;
    if (l<4 || r>width-4 || top<14 || top>height-6) continue;
    if (pins.some(p=>p[0]>l-15 && p[0]<r+15 && Math.abs(p[1]-top+4)<22)) continue;
    if (used.some(b=>b[0]<r && b[1]>l && Math.abs(b[2]-top)<15)) continue;
    used.push([l,r,top]);
    return `<text x="${left.toFixed(1)}" y="${top.toFixed(1)}" text-anchor="${anchor}">${esc(text)}</text>`;
  }
  return "";
}

// 返回重画函数。底图没取到时，序号和连线照样能用。
export function mountTrip(card,basemap,theme) {
  const box=card?.querySelector(".tripmap");
  if (!box) return;
  const {stops,rail}=JSON.parse(box.dataset.trip);
  const stage=box.querySelector(".stage"), canvas=box.querySelector("canvas");
  const svg=box.querySelector("svg"), pins=box.querySelector(".pins"), whole=box.querySelector(".whole");
  const legend=box.querySelector(".legend"), rows=[...card.querySelectorAll("[data-stop]")];
  let all=false, last="", chosen=-1;
  pins.innerHTML=stops.map((s,i)=>
    `<button type="button" data-pin="${i}" aria-pressed="false" aria-label="第 ${i+1} 站 ${esc(s.name)}"><span>${i+1}</span></button>`).join("");

  function select(i,scroll) {
    chosen=i;
    for (const [n,b] of [...pins.children].entries()) b.setAttribute("aria-pressed",String(n===i));
    for (const [n,row] of rows.entries()) {
      if (n===i) row.setAttribute("aria-current","true");
      else row.removeAttribute("aria-current");
    }
    legend.textContent=(i+1)+" · "+stops[i].name;
    if (scroll) rows[i].scrollIntoView({block:"nearest",
      behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
  }
  pins.onclick=e=>{
    const pin=e.target.closest("[data-pin]");
    if (pin) select(Number(pin.dataset.pin),true);
  };
  for (const [i,row] of rows.entries()) row.addEventListener("click",e=>{
    if (!e.target.closest("a,details")) select(i,false);
  });

  function render() {
    const width=stage.clientWidth, height=stage.clientHeight, key=[width,height,all,theme.matches,devicePixelRatio].join();
    // 手机收起地址栏也会触发 resize，尺寸没变就不重画。
    if (!width || !height || key===last) return;
    last=key;
    const alight=rail.at(-1)?.points.at(-1);
    const focus=[...stops.map(s=>s.point),...(alight?[alight]:[]),...(all?rail.flatMap(r=>r.points):[])].map(place);
    const view=fit(focus,width,height,all?64:84,1.2), m=view.metersPerPixel;
    const [cx,cy]=project(view.center);
    const point=p=>{
      const [x,y]=project(place(p));
      return [width/2+(x-cx)/m,height/2+(y-cy)/m];
    };
    const marks=spread(stops.map(s=>point(s.point)),all?22:34,width,height);
    const line=points=>points.map(p=>p.map(n=>n.toFixed(1)).join()).join(" ");
    const stations=rail.map(r=>({...r,xy:point(r.points.at(-1))}));
    const walk=line([...(alight?[point(alight)]:[]),...marks]), used=[];
    svg.setAttribute("viewBox",`0 0 ${width} ${height}`);
    svg.innerHTML=rail.map(r=>{
      const d=line(r.points.map(point));
      return `<polyline class="case" points="${d}"/><polyline class="ride" data-line="${esc(r.line)}" points="${d}"/>`;
    }).join("")+`<polyline class="case" points="${walk}"/><polyline class="walk" points="${walk}"/>`+
      stations.map(({line:name,to,xy:[x,y]})=>
        `<circle data-line="${esc(name)}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5"/>`+
        caption([x,y],to,marks,width,height,used)).join("");
    box.classList.toggle("far",all);
    for (const [i,b] of [...pins.children].entries()) {
      b.style.left=marks[i][0]+"px";
      b.style.top=marks[i][1]+"px";
    }
    basemap().then(draw=>{
      if (last!==key || !canvas.isConnected) return;
      const ratio=devicePixelRatio, ctx=canvas.getContext("2d");
      canvas.width=width*ratio;
      canvas.height=height*ratio;
      ctx.scale(ratio,ratio);
      draw(ctx,{...view,width,height,dark:theme.matches});
    }).catch(()=>{ if (last===key) last=""; });
  }
  if (whole) whole.onclick=()=>{
    all=!all;
    whole.setAttribute("aria-pressed",String(all));
    whole.textContent=all?"看街区":"看全程";
    render();
  };
  render();
  return render;
}

import {project} from "./basemap.mjs";
import {nyNow,openNow} from "./data.mjs";
import {esc,nyDate,tile,eventTile,walkTile,layers} from "./pages.mjs";

const names = {...layers,event:"限时活动"};
const located = p => Number.isFinite(p?.lat) && Number.isFinite(p.lon);
const region = p => p.town || p.area;
const inMode = (p,towns) => (p.layer==="town") === towns;
const unproject = (x,y) => ({lon:x/84400-74,lat:40.75-y/111200});

export function matches(p,f,today,now) {
  if (p.layer==="event" && (p.ends_on<today || (f.open && p.starts_on>today))) return false;
  return (!f.layer || p.layer===f.layer) && (!f.area || region(p)===f.area)
    && (!f.stay || p.stay===Number(f.stay)) && (!f.booking || p.booking===f.booking)
    && (!f.cover || p.cover===f.cover) && (!f.open || openNow(p.hours,now)===true);
}

export function nearby(center,rows) {
  const [x,y] = project(center);
  return rows.filter(p=>{
    if (!located(p) || p.layer==="event") return false;
    const [u,v] = project(p);
    return Math.hypot(u-x,v-y)*1.3 <= 800;
  }).length;
}

export function fit(points,width,height,pad=88,least=3) {
  const coords = points.filter(located).map(project);
  const xs = coords.map(p=>p[0]), ys = coords.map(p=>p[1]);
  if (!coords.length) return {center:unproject(0,0),metersPerPixel:60};
  const l=Math.min(...xs), r=Math.max(...xs), t=Math.min(...ys), b=Math.max(...ys);
  return {center:unproject((l+r)/2,(t+b)/2),
    metersPerPixel:Math.max(least,(r-l)/Math.max(1,width-pad),(b-t)/Math.max(1,height-pad))};
}

function select(key,title,options) {
  return '<select name="'+key+'" aria-label="'+title+'"><option value="">'+title+'</option>'+
    options.map(([k,v])=>'<option value="'+esc(k)+'">'+esc(v)+'</option>').join("")+'</select>';
}

export function mapPage(rows,towns) {
  const places = rows.filter(p=>inMode(p,towns));
  const areas = [...new Set(places.map(region).filter(Boolean))].sort();
  const available = Object.keys(names).filter(k=>places.some(p=>p.layer===k));
  const modes = [false,true].filter(mode=>rows.some(p=>inMode(p,mode)));
  return `<div class="atlas-head"><h1>地图</h1><div class="filters">
    ${modes.map(m=>`<a href="#/map${m?"/town":""}" ${m===towns?'aria-current="page"':""}>${m?"周边小镇":"城市"}</a>`).join("")}</div></div>
    <form class="controls">
      ${towns?"":`<div class="categories">${["",...available].map(k=>`<label><input type="radio" name="layer" value="${k}" ${k?"":"checked"}><span class="${k}">${names[k]||"全部"}</span></label>`).join("")}</div>`}
      ${select("area",towns?"全部小镇":"全部街区",areas.map(a=>[a,a]))}
      ${select("stay","停留时间",[[15,"15 分钟"],[30,"半小时"],[60,"1 小时"],[90,"1 个半小时"]])}
      ${select("booking","预约",Object.entries({no:"推门就进",advised:"最好先订",required:"必须预约"}))}
      ${new Set(places.map(p=>p.cover).filter(Boolean)).size>1 ? select("cover","全部来源",[["google","已核验"],["first","初版"]]):""}
      <label><input type="checkbox" name="open">现在开着</label><button type="reset">重置</button>
    </form>
    <div class="atlas"><canvas aria-label="${towns?"小镇相对位置示意图":"市内地图"}" tabindex="0"></canvas><div class="marks"></div>
      <div class="zoom"><button aria-label="放大">＋</button><button aria-label="缩小">−</button><button>全览</button></div>
    </div>
    <p class="meta hint">${towns?"<a href='#/t'>按镇看行程</a> · 小镇相对位置示意图 · ":""}拖动平移，点圆点看卡片，数字表示多处。方向键也能移动地图。</p>
    <div id="picked" tabindex="-1" aria-live="polite"></div><div id="results"></div>`;
}

const path = r => [r.start,...(r.points||[]),r.end].filter(located);
const cards = items => '<div class="grid">'+items.join("")+'</div>';
const card = p => p.layer==="event" ? eventTile(p) : tile(p,p.stay && p.stay+" 分钟");

// 保留重合点的每一家。按钮按屏幕距离合并，放大后自动拆开。
export function clusters(places,point,width,height) {
  const pins=[];
  for (const p of places.filter(located)) {
    const [x,y]=point(p);
    if (x<0 || y<0 || x>width || y>height) continue;
    const pin=pins.find(q=>Math.hypot(q.x-x,q.y-y)<40);
    if (pin) pin.rows.push(p);
    else pins.push({x,y,rows:[p]});
  }
  return pins;
}

export function townLabel(rows) {
  return [...new Set(rows.map(p=>p.town).filter(Boolean))].join("、");
}

export async function mapData(data,towns) {
  if (towns) return {rows:data.shops,micro:[],routes:[]};
  const [events,micro,routes]=await Promise.all(["events","micro","routes"].map(data.group));
  return {rows:data.shops.concat(events.filter(e=>e.ends_on>=nyDate()).map(e=>({...e,layer:"event"}))),micro,routes};
}

// 宽屏优先用两侧留白。窄屏就近找空位，给每个标记留出触控空间。
export function captionBox(x,y,w,h,width,height,pins,labels,callout) {
  const candidates=[];
  if (callout && width>=850) {
    const sides=x<width/2 ? [12,width-w-12] : [width-w-12,12];
    for (const shift of [0,-56,56,-112,112,-168,168]) {
      for (const left of sides) candidates.push([left,y-h/2+shift]);
    }
  }
  const centered=Math.max(5,Math.min(width-w-5,x-w/2));
  for (const gap of [24,55,85]) {
    candidates.push([centered,y-gap-h],[centered,y+gap]);
    for (const offset of [0,-40,40,-80,80]) {
      candidates.push([x-w-gap,y-h/2+offset],[x+gap,y-h/2+offset]);
    }
  }
  for (const [left,top] of candidates) {
    const right=left+w,bottom=top+h;
    if (left<4 || right>width-4 || top<4 || bottom>height-5) continue;
    if ((right>width-62 && top<154) || (left<100 && bottom>height-34)) continue;
    if (pins.some(p=>p.x>left-22 && p.x<right+22 && p.y>top-22 && p.y<bottom+22)) continue;
    if (labels.some(r=>r.left<right+4 && r.right>left-4 && r.top<bottom+4 && r.bottom>top-4)) continue;
    return {left,right,top,bottom};
  }
}

function paginate(batch,items) {
  function show(start) {
    batch.innerHTML=cards(items.slice(start,start+9))+
      '<div class="pager">'+(start ? '<button value="-9">上一页</button>' : '')+
      (items.length>9 ? '<span>第 '+(start/9+1)+' / '+Math.ceil(items.length/9)+' 页</span>' : '')+
      (start+9<items.length ? '<button value="9">下一页</button>' : '')+'</div>';
    batch.onclick=e=>{
      if (e.target.tagName!=="BUTTON") return;
      show(start+Number(e.target.value));
      batch.querySelector("h3 a,button")?.focus({preventScroll:true});
      batch.scrollIntoView();
    };
  }
  show(0);
}

export function mountMap(root,{rows,micro,routes},towns,draw,theme) {
  const form=root.querySelector("form"), atlas=root.querySelector(".atlas");
  const canvas=atlas.querySelector("canvas"), marks=atlas.querySelector(".marks");
  const picked=root.querySelector("#picked"), results=root.querySelector("#results");
  let places, patches, walks, view, bounds, drag, frame;
  const size=()=>[canvas.clientWidth,canvas.clientHeight];

  function filter() {
    const f=Object.fromEntries(new FormData(form)), now=nyNow(), today=nyDate();
    places=rows.filter(p=>inMode(p,towns) && matches(p,f,today,now));
    const sameArea=w=>!f.area || f.area===w.area;
    walks=(!f.layer || f.layer==="culture") && !f.open && !f.stay && !f.booking && !f.cover ?
      routes.filter(sameArea) : [];
    patches=micro.filter(sameArea).filter(located).map(w=>({...w,count:nearby(w,places)})).filter(w=>w.count>=3);
    picked.innerHTML="";
    results.innerHTML=(patches.length ? '<div class="districts" role="group" aria-label="微街区"><span class="meta">步行 10 分钟内</span>'+patches.map((w,i)=>
      `<button data-patch="${i}">${esc(w.area)}<b>${w.count} 家</b></button>`).join("")+'</div>' : "")+
      (walks.length ? '<h2>散步路线</h2>'+cards(walks.map(w=>walkTile(w,"routes"))) : "")+
      (places.length ? '<h2>地点与活动 · '+places.length+'</h2>'+'<div id="batch"></div>' :
        '<p>没有符合这些条件的地点，可以重置筛选再看看。</p>');
    if (places.length) paginate(results.querySelector("#batch"),places.map(card));
    bounds=[...places,...patches,...walks.flatMap(path)];
    overview();
  }

  function overview() {
    view=fit(bounds,...size());
    render();
  }
  function pick(body) {
    paginate(picked,body);
    picked.focus({preventScroll:true});
    picked.scrollIntoView({block:"start"});
  }
  results.onclick=e=>{
    const w=patches[e.target.closest("[data-patch]")?.dataset.patch];
    if (!w) return;
    view={center:w,metersPerPixel:1600/Math.min(...size())};
    render();
    pick([walkTile(w,"micro")]);
    atlas.scrollIntoView({block:"start"});
  };
  function render() {
    if (!canvas.isConnected) return;
    const [width,height]=size(), ratio=devicePixelRatio;
    if (!width || !height) return;
    canvas.width=width*ratio;
    canvas.height=height*ratio;
    const ctx=canvas.getContext("2d");
    ctx.scale(ratio,ratio);
    const {center,metersPerPixel:m}=view;
    const [cx,cy]=project(center);
    const point=towns ? p=>{
      const [x,y]=project(p);
      return [width/2+(x-cx)/m,height/2+(y-cy)/m];
    } : draw(ctx,{...view,width,height,dark:theme.matches});
    const accent=getComputedStyle(root).getPropertyValue("--accent").trim();
    for (const w of patches) {
      ctx.beginPath();
      ctx.arc(...point(w),Math.max(14,(w.radius||400)/m),0,2*Math.PI);
      ctx.fillStyle=theme.matches?"#dda58c33":"#94492f26";
      ctx.fill();
    }
    marks.replaceChildren();
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    marks.append(svg);
    for (const w of walks) {
      const line=document.createElementNS(svg.namespaceURI,"polyline");
      line.setAttribute("points",path(w).map(point).join(" "));
      // SVG 的 href 是动画对象。路线入口用列表中的普通链接。
      line.onclick=()=>{location.hash="/routes/"+encodeURIComponent(w.id);};
      svg.append(line);
    }
    const pins=clusters(places,point,width,height);
    const labels=[];
    function label(x,y,text,href) {
      const el=document.createElement(href?"a":"span");
      el.textContent=text;
      if (href) el.href=href;
      el.className="caption";
      marks.append(el);
      const box=captionBox(x,y,el.offsetWidth,el.offsetHeight,width,height,pins,labels,href||towns);
      if (!box) return el.remove();
      labels.push(box);
      el.style.left=box.left+"px";
      el.style.top=box.top+"px";
      if (!href && !towns) return;
      ctx.strokeStyle=accent;
      ctx.beginPath();
      ctx.moveTo(Math.max(box.left,Math.min(x,box.right)),Math.max(box.top,Math.min(y,box.bottom)));
      ctx.lineTo(x,y);
      ctx.stroke();
    }
    for (const w of patches) {
      const [x,y]=point(w);
      if (x>=0 && x<=width && y>=0 && y<=height)
        label(x,y,w.area+" · 步行 10 分钟内有 "+w.count+" 家","#/micro/"+encodeURIComponent(w.id));
    }
    for (const {x,y,rows:group} of pins) {
      const p=group[0], pin=document.createElement("button");
      const many=group.length>1;
      pin.className="pin "+(many?"cluster":p.layer);
      pin.style.left=x+"px";
      pin.style.top=y+"px";
      const townsHere=towns && townLabel(group);
      pin.setAttribute("aria-label",many?(townsHere||"附近")+" · "+group.length+" 处":p.name||p.title);
      pin.innerHTML="<span>"+(many?group.length:"")+"</span>";
      pin.onclick=()=>{
        marks.querySelector("[aria-pressed]")?.removeAttribute("aria-pressed");
        pin.setAttribute("aria-pressed","true");
        pick(group.map(card));
      };
      marks.append(pin);
      if (townsHere) label(x,y,townsHere);
      else if (!many && (m<6 || pins.length<5)) label(x,y,p.name||p.title);
    }
    const unit=10**Math.floor(Math.log10(80*m));
    const distance=[5,2,1].find(k=>k*unit<=80*m)*unit;
    ctx.fillStyle=accent;
    ctx.fillRect(12,height-12,distance/m,2);
    ctx.font="bold 12px system-ui";
    ctx.fillText(distance>=1000?distance/1000+" 公里":distance+" 米",12,height-17);
  }

  function move(dx,dy,dragging=false) {
    const [x,y]=project(view.center), m=view.metersPerPixel;
    view.center=unproject(x+dx*m,y+dy*m);
    if (!dragging) return render();
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(render);
  }
  function zoom(factor) {
    view.metersPerPixel=Math.min(2000,Math.max(0.5,view.metersPerPixel*factor));
    render();
  }
  const [plus,minus,reset]=atlas.querySelectorAll(".zoom button");
  plus.onclick=()=>zoom(0.5);
  minus.onclick=()=>zoom(2);
  reset.onclick=overview;
  canvas.onkeydown=e=>{
    const delta={ArrowLeft:[-80,0],ArrowRight:[80,0],ArrowUp:[0,-80],ArrowDown:[0,80]}[e.key];
    if (delta) {
      e.preventDefault();
      move(...delta);
    }
  };
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId);
    drag=e;
  };
  canvas.onpointermove=e=>{
    if (drag?.pointerId!==e.pointerId) return;
    const dx=drag.clientX-e.clientX, dy=drag.clientY-e.clientY;
    drag=e;
    move(dx,dy,true);
  };
  canvas.onlostpointercapture=()=>{drag=null;};
  form.onchange=filter;
  form.onreset=()=>queueMicrotask(filter);
  filter();
  return render;
}

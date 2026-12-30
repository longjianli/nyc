import {meters,nightAreas,crosses} from "./night.mjs";
import {project} from "./basemap.mjs";
import {openOn,nyNow} from "./data.mjs";

// date 是纽约当地 YYYY-MM-DD。用 UTC 做日历运算，避免设备时区改变星期。
function calendar(date) {
  const d = new Date(date+"T12:00Z");
  const day = (d.getUTCDay()+6)%7;
  const month = d.getUTCMonth()+1, n = d.getUTCDate();
  const week = Math.ceil(n/7);
  const fixed = {"1-1":"元旦","6-19":"六月节","7-4":"独立日","11-11":"退伍军人节","12-25":"圣诞节"};
  let holiday = fixed[month+"-"+n];
  if (day===0) {
    if (month===1 && week===3) holiday="马丁·路德·金纪念日";
    if (month===2 && week===3) holiday="总统日";
    if (month===5 && n>=25) holiday="阵亡将士纪念日";
    if (month===9 && week===1) holiday="劳动节";
    if (month===10 && week===2) holiday="哥伦布日";
  }
  if (month===11 && week===4 && day===3) holiday="感恩节";
  return {day,holiday,walksOnly:["感恩节","圣诞节","元旦"].includes(holiday)};
}

// NOAA 近似太阳赤纬、时差和日落时角。取纽约市中心，按当天午后确定夏令时。
function daylight(date) {
  const d = new Date(date+"T17:00Z"), y=d.getUTCFullYear();
  const jan=Date.UTC(y,0,1);
  const g=2*Math.PI*(d-jan-12*3600000)/(Date.UTC(y+1,0,1)-jan);
  const {cos,sin,tan,acos,PI}=Math, rad=PI/180, lat=40.75*rad;
  const eq=229.18*(.000075+.001868*cos(g)-.032077*sin(g)-.014615*cos(2*g)-.040849*sin(2*g));
  const dec=.006918-.399912*cos(g)+.070257*sin(g)-.006758*cos(2*g)+.000907*sin(2*g)
    -.002697*cos(3*g)+.00148*sin(3*g);
  const angle=acos(cos(90.833*rad)/(cos(lat)*cos(dec))-tan(lat)*tan(dec))/rad;
  const noon=720+4*73.98-eq+nyNow(d).min-17*60;
  return {rise:Math.ceil(noon-4*angle),sun:Math.floor(noon+4*angle)};
}

export function sunset(date) {
  return daylight(date).sun;
}

function outside(ctx,start,end) {
  return start<ctx.rise || end>ctx.sun;
}

export function walkMinutes(a,b) {
  return Math.max(1,Math.ceil(meters(a,b)*1.3/80));
}

// 与底图的米制投影一致。只在同一片陆地上找下车站。
function shore(point,rings) {
  const [x,y]=project(point);
  return rings.findIndex(ring=>{
    let inside=false, [u,v]=ring.at(-1);
    for (const [a,b] of ring) {
      if ((b>y)!==(v>y) && x<(u-a)*(y-b)/(v-b)+a) inside=!inside;
      u=a; v=b;
    }
    return inside;
  });
}

function railOptions(network,area,item,island,depart,ctx) {
  const paths=[];
  let blocked=false;
  if (!network || !area?.borough || !item) return {paths,blocked};
  for (const station of network.stations) {
    if (station.borough!==area.borough) continue;
    const walk=walkMinutes(station,item);
    if (walk>25 || (island!=null && island!==station.island)) continue;
    for (const {minutes,legs} of station.paths) {
      const n=legs.length-1, total=minutes+walk;
      if (ctx && outside(ctx,depart+minutes,depart+total) && crosses(station,item,ctx.points)) {
        blocked=true;
        continue;
      }
      if (!paths[n] || total<paths[n].minutes || (total===paths[n].minutes && walk<paths[n].walk)) {
        paths[n]={minutes:total,legs,walk};
      }
    }
  }
  return {paths,blocked};
}

export function prepareSubway(raw) {
  const stations=raw.stations.map(s=>s.borough==="Manhattan" ? {...s,island:shore(s,raw.shores)} : s);
  return {...raw,stations};
}

export function travel(area,depart,people=1,network,item,ctx) {
  const island=network && item && area?.borough==="Manhattan" ? shore(item,network.shores) : null;
  if (island===-1) return {}; // 另需渡轮，不能套用同区的陆路时间
  const {paths,blocked}=railOptions(network,area,item,island,depart,ctx);
  // 附近的下车站都被排除时，不再用街区平均值把同一段步行排回来。
  const local=ctx && (ctx.areas.has(item?.area) || ctx.points.some(p=>meters(p,item)<2000));
  const restricted=local && outside(ctx,depart,depart+Math.max(0,...Object.values(area?.subway??{})));
  const [direct,one,two]=paths.length || blocked || restricted ? paths.map(p=>p.minutes) :
    [area?.subway?.direct,area?.subway?.one,area?.subway?.two];
  const best=Math.min(direct??Infinity,one??Infinity,two??Infinity);
  const minutes=direct<best+5 ? direct : best;
  const changes=minutes===direct ? 0 : minutes===one ? 1 : 2;
  const period=depart<780 ? "h10" : depart<1020 ? "h13" : "h17";
  const taxi=depart>=600 && depart<1320 ? area?.taxi?.[period] : undefined;
  if (!Number.isFinite(minutes)) return {minutes:taxi, taxi, fare:area?.fare,island};
  const recommendTaxi=taxi!=null && (minutes-taxi>=15 || (people>=2 && changes>0));
  return {minutes,changes,taxi,fare:area?.fare,recommendTaxi,island,...paths[changes]};
}

function windows(item,day) {
  const open=openOn(item.hours,day);
  if (open===false) return [];
  if (open) return item.hours[day];
  if (day===0) return [];
  return item.layer==="food" ? [[720,840],[1080,1200]] : [[720,1020]];
}

// 每试插入一站，都从新的首站重新计算车程、等开门和步行时间。
function schedule(rows,ctx) {
  const trip=rows[0].trip;
  let cursor=ctx.depart+(trip.minutes??0), cost=0;
  const stops=[];
  for (const row of rows) {
    const {item,checkHours}=row;
    const prev=stops.at(-1);
    const walk=prev ? walkMinutes(prev.item,item) : 0;
    if (walk>ctx.radius) return;
    const arrival=cursor+walk;
    const stay=item.stay ?? (item.layer==="event" ? 60 : 30);
    const span=row.spans.find(([a,b])=>{
      const t=Math.max(a,arrival);
      return t+stay<=b && (checkHours || t<b-30);
    });
    if (!span) return;
    const start=Math.max(span[0],arrival), end=start+stay;
    if (start-arrival>45 || end>ctx.until || (item.day_only && outside(ctx,arrival,end))) return;
    if (prev && outside(ctx,cursor,arrival) &&
        (prev.item.day_only || item.day_only || crosses(prev.item,item,ctx.points))) return;
    cost+=walk*(ctx.wet?4:1)+(start-arrival)*2;
    if (prev && prev.phase>row.phase) cost+=40;
    stops.push({item,start,end,walk,checkHours,phase:row.phase});
    cursor=end;
  }
  return {travel:trip,stops,cost};
}

function build(anchor,pool,ctx) {
  let rows=[anchor], route=schedule(rows,ctx);
  const near=pool.filter(r=>r!==anchor && r.trip.island===anchor.trip.island && (!ctx.lazy || r.item.area===anchor.item.area)
    && walkMinutes(anchor.item,r.item)<=ctx.radius);
  // 配店时先用营业时间说得准的，再用说不准的。
  for (const uncertain of [false,true]) {
    for (const row of near) {
      if (rows.length>=ctx.limit) break;
      if (row.checkHours!==uncertain || rows.some(r=>r.venue===row.venue)) continue;
      if (["coffee","food"].includes(row.item.layer) && rows.some(r=>r.item.layer===row.item.layer)) continue;
      let best;
      for (let i=0;i<=rows.length;i++) {
        const trial=[...rows.slice(0,i),row,...rows.slice(i)];
        const next=schedule(trial,ctx);
        if (next && (!best || next.cost<best.route.cost ||
            (next.cost===best.route.cost && i>best.i))) best={rows:trial,route:next,i};
      }
      if (best) {
        rows=best.rows;
        route=best.route;
      }
    }
  }
  if (route) return {anchor:anchor.key,area:anchor.item.area,depart:ctx.depart,travel:route.travel,stops:route.stops};
}

const keyOf=item=>item.slug ?? "event:"+item.id;

function preference(item,feedback) {
  const liked=feedback.some(f=>f.rating==="超预期" &&
    ((item.kind && f.kind===item.kind) || (item.area && f.area===item.area)));
  const disliked=feedback.some(f=>f.rating==="踩雷" && item.kind && f.kind===item.kind);
  return Number(liked)-Number(disliked);
}

// where 是街区名，或 "borough:" 加区名。空着就是哪都行。
export function within(name,where,areas) {
  if (!where) return true;
  return where.startsWith("borough:") ? areas.some(a=>a.name===name && a.borough===where.slice(8)) : name===where;
}

// skip 是刚看过的街区，换一批时不再拿来打头。explore 为 0–100。interests 可填图层、种类或标签，veto 和 anchor 用 slug 或 event:编号。
export function plan({shops,areas=[],events=[],venues=shops,subway,preferences={}},options) {
  const {date,depart,fullDay=false,lazy=false,weather,interests=[],explore=50,people=1,
    maxTravel=Infinity,anchor,where="",skip=[],veto=[],visited=preferences.visited??[],feedback=preferences.feedback??[]}=options;
  const {day,holiday,walksOnly}=calendar(date);
  const plans=[], result={plans,holiday,walksOnly};
  if (walksOnly) return result;
  const wet=weather==="rain" || weather==="cold";
  const ctx={depart,fullDay,lazy,wet,radius:wet?8:15,...daylight(date),...nightAreas(venues,subway),
    until:Math.min(1440,depart+(fullDay?480:240)),limit:lazy?3:fullDay?8:5};
  const districts=new Map(areas.map(a=>[a.name,a]));
  const bySlug=new Map(venues.map(s=>[s.slug,s]));
  const active=events.filter(e=>(!e.starts_on || e.starts_on<=date) && date<=e.ends_on)
    .map(e=>{
      const venue=bySlug.get(e.shop);
      return {...e,layer:"event",town:venue?.town,day_only:e.day_only || venue?.day_only,
        booking:venue?.booking??e.booking};
    });
  let pool=[];
  for (const item of [...shops,...active]) {
    const key=keyOf(item), rank=item.rank??2;
    if (item.layer==="town" || item.town || veto.includes(key) || (item.shop && veto.includes(item.shop)) || (rank===3 && explore===0)) continue;
    if (!within(item.area,where,areas)) continue;
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) continue;
    const spans=windows(item,day);
    const trip=travel(districts.get(item.area),depart,people,subway,item,ctx);
    if (!spans.length || !Number.isFinite(trip.minutes) || trip.minutes>maxTravel) continue;
    const match=interests.some(x=>x===item.layer || x===item.kind || item.tags?.includes(x));
    const phase=item.layer==="food"?2:item.layer==="coffee"?1:spans.at(-1)[1]<=1080?-1:0;
    const novelty=visited.includes(item.area)?0:explore/100;
    const outdoor=item.kind==="市集" || item.kind==="散步";
    const priority=(match?-10:0)+rank-novelty+(wet && outdoor?4:0);
    pool.push({key,venue:item.shop??key,item,trip,spans,priority,phase,preference:preference(item,feedback),
      checkHours:openOn(item.hours,day)===null});
  }
  // 分享页只按原顺序复核，不重新挑店，也不把下架的站换成别家。
  if (options.fixed) {
    const rows=options.fixed.map(([key])=>pool.find(r=>r.key===key));
    if (!rows.length || rows.length>ctx.limit || rows.some(r=>!r) ||
        new Set(rows.map(r=>r.venue)).size!==rows.length ||
        rows.some(r=>r.trip.island!==rows[0].trip.island)) return result;
    const route=schedule(rows,ctx);
    if (route && route.stops.every(({start,end},i)=>
      start===options.fixed[i][1] && end===options.fixed[i][2])) plans.push({...route,depart});
    return result;
  }
  pool.sort((a,b)=>a.priority-b.priority || Number(b.item.cover==="google")-Number(a.item.cover==="google")
    || b.preference-a.preference);
  const usedAreas=new Set();
  while (plans.length<(anchor?1:3)) {
    let choice;
    for (const row of pool) {
      if ((anchor && row.key!==anchor) || skip.includes(row.item.area)) continue;
      if (choice && usedAreas.has(row.item.area) && !usedAreas.has(choice.area)) continue;
      const candidate=build(row,pool,ctx);
      if (!candidate) continue;
      if (!choice || (usedAreas.has(choice.area) && !usedAreas.has(candidate.area)) ||
          (choice.stops.length===1 && candidate.stops.length>1)) choice=candidate;
      if (choice.stops.length>1 && !usedAreas.has(choice.area)) break;
    }
    if (!choice) break;
    plans.push(choice);
    usedAreas.add(choice.area);
    const used=new Set(choice.stops.map(s=>s.item.shop??keyOf(s.item)));
    pool=pool.filter(row=>!used.has(row.venue));
  }
  return result;
}

// 只问纽约市中心的体感温度和降水。断网时由页面保留手动选项。
export async function weatherNow(request=fetch) {
  try {
    const response=await request("https://api.open-meteo.com/v1/forecast?latitude=40.75&longitude=-73.98&current=precipitation,apparent_temperature",
      {signal:AbortSignal.timeout(3000),referrerPolicy:"no-referrer",credentials:"omit"});
    if (!response.ok) return;
    const {current}=await response.json();
    if (!Number.isFinite(current?.precipitation) || !Number.isFinite(current.apparent_temperature)) return;
    return current.precipitation>0 ? "rain" : current.apparent_temperature<=3 ? "cold" : "clear";
  } catch { return; }
}

// 和排整天不同，即时出门要求此刻就开着。跨夜营业从前一天扣掉 1440 分钟。
export function immediate(shops,areas,instant,weather,subway,venues=shops) {
  const date=instant.toLocaleDateString("sv-SE",{timeZone:"America/New_York"});
  const {holiday,walksOnly}=calendar(date);
  const {day,min}=nyNow(instant);
  const choices=[];
  const result={choices,holiday,walksOnly,min};
  if (walksOnly) return result;
  const ctx={...daylight(date),...nightAreas(venues,subway)}, wet=weather==="rain" || weather==="cold";
  const districts=new Map(areas.map(a=>[a.name,a]));
  for (const item of shops) {
    if (item.layer==="town" || item.town || (item.booking==="required" && !item.walk_in)) continue;
    const today=item.hours?.[day]??[], last=item.hours?.[(day+6)%7]??[];
    const end=Math.max(...today.filter(([a,b])=>a<=min && min<b).map(([,b])=>b),
      ...last.map(([,b])=>b-1440));
    const trip=travel(districts.get(item.area),min,1,subway,item,ctx);
    if (item.area && !Number.isFinite(trip?.minutes)) continue;
    const arrival=min+(trip?.minutes??0);
    const leave=arrival+(item.stay??30);
    if (arrival>=end-30 || leave>end || (item.day_only && outside(ctx,min,leave))) continue;
    const penalty=wet ? (trip?.minutes??60)+10*(trip?.changes??0) : 0;
    choices.push({item,end,trip,penalty});
  }
  choices.sort((a,b)=>a.penalty-b.penalty || a.item.rank-b.item.rank ||
    Number(b.item.cover==="google")-Number(a.item.cover==="google"));
  choices.splice(3);
  return result;
}

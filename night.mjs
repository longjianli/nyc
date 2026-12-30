// GTFS 只有站中心，没有各出口的坐标。用店附近的站名匹配，整站避开。
function words(text) {
  return " "+text.toLowerCase().replace(/(\d+)(?:st|nd|rd|th)\b/g,"$1")
    .replace(/(\d+)\s*街/g,"$1 st ").replace(/\bstreet\b/g,"st")
    .replace(/\b(?:avenue|ave)\b/g,"av").replace(/\bsquare\b/g,"sq")
    .replace(/[^a-z0-9]+/g," ").trim()+" ";
}

export function meters(a,b) {
  const k=Math.cos((a.lat+b.lat)*Math.PI/360);
  return 111195*Math.hypot(a.lat-b.lat,(a.lon-b.lon)*k);
}

export function nightAreas(venues,network) {
  const points=new Set(), areas=new Set();
  for (const shop of venues) {
    if (!shop.day_only || shop.town || shop.layer==="town") continue;
    areas.add(shop.area);
    points.add(shop);
    const note=words(shop.day_only_where??"");
    const nearby=(network?.stations??[]).filter(s=>meters(shop,s)<=2000);
    const named=nearby.filter(s=>s.paths[0].legs.at(-1).to.split(/[-()]/).some(part=>{
      const name=words(part);
      return name.trim().length>=3 && note.includes(name);
    }));
    if (named.length) {
      for (const station of named) points.add(station);
    } else {
      // 没写站名或只有路口描述时，保留店址和最近一组站点。
      const nearest=Math.min(...nearby.map(s=>meters(s,shop)));
      for (const s of nearby) if (meters(s,shop)<=nearest+150) points.add(s);
    }
  }
  return {points:[...points],areas};
}

// 不掌握逐街导航。在预计步行距离内，能绕进站中心 150 米范围的走法也算经过。
export function crosses(a,b,points) {
  if (!points.length) return false;
  const budget=meters(a,b)*1.3+300;
  return points.some(p=>meters(a,p)+meters(p,b)<=budget);
}

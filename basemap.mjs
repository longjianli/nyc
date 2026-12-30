// 与 basemap.py 共用的纽约市局部等距圆柱投影。单位米，向东、向南为正。
export function project({lon, lat}) {
  return [(lon + 74) * 84400, (40.75 - lat) * 111200];
}

// 只在需要地图时加载。每张地图复用解析好的路径。
export async function loadBasemap(index, request = fetch) {
  const entry = index.front.find(item => item.file === "basemap.json");
  const response = await request(entry.file + "?v=" + encodeURIComponent(entry.v));
  if (!response.ok) throw new Error("读取底图失败");
  const raw = await response.json();
  const land = new Path2D(raw.land), parks = new Path2D(raw.parks);
  const streets = new Path2D(raw.streets), boundary = new Path2D(raw.boundary);

  // 调用方按设备像素比缩放画布。尺寸、返回的标记位置都用 CSS 像素。
  return function draw(ctx, {center, width, height, metersPerPixel, dark = false}) {
    const [x, y] = project(center);
    const left = x - width * metersPerPixel / 2;
    const top = y - height * metersPerPixel / 2;
    ctx.save();
    ctx.scale(1 / metersPerPixel, 1 / metersPerPixel);
    ctx.translate(-left, -top);

    // 河面大多在街区以外，水色独立于街区遮罩。
    ctx.fillStyle = dark ? "#1b2726" : "#cddad7";
    ctx.fillRect(left, top, width * metersPerPixel, height * metersPerPixel);

    function paint(ground, green, street) {
      ctx.fillStyle = ground;
      ctx.fill(land);
      ctx.fillStyle = green;
      ctx.fill(parks);
      ctx.strokeStyle = street;
      ctx.lineWidth = metersPerPixel * Math.max(0.45, Math.min(3, 1.7 / Math.sqrt(metersPerPixel)));
      ctx.lineCap = "round";
      ctx.stroke(streets);
    }

    // 先铺淡色全图，再按入选街区的并集显出细节。
    if (dark) paint("#181817", "#1e2420", "#252422");
    else paint("#eae6dd", "#dfe3d6", "#f1eee7");
    ctx.clip(boundary);
    if (dark) paint("#242321", "#2d3831", "#3b3935");
    else paint("#f1ece2", "#d5dfcc", "#fffdf9");
    ctx.restore();

    return location => {
      const [u, v] = project(location);
      return [(u - left) / metersPerPixel, (v - top) / metersPerPixel];
    };
  };
}

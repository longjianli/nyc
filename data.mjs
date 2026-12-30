// 一次打开只用同一份目录。列表先取，详情和其他组按需取。
export async function loadData(request = fetch) {
  async function read(url, options) {
    const response = await request(url, options);
    if (!response.ok) throw new Error(`读取 ${url} 失败（${response.status}）`);
    return response.json();
  }

  const index = await read("data/index.json", {cache: "no-cache"});
  const cache = new Map();
  function part({file, v}) {
    if (!cache.has(file)) {
      const pending = read(`data/${file}?v=${encodeURIComponent(v)}`).catch(error => {
        cache.delete(file);
        throw error;
      });
      cache.set(file, pending);
    }
    return cache.get(file);
  }

  async function group(key) {
    const chunks = await Promise.all(index.files[key].map(part));
    return chunks.flat();
  }

  const shops = await group("shops");
  const bySlug = new Map(shops.map(row => [row.slug, row]));
  const cards = new Map(index.files.cards.map(entry => [entry.file, entry]));
  const moved = new Map(Object.entries(index.moved ?? {}));

  // 下架的保留原名，收藏和打卡仍能对上。
  function resolve(slug) {
    const seen = new Set();
    while (moved.has(slug) && !seen.has(slug)) {
      seen.add(slug);
      slug = moved.get(slug);
    }
    return slug;
  }

  function shop(slug) {
    return bySlug.get(resolve(slug));
  }

  async function detail(slug) {
    const row = shop(slug);
    if (!row) return;
    const entry = cards.get(row.card);
    const card = entry && (await part(entry)).find(item => item.slug === row.slug);
    if (!card) throw new Error(`找不到地点详情（${row.slug}）`);
    return {...row, ...card};
  }

  return {index, shops, group, resolve, shop, detail};
}

export function sourceLabel({cover, sources, checked}) {
  if (cover !== "google") return sources?.length ? "初版 · 来自 " + sources.join("、") : "初版";
  const [year, month] = checked?.split("-") ?? [];
  return "已读完 Google 评论" + (month ? ` · 核对于 ${year} 年 ${Number(month)} 月` : "");
}

const nyClock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

export function nyNow(t = new Date()) {
  const p = {};
  for (const x of nyClock.formatToParts(t)) p[x.type] = x.value;
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday);
  return {day, min: p.hour * 60 + Number(p.minute)};
}

// true 开着，false 关着，null 说不准。凌晨还要看前一天有没有开过夜。
export function openNow(hours, {day, min}) {
  const today = hours?.[day], last = hours?.[(day + 6) % 7];
  if (today?.some(([a, b]) => a <= min && min < b) || last?.some(([, b]) => min < b - 1440)) return true;
  return today && (last || min >= 360) ? false : null;
}

// 排动线时，写了别的天而没写这天的店不排。
export function openOn(hours, day) {
  if (hours?.[day]) return hours[day].length > 0;
  return hours?.some(x => x?.length) ? false : null;
}

export function nyDate(time = new Date()) {
  return time.toLocaleDateString("sv-SE", {timeZone:"America/New_York"});
}

// 下一次纽约午夜落在次日 UTC 04:00 或 05:00，不能固定加 24 小时。
export function nextMidnight(now) {
  const today=nyDate(now);
  const four=Date.parse(today+"T04:00Z")+86400000;
  return nyDate(new Date(four))===today ? four+3600000 : four;
}

export function mergeEvents(events, weekly, today) {
  const gone = new Set(Array.isArray(weekly?.gone) ? weekly.gone : []);
  const markets = Array.isArray(weekly?.markets) ? weekly.markets : [];
  const active = new Map();
  for (const e of [...events,...markets]) {
    if (!e?.id || !e.title || typeof e.ends_on!=="string" || e.ends_on<today ||
        gone.has(e.url) || active.has(e.id)) continue;
    active.set(e.id,e);
  }
  return [...active.values()].sort((a,b)=>a.ends_on.localeCompare(b.ends_on));
}

// 周报独立于导出目录。一次打开共用一次请求，每次取活动都按纽约当天筛选。
export function withWeekly(data, request=fetch) {
  let weekly;
  async function readWeekly() {
    try {
      const response=await request("weekly.json",{cache:"no-cache",signal:AbortSignal.timeout(3000)});
      if (response.ok) return await response.json();
    } catch {
      // 断网或空文件都不影响原有活动。
    }
  }
  return {...data, async group(key) {
    if (key!=="events") return data.group(key);
    weekly ??= readWeekly();
    const [events,extra]=await Promise.all([data.group(key),weekly]);
    return mergeEvents(events,extra,nyDate());
  }};
}

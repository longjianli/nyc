"""每周在 GitHub 上跑一次（weekly.yml 叫它）：看活动的出处网页还在不在，补上农夫市集和街头集市。

    python3 -I weekly.py 网站文件夹 写到哪个文件

读网站里的 data/events*.json 和上一回的 weekly.json，写出新的 weekly.json：
  at       哪天核对的
  gone     打不开了的出处网址。网站把写着这些网址的活动收起来
  markets  市集，字段和 data/events.json 里的活动一样，网站并进活动里显示。全年开的多一个 always，它的 ends_on 不是真的结束
  links    每个网址哪天还打得开（ok）、从哪天起打不开（bad），给自己下回看
只用 Python 自带的东西，不用密钥。这份文件由 ./nyc publish 放进公开仓库，要改就改 src/nyc/publish_files/weekly.py。
"""
from __future__ import annotations

import http.client
import json
import re
import socket
import sys
import time
import traceback
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Callable, Iterable
from urllib.parse import quote, urlencode, urlsplit
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
CITY = "https://data.cityofnewyork.us"                               # 纽约市的公开数据
LIST, PERMIT, STREET = "8vwk-6iz2", "tvpp-9vvx", "inkn-q76z"         # 农夫市集名单；往后一个月的活动许可；街道中心线
AGENT = {"User-Agent": "Mozilla/5.0 (compatible; weekly-link-check)"}
TWICE = 6                    # 第一回打不开以后，过这么多天再看还是打不开，才算没了。一周跑一次，正好是连着两回
KEEP = 28                    # 全年开的市集往后写这么多天。万一有一阵子没跑，过期的会自己收起来，不会一直挂着
Week = list[Any]             # 周一到周日，每天 [[开, 关]]，单位是一天里的第几分钟；[] 不开，None 说不准


# ---------------------------------------------------------------- 取网页

def get(url: str, most: int = 30_000_000, limit: float = 30) -> tuple[str, bytes]:
    """返回（跳转以后的网址，内容）。"""
    with urllib.request.urlopen(urllib.request.Request(quote(url, safe="%/:=&?~#+!$,;'@()*[]"), headers=AGENT), timeout=limit) as r:
        return r.url, r.read(most)


def rows(table: str, **q: Any) -> list[dict[str, Any]]:
    """查一张公开数据表，网不好就多试两回。"""
    for n in (1, 2, 3):
        try:
            return json.loads(get(f"{CITY}/resource/{table}.json?{urlencode({f'${k}': v for k, v in q.items()})}")[1])
        except (OSError, ValueError, http.client.HTTPException):
            if n == 3:
                raise
            time.sleep(5 * n)
    return []


# ---------------------------------------------------------------- 出处网页还在不在

def look(url: str) -> str:
    """ok 打得开；gone 没有这一页了；shaky 这回没打开，还说不准；skip 不让机器看，不算数。"""
    try:
        at, _ = get(url, 2000, 20)
    except urllib.error.HTTPError as e:
        return "gone" if e.code in (404, 410) else "shaky" if e.code >= 500 else "skip"
    except urllib.error.URLError as e:
        return "gone" if isinstance(e.reason, socket.gaierror) else "shaky"
    except (OSError, ValueError, http.client.HTTPException):
        return "shaky"
    page = lambda u: urlsplit(u).path.strip("/") or urlsplit(u).query     # noqa: E731
    return "shaky" if page(url) and not page(at) else "ok"                # 活动那一页没了，很多网站会跳回首页


def links(urls: list[str], old: dict[str, dict[str, str]], gone: Iterable[str], today: date) -> tuple[dict[str, dict[str, str]], list[str]]:
    """看一遍全部出处。返回（每个网址的情况，打不开了的）。"""
    with ThreadPoolExecutor(8) as ex:
        got = dict(zip(urls, ex.map(look, urls)))
    if len(got) > 3 and sum(v in ("gone", "shaky") for v in got.values()) > len(got) / 2:
        print("一半以上都打不开，多半是这边的网不好，这回不算")
        got = dict.fromkeys(urls, "skip")
    out, dead = {}, []
    for u, v in got.items():
        s = {"ok": str(today)} if v == "ok" else dict(old.get(u) or {})
        if v == "gone" or v == "shaky" and "ok" in s:                     # 从来没打开过的，可能只是一直不让机器看
            s.setdefault("bad", str(today))
            if (today - date.fromisoformat(s["bad"])).days >= TWICE:
                dead.append(u)
        elif v != "ok" and u in gone:
            dead.append(u)
        if s:
            out[u] = s
    return out, dead


# ---------------------------------------------------------------- 在哪一片

def areas(f: Path) -> Callable[[float, float], str | None]:
    """返回一个函数：这个坐标在边界里的哪个街区，不在就是 None。"""
    shapes = []
    for x in json.loads(f.read_text(encoding="utf-8"))["features"]:
        g = x["geometry"]
        for rings in g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]:
            shapes.append((x["properties"]["name"], rings))

    def inside(ring: list[list[float]], lat: float, lon: float) -> bool:
        odd = False
        for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
            if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
                odd = not odd
        return odd

    return lambda lat, lon: next((name for name, (out, *holes) in shapes if inside(out, lat, lon) and not any(inside(h, lat, lon) for h in holes)), None)


# ---------------------------------------------------------------- 农夫市集：名单上写着地点、星期几、几点

DAY = {"mon": 0, "tu": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6}
SHORT = {"m": 0, "tu": 1, "w": 2, "th": 3, "f": 4, "sa": 5, "su": 6}
_D = "(mon|thu|tu|wed|fri|sat|sun)[a-z]*"
_HOURS = re.compile(r"(\d{1,2})(?::(\d\d))?\s*(?:([ap])\.?\s*m\b\.?)?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d\d))?\s*([ap])\.?\s*m\b\.?\s*(?:\(([^)]*)\))?", re.I)


def days(t: str) -> list[int]:
    """「Tuesday & Saturday」「Wednesday - Sunday」是星期几，周一是 0。「每月第一、三个星期五」这种说不准的返回空的。"""
    t = re.sub(r"\(\s*starting[^)]*\)", "", t.lower())
    if re.search(r"\d|month|every other", t):
        return []
    out = set()
    for a, b in re.findall(rf"{_D}(?:\s*(?:-|–|to|through)\s*{_D})?", t):
        out |= {(DAY[a] + n) % 7 for n in range((DAY[b] - DAY[a]) % 7 + 1)} if b else {DAY[a]}
    return sorted(out)


def week(on: list[int], hours: str) -> Week | None:
    """每天几点到几点。有一天对不上就返回 None：时间写错了，人会白跑一趟。"""
    out: Week = [[] for _ in range(7)]
    for h1, m1, p1, h2, m2, p2, who in _HOURS.findall(hours):
        end = int(h2) % 12 * 60 + int(m2 or 0) + 720 * (p2.lower() == "p")
        start = int(h1) % 12 * 60 + int(m1 or 0) + 720 * ((p1 or p2).lower() == "p")
        if not p1 and start >= end:                                       # 「9 - 2 p.m.」是上午九点开
            start -= 720
        its = [SHORT[who.strip().lower()]] if who.strip().lower() in SHORT else days(who) if who else on
        for d in its:
            out[d] = [[start, end]]
    return out if on and all(out[d] and 0 <= out[d][0][0] < out[d][0][1] for d in on) and not any(out[d] for d in range(7) if d not in on) else None


def said(w: Week) -> str:
    """「周三 8:00–14:00；周日 9:00–14:00」"""
    by: dict[tuple[int, int], list[int]] = {}
    for d, spans in enumerate(w):
        if spans:
            by.setdefault(tuple(spans[0]), []).append(d)
    return "；".join(f"{weekdays(ds)} {a // 60}:{a % 60:02d}–{b // 60}:{b % 60:02d}" for (a, b), ds in by.items())


def weekdays(ds: Iterable[int]) -> str:
    return "周" + "、".join("一二三四五六日"[d] for d in sorted(ds))


_COMMON = re.compile(r"\b(?:down to earth|harvest home|hhfm|riseboro|grownyc|isabahlia|green ?markets?|farmers|farm ?stands?|markets?|streets?|st|park|"
                     r"square|sq|monday|tues(?:day)?|wednesday|thursday|friday|saturday|sunday|at|the|and|of|in)\b")


def words(name: str) -> frozenset[str]:
    """市集名字里真正有区别的几个词：「82nd Street Greenmarket」和「82 Street Greenmarket Saturday」都是 82。"""
    t = re.sub(r"(?<=\d)(?:st|nd|rd|th)\b", "", re.sub(r"[’']", "", name.lower()))
    t = re.sub(r"\bft\b\.?", "fort", re.sub(r"[^a-z0-9]+", " ", t))
    return frozenset(_COMMON.sub(" ", t).split())


def farmers(listed: list[dict[str, Any]], permits: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    """全年开的直接收；只开一季的，往后一个月里有它的许可才收。还不管在不在边界里。"""
    booked: dict[tuple[str, frozenset[str]], set[str]] = {}
    for p in permits:
        if p.get("event_type") == "Farmers Market" or re.search(r"green ?market|farmers|farm ?stand", p["event_name"], re.I):
            booked.setdefault((p.get("event_borough", ""), words(p["event_name"])), set()).add(p["start_date_time"][:10])
    out = []
    for r in listed:
        year = r.get("open_year_round", "").strip().lower()
        on = days(r.get("daysoperation", ""))
        if only := re.search(r"\((.*) only\)", year):                     # 「Yes (Wednesday only)」：别的几天只开一季
            on = [d for d in on if d in days(only[1])]
            hours = "; ".join(m[0] for m in _HOURS.finditer(r.get("hoursoperations", "")) if not m[7] or {SHORT.get(m[7].strip().lower())} <= set(on))
        else:
            hours = r.get("hoursoperations", "")
        w, name, all_year = week(on, hours), " ".join(r["marketname"].split()), year.startswith("yes")
        dates = booked.get((r.get("borough", ""), words(name))) if words(name) else None
        if not w or not (all_year or dates) or not (r.get("latitude") and r.get("longitude")):
            continue
        a, b = (today.replace(month=1, day=1), today + timedelta(KEEP)) if all_year else (min(dates), max(dates))
        out.append({"id": f"market-{slug(name)}", "title": name, "address": f"{' '.join(r.get('streetaddress', '').split())}, {r.get('borough', '')}",
                    "lat": round(float(r["latitude"]), 5), "lon": round(float(r["longitude"]), 5), "starts_on": str(a), "ends_on": str(b),
                    "hours": w, "hours_text": said(w), "url": f"{CITY}/d/{LIST}",
                    "why": "农夫市集，附近的农户自己来卖，" + ("冬天也开" if all_year else "只开这一季"),
                    **({"always": True} if all_year else {})})      # 每周都有，ends_on 只是这条数据用到哪天，网站不当成快结束
    return out


def calm(t: str) -> str:
    """全大写的换成平常的写法：「EAST   82 STREET between 1 AVENUE and YORK AVENUE」→「East 82 Street between 1 Avenue and York Avenue」"""
    return re.sub(r"\d(?:St|Nd|Rd|Th)\b|(?<= )(?:Between|And|Of|The)\b", lambda m: m[0].lower(), " ".join(t.split()).title())


def slug(t: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", t.lower()).strip("-")


# ---------------------------------------------------------------- 街头集市：许可上写的是「哪条街在哪两条街之间」

FAIR = ("Street Festival", "Single Block Festival", "Sidewalk Sale")
_FAIR = re.compile(r"fair|market|flea|bazaar|fest|feast|expo\b|taste of|sale", re.I)      # 这三类里还有游行、嘉年华和街坊聚会
_MARKET = re.compile(r"\bmarkets?\b|\bflea\b|\bbazaar\b", re.I)      # 别的类型里，名字带 fair 的几乎都是学校、健康和招聘的，只认这几个词
_NOT = re.compile(r"health|wellness|resource|\bjobs?\b|career|school|skool|academy|college|\bhiv\b|marketing|activation|production|"
                  r"rain ?date|load.?in|set.?up", re.I)
_PART = {"STREET": "ST", "AVENUE": "AVE", "PLACE": "PL", "ROAD": "RD", "BOULEVARD": "BLVD", "SQUARE": "SQ", "LANE": "LN", "DRIVE": "DR", "COURT": "CT",
         "PARKWAY": "PKWY", "TERRACE": "TER", "SAINT": "ST", "FORT": "FT", "FIRST": "1", "SECOND": "2", "THIRD": "3", "FOURTH": "4", "FIFTH": "5",
         "SIXTH": "6", "SEVENTH": "7", "EIGHTH": "8", "NINTH": "9", "TENTH": "10", "ELEVENTH": "11", "TWELFTH": "12"}
_SIDE = {"NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W"}
BORO = {"Manhattan": 1, "Bronx": 2, "Brooklyn": 3, "Queens": 4, "Staten Island": 5}


def street(name: str, boro: str) -> str:
    """许可上的街名换成街道中心线里的写法：「EAST   82 STREET」→「E 82 ST」，曼哈顿的「6 AVENUE」→「AVE OF THE AMERICAS」。"""
    ws = [_PART.get(w, w) for w in name.upper().replace(".", "").split()]
    ws = [re.sub(r"(?<=\d)(?:ST|ND|RD|TH)$", "", w) for w in ws]
    if len(ws) > 2 or len(ws) == 2 and ws[1] not in _PART.values():        # 「SOUTH ST」「WEST ST」就叫这个名字，不是方向
        ws = [_SIDE.get(w, w) if i in (0, len(ws) - 1) else w for i, w in enumerate(ws)]
    t = " ".join(ws)
    return "AVE OF THE AMERICAS" if t == "6 AVE" and boro == "Manhattan" else t


def ends(boro: str, names: Iterable[str]) -> dict[str, set[tuple[float, float]]]:
    """这几条街上的每个路口（纬度，经度）。中心线里「MAC DOUGAL ST」中间空一格，「MCDONALD AVE」又不空，两种都问。"""
    out: dict[str, set[tuple[float, float]]] = {n: set() for n in names}
    ask = sorted({x for n in out for x in (n, re.sub(r"^(MA?C)(?=[A-Z]{4})", r"\1 ", n))})
    quoted = ",".join("'" + n.replace("'", "''") + "'" for n in ask)
    for r in rows(STREET, select="stname_label,the_geom", where=f"boroughcode='{BORO[boro]}' and stname_label in ({quoted})", limit=5000):
        n = next(n for n in out if n.replace(" ", "") == r["stname_label"].replace(" ", ""))
        for line in (r.get("the_geom") or {}).get("coordinates") or []:
            out[n] |= {(round(y, 6), round(x, 6)) for x, y in (line[0][:2], line[-1][:2])}
    return out


def spot(place: str, boro: str) -> tuple[float, float] | None:
    """「A between B and C」的正中间。公园和广场里的、街名对不上的，返回 None。一份许可写了几段的，用头一段认得出的。"""
    for part in place.split(","):
        m = re.fullmatch(r"\s*([^:]+?)\s+between\s+(.+?)\s+and\s+(.+?)\s*", part, re.I)
        if not m or boro not in BORO:
            continue
        main, *cross = (street(x, boro) for x in m.groups())
        at = ends(boro, [main, *cross])
        corners = [at[main] & at[x] for x in cross if x != "DEAD END"]
        if not corners or not all(corners):
            continue
        far = lambda p, q: (p[0] - q[0]) ** 2 + ((p[1] - q[1]) * 0.76) ** 2          # noqa: E731  只用来比远近，经度在纽约这里要打个折
        a, b = min(((p, q) for p in corners[0] for q in corners[-1]), key=lambda pq: far(*pq))
        return round((a[0] + b[0]) / 2, 5), round((a[1] + b[1]) / 2, 5)
    return None


def fairs(permits: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    """沿街的集市。同一处的几天并成一条，写明是周几。"""
    by: dict[tuple[str, str, str], list[dict[str, Any]]] = {}
    for p in permits:
        kind, name = p.get("event_type", ""), " ".join(p["event_name"].split())
        if (_FAIR if kind in FAIR else _MARKET).search(name) and kind not in ("Farmers Market", "Production Event") and not _NOT.search(name):
            by.setdefault((name, p.get("event_location", ""), p.get("event_borough", "")), []).append(p)
    out = []
    for (name, place, boro), ps in by.items():
        if not (at := spot(place, boro)):
            continue
        on = sorted({p["start_date_time"][:10] for p in ps})
        held = {date.fromisoformat(d).weekday() for d in on}
        every = (date.fromisoformat(on[-1]) - date.fromisoformat(on[0])).days + 1 == len(on)
        first, last = min(p["start_date_time"][11:16] for p in ps).lstrip("0"), max(p["end_date_time"][11:16] for p in ps).lstrip("0")
        full = "full" in ps[0].get("street_closure_type", "").lower()
        out.append({"id": f"fair-{slug(name)}-{on[0]}", "title": name if name != name.upper() else calm(name),
                    "address": f"{calm(place.split(',')[0])}, {boro}", "lat": at[0], "lon": at[1], "starts_on": max(on[0], str(today)), "ends_on": on[-1],
                    "hours": [None if d in held else [] for d in range(7)],      # 许可上的时间连布置和收摊都算在里面，不能当成几点开门
                    "hours_text": ("" if every else f"{weekdays(held)}，") + f"许可上写 {first}–{last}",
                    "url": f"{CITY}/d/{PERMIT}", "why": "整段路封起来摆摊" if full else "沿着人行道摆摊"})
    return out


# ---------------------------------------------------------------- 合在一起

def markets(today: date, inside: Callable[[float, float], str | None], titles: set[str]) -> list[dict[str, Any]]:
    """边界里的市集，快结束的在前。titles 是活动里已经有的，不重复放。"""
    kinds = ",".join(f"'{x}'" for x in ("Farmers Market", *FAIR))
    like = " or ".join(f"lower(event_name) like '%{x}%'" for x in ("market", "flea", "bazaar", "farm", "grownyc"))
    permits = rows(PERMIT, select="event_name,event_type,event_borough,event_location,street_closure_type,start_date_time,end_date_time",
                   where=f"end_date_time >= '{today}T00:00:00' and (event_type in ({kinds}) or {like})", limit=5000)
    listed = rows(LIST, order="year DESC", limit=400)
    newest = max((r["year"] for r in listed), default="")
    out = {}
    for x in farmers([r for r in listed if r["year"] == newest], permits, today) + fairs(permits, today):
        if (area := inside(x["lat"], x["lon"])) and x["title"].casefold() not in titles:
            out.setdefault(x["id"], x | {"kind": "市集", "area": area, "price": "免费", "source": "NYC Open Data", "checked": str(today)})
    return sorted(out.values(), key=lambda x: (x["ends_on"], x["id"]))


def main(args: list[str]) -> int:
    site, to = Path(args[0]), Path(args[1])
    today = datetime.now(NY).date()
    try:
        old = json.loads((site / "weekly.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        old = {}
    events = [e for f in sorted((site / "data").glob("events*.json")) for e in json.loads(f.read_text(encoding="utf-8"))
              if e.get("ends_on", "9999") >= str(today)]
    known, gone = links(sorted({e["url"] for e in events if e.get("url")}), old.get("links") or {}, old.get("gone") or [], today)
    try:
        found = markets(today, areas(Path(__file__).with_name("boundary.geojson")), {e.get("title", "").casefold() for e in events})
    except Exception:                                                     # 市里的数据取不到、换了样子：上回的还没过期就接着用
        traceback.print_exc()
        found = [x for x in old.get("markets") or [] if x["ends_on"] >= str(today)]
    to.write_text(json.dumps({"at": str(today), "gone": gone, "markets": found, "links": known}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"看了 {len(known)} 个出处，{len(gone)} 个打不开了；市集 {len(found)} 个")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

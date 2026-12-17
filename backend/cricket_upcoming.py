"""Cricket tournaments and series still to start - Championships' Pre-match
"Coming up", as tennis and badminton show theirs. Only what the cricket
section shows (cricket.shown: the five teams' senior internationals, ICC
events, Asia Cup, Olympics, Commonwealth Games, IPL, WPL, BBL, WBBL; no
qualifiers or under-19s).

Two sources, each saved to disk (model_cache) so a restart doesn't read them
again:
 - ESPN's fixtures, day by day for the next 45 days (it takes no date
   range) - read once a day, in the background;
 - a web search (Tavily) for what's further out or ESPN hasn't listed yet
   (the IPL, World Cups, tours months away), the results put into dated rows
   by the app's AI (ai_text) - only events whose dates the search results
   state, each with the page it came from. Read once a week.
The endpoint only ever reads what's held: it never waits on either.
"""
from __future__ import annotations

import re
import threading
import time
from collections import defaultdict
from datetime import date, datetime, timedelta

import cricket
import model_cache

DAY = 86400
AHEAD = 45
ESPN_KEY, WEB_KEY = "cricket-upcoming-espn", "cricket-upcoming-web"
LATER_KEY = "cricket-later-matches"           # the matches themselves, 2+ days out - for Pre-match's list
_mem: dict[str, list] = {}
status: dict = {}                                  # per source: what the last read did - for /cricket/ping


def _today() -> date:
    return datetime.now(cricket.IST).date()


# ── ESPN ────────────────────────────────────────────────────────────────────

def _espn() -> list[dict]:
    today = _today()
    started = set()
    by: dict[str, dict] = {}
    later: dict[str, dict] = {}                     # every shown match 2+ days out, series under way included
    for n in range(-10, AHEAD + 1):                 # the last 10 days too: a series already under way isn't "coming up"
        d = today + timedelta(days=n)
        try:
            panel = cricket._get(f"{cricket.SITE}/scorepanel?dates={d.strftime('%Y%m%d')}", 2)
        except Exception as e:
            print(f"[cricket-upcoming] ESPN {d}: {e}", flush=True)
            time.sleep(2)
            continue
        for sc in panel.get("scores") or []:
            lg = (sc.get("leagues") or [{}])[0]
            for e in sc.get("events") or []:
                m = cricket._event(e, lg)
                if not cricket.shown(m):
                    continue
                key = m["league_id"] or m["league"]
                if n >= 2 and m["state"] == "upcoming":
                    later.setdefault(m["id"], m)
                if n <= 1 or m["state"] != "upcoming":       # played already, or today/tomorrow: under way
                    started.add(key)
                    continue
                s = by.setdefault(key, {"id": f"espn-{key}", "name": m["league"], "days": set(), "teams": set(),
                                        "formats": set(), "ids": set()})
                s["days"].add(d.isoformat())
                s["ids"].add(m["id"])                  # a Test is on each of its days' panels: counted once
                s["formats"].add(m["format"])
                s["teams"].update(t["name"] for t in m["teams"] if t.get("name") and t["name"] != "TBC")
        time.sleep(0.3)
    _mem[LATER_KEY] = sorted(later.values(), key=lambda m: m["start"] or "")
    model_cache.save(LATER_KEY, None, {"rows": _mem[LATER_KEY]})
    out = []
    for key, s in by.items():
        if key in started:
            continue
        fm = sorted(f for f in s["formats"] if f)
        teams = sorted(s["teams"])
        out.append({"id": s["id"], "name": s["name"], "start": min(s["days"]), "end": max(s["days"]),
                    "teams": teams if len(teams) <= 4 else [], "formats": fm, "matches": len(s["ids"]),
                    "location": None, "source": "ESPN", "url": None})
    return out


# ── Web search ──────────────────────────────────────────────────────────────

QUERIES = [
    "upcoming ICC cricket tournaments schedule dates {y}",
    "India cricket team upcoming series schedule {y} men women",
    "Australia England New Zealand South Africa cricket upcoming tours schedule {y}",
    "IPL {y} WPL {y} start date schedule",
    "Big Bash League WBBL next season dates",
    "Asia Cup cricket {y} dates",
]

PROMPT = """You turn web search results into a list of upcoming cricket events.
Today is {today}. Keep only events that START after today and before {until}, and only these kinds:
- senior international series or tours (men's or women's) involving India, Australia, England, New Zealand or South Africa
- ICC events (World Cups, Champions Trophy, World Test Championship final), the Asia Cup, cricket at the Olympics or Commonwealth Games
- the IPL, the Women's Premier League (WPL), the Big Bash League (BBL) and the Women's Big Bash League (WBBL)
Never include qualifiers, under-19 or youth events, A-team tours or other domestic leagues.
Use ONLY dates that the results state - never guess. If a result gives only a month, skip that event.
Answer JSON: {{"events": [{{"name": "...", "start": "YYYY-MM-DD", "end": "YYYY-MM-DD", "location": "host country or city, or null",
"format": "Test / ODI / T20I / T20 / mixed, or null", "result": <number of the search result it came from>}}]}}"""


def _ask(system: str, user: str) -> dict:
    """The app's AI (Groq, then OpenRouter); Gemini when those refuse - the
    server's AI answered 402 (Payment Required) on 17 Dec."""
    import ai_text
    from database import get_settings
    err: Exception | None = None
    if ai_text.available():
        try:
            return ai_text.chat_json(system, user, temperature=0.1, timeout=60)
        except Exception as e:
            err = e
    if get_settings().gemini_api_key:
        from attachment_reader import GEMINI_MODELS
        from trip_planner import _gemini_one
        for model in GEMINI_MODELS:
            try:
                return _gemini_one(model, system, user, 4000)
            except Exception as e:
                err = e
    raise err or RuntimeError("no AI key")


def _web() -> list[dict] | None:
    """None when there's no search key or AI (so the old copy is kept)."""
    import ai_text
    from trip_planner import web_search
    from database import get_settings
    if not get_settings().tavily_api_key:
        status[WEB_KEY] = "no Tavily key on this server"
        return None
    if not ai_text.available() and not get_settings().gemini_api_key:
        status[WEB_KEY] = "no AI key on this server"
        return None
    today = _today()
    until = today + timedelta(days=366)
    results, seen = [], set()
    for q in QUERIES:
        for r in web_search(q.format(y=today.year + (1 if today.month >= 10 else 0))):
            if r["url"] not in seen:
                seen.add(r["url"])
                results.append(r)
        time.sleep(1)
    if not results:
        status[WEB_KEY] = "the web search found nothing (or failed)"
        return None
    results = results[:30]
    found, errors = [], []
    for k in range(0, len(results), 8):            # 8 at a time: a free plan's per-minute token limit
        text = "\n\n".join(f"[{i + 1}] {r['title']} ({r['url']})\n{r['text']}"
                           for i, r in enumerate(results[k:k + 8], start=k))
        try:
            found += _ask(PROMPT.format(today=today.isoformat(), until=until.isoformat()), text).get("events") or []
        except Exception as e:
            errors.append(f"{type(e).__name__}: {e}")
        time.sleep(3)
    if errors and not found:
        raise RuntimeError(errors[-1])
    out = []
    for e in found:
        try:
            start = date.fromisoformat(str(e.get("start")))
            end = date.fromisoformat(str(e.get("end") or e.get("start")))
            src = results[int(e.get("result")) - 1]
        except (ValueError, TypeError, IndexError):
            continue
        name = str(e.get("name") or "").strip()
        if not name or not (today < start <= until) or end < start or cricket.HIDDEN.search(name):
            continue
        if not (cricket.EVENTS.search(name) or any(t in name for t in cricket.TEAMS)):
            continue
        out.append({"id": f"web-{re.sub(r'[^a-z0-9]+', '-', name.lower())}-{start}", "name": name,
                    "start": start.isoformat(), "end": end.isoformat(), "teams": [],
                    "formats": [e["format"]] if e.get("format") else [], "matches": None,
                    "location": e.get("location") or None, "source": "web", "url": src["url"]})
    return out


# ── Both, merged ────────────────────────────────────────────────────────────

_STOP = {"tour", "of", "in", "the", "cricket", "series", "men", "mens", "men's", "women", "womens", "women's",
         "icc", "v", "vs", "and", "2026", "2027", "2028", "cup", "trophy", "test", "odi", "t20i", "t20"}


def _words(name: str) -> set[str]:
    return {w for w in re.findall(r"[a-z']+", (name or "").lower()) if w not in _STOP}


def _same(a: dict, b: dict) -> bool:
    """A web row that's an ESPN row already: starting within a week of each
    other, with the same teams or league words."""
    if abs((date.fromisoformat(a["start"]) - date.fromisoformat(b["start"])).days) > 7:
        return False
    wa, wb = _words(a["name"]), _words(b["name"])
    return bool(wa and wb) and len(wa & wb) / min(len(wa), len(wb)) >= 0.5


def _held(key: str) -> list:
    if key not in _mem:
        got = model_cache.load(key)
        _mem[key] = (got or {}).get("state", {}).get("rows") or []
    return _mem[key]


def later_matches() -> list[dict]:
    """The held matches starting after tomorrow (India time) - no reading."""
    after = (_today() + timedelta(days=1)).isoformat()
    out = []
    for m in _held(LATER_KEY):
        try:
            d = datetime.fromisoformat((m["start"] or "").replace("Z", "+00:00")).astimezone(cricket.IST).date()
        except ValueError:
            continue
        if d.isoformat() > after:
            out.append(m)
    return out


def upcoming() -> list[dict]:
    today = _today().isoformat()
    allweb = [r for r in _held(WEB_KEY) if r["start"] > today]
    espn = []
    for r in _held(ESPN_KEY):
        if r["start"] <= today:
            continue
        twin = next((w for w in allweb if _same(w, r)), None)
        if twin:                                    # ESPN sees 45 days ahead: the web knows when it ends, and where
            r = {**r, "end": max(r["end"], twin["end"]), "location": r["location"] or twin["location"]}
        espn.append(r)
    web = [r for r in allweb if not any(_same(r, e) for e in espn)]
    # the same event twice from the web (two pages): keep one
    dedup: list[dict] = []
    for r in sorted(web, key=lambda r: r["start"]):
        if not any(_same(r, d) for d in dedup):
            dedup.append(r)
    out = []
    for r in sorted(espn + dedup, key=lambda r: (r["start"], r["name"])):
        bits = ["/".join(r["formats"])] if r["formats"] else []
        if r["matches"]:
            bits.append(f"{r['matches']} match{'es' if r['matches'] > 1 else ''}")
        bits.append("ESPN fixtures" if r["source"] == "ESPN" else "from a web search")
        out.append({**r, "category": " · ".join(bits)})
    return out[:25]


def _refresh(key: str, fn, every: float) -> None:
    got = model_cache.load(key, max_age=every)
    if got:
        _mem[key] = got["state"].get("rows") or []
        status[key] = f"{len(_mem[key])} from the saved copy"
        return
    status[key] = "reading"
    try:
        rows = fn()
    except Exception as e:
        print(f"[cricket-upcoming] {key}: {type(e).__name__}: {e}", flush=True)
        status[key] = f"failed: {type(e).__name__}: {e}"[:300]
        return
    if rows is None:
        return
    _mem[key] = rows
    status[key] = f"{len(rows)} read now"
    model_cache.save(key, None, {"rows": rows})
    print(f"[cricket-upcoming] {key}: {len(rows)} events", flush=True)


def loop() -> None:
    """ESPN once a day, the web search once a week; checked every 6 hours."""
    time.sleep(150)
    while True:
        _refresh(ESPN_KEY, _espn, DAY if _held(LATER_KEY) else 0)   # read again if the matches weren't kept yet
        _refresh(WEB_KEY, _web, 7 * DAY)
        time.sleep(6 * 3600)

"""Cricket - every match ESPN carries (internationals, the T20 leagues,
domestic first-class and one-day cricket, women's cricket): live scores,
fixtures, scorecards, ball-by-ball commentary, squads and player profiles,
read from ESPN's public site API (the one espncricinfo.com's own pages use).
No key.

Nothing is stored. Answers are held in memory a while: seconds for a match
being played, hours for one that's over. keep_live() keeps the live list
fresh, so the Sports page never waits on ESPN.

ESPN's player-statistics service (new.core.espnuk.org) often answers "queue
full" / 503 under load; _get retries it a few times with a short pause, and a
player's stats, once read, are held for a day.
"""
from __future__ import annotations

import json
import re
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone

SITE = "https://site.api.espn.com/apis/site/v2/sports/cricket"
WEB = "https://site.web.api.espn.com/apis/common/v3/sports/cricket"
CORE = "http://new.core.espnuk.org/v2/sports/cricket"
# A plain agent, as tennis uses: a browser's string from a cloud server is what ESPN's bot
# filter turns away (403 on the server, 16 Dec)
UA = "Mozilla/5.0 (compatible; settle-cricket/1.0)"
IST = timezone(timedelta(hours=5, minutes=30))
STATE = {"pre": "upcoming", "in": "live", "post": "finished"}


def _get(url: str, tries: int = 1):
    """JSON from ESPN; on a 5xx (their 'queue full', 'backend fetch failed')
    tried again after 0.4s, 0.8s, ... up to `tries` times. A 403 from one of
    ESPN's two site-API addresses is tried once on the other."""
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 403:
                for a, b in (("//site.api.espn.com/", "//site.web.api.espn.com/"), ("//site.web.api.espn.com/", "//site.api.espn.com/")):
                    if a in url:
                        other = url.replace(a, b)
                        req = urllib.request.Request(other, headers={"User-Agent": UA, "Accept": "application/json"})
                        with urllib.request.urlopen(req, timeout=20) as r:
                            return json.loads(r.read().decode("utf-8"))
                raise
            if e.code < 500 or i == tries - 1:
                raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            if i == tries - 1:
                raise
        time.sleep(0.4 * (2 ** i))


_held: dict[str, tuple[float, object]] = {}
_lock = threading.Lock()


def _hold(key: str, ttl: float, fn):
    hit = _held.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    value = fn()
    with _lock:
        _held[key] = (time.time(), value)
        if len(_held) > 600:
            _held.pop(next(iter(_held)))
    return value


def _num(v):
    try:
        f = float(v)
        return int(f) if f.is_integer() else f
    except (TypeError, ValueError):
        return None


# ── Live list ───────────────────────────────────────────────────────────────

def _state(espn: str | None, summary: str | None, start: str | None) -> str:
    """ESPN marks a day's matches 'in' from the morning; one that says
    'Starts at ...' and hasn't reached its start time is still upcoming."""
    st = STATE.get(espn, "upcoming")
    if st == "live" and re.match(r"(?i)starts at", summary or ""):
        try:
            if datetime.fromisoformat((start or "").replace("Z", "+00:00")) > datetime.now(timezone.utc):
                return "upcoming"
        except ValueError:
            pass
    return st


def _team(x: dict) -> dict:
    t = x.get("team") or {}
    return {"id": t.get("id"), "name": t.get("displayName") or t.get("name"), "abbr": t.get("abbreviation"),
            "logo": t.get("logo") or ((t.get("logos") or [{}])[0].get("href")),
            "score": x.get("score") or "", "winner": str(x.get("winner")).lower() == "true"}


def _event(e: dict, lg: dict) -> dict:
    c = (e.get("competitions") or [{}])[0]
    st = c.get("status") or e.get("status") or {}
    ty = st.get("type") or {}
    cl = c.get("class") or {}
    teams = sorted(c.get("competitors") or [], key=lambda x: x.get("order") or 0)
    return {"id": e.get("id"), "league_id": str(lg.get("id") or e.get("leagueId") or ""), "league": lg.get("name"),
            "name": e.get("name"), "description": c.get("description") or "", "start": e.get("date"),
            "state": _state(ty.get("state"), st.get("summary"), e.get("date")), "status": st.get("summary") or ty.get("detail") or "",
            "format": cl.get("generalClassCard") or "", "international": (cl.get("internationalClassId") or "0") != "0",
            "teams": [_team(x) for x in teams]}


def _panel(day: str | None) -> list[dict]:
    url = f"{SITE}/scorepanel" + (f"?dates={day}" if day else "")
    d = _hold(f"panel:{day}", 25 if not day else 600, lambda: _get(url, 3))
    out = []
    for sc in d.get("scores") or []:
        lg = (sc.get("leagues") or [{}])[0]
        for e in sc.get("events") or []:
            out.append(_event(e, lg))
    return out


# What the app shows (the history keeps everything): the five teams' senior
# internationals, men's and women's; every ICC event, the Asia Cup, the
# Olympics and the Commonwealth Games; the IPL, WPL, BBL and WBBL.
TEAMS = {"India", "Australia", "England", "New Zealand", "South Africa"}
EVENTS = re.compile(r"ICC|World Cup|Champions Trophy|World Test Championship|Asia Cup|Olympic|Commonwealth Games"
                    r"|Indian Premier League|Women's Premier League|Big Bash League", re.I)


def _senior(name: str) -> str | None:
    """'India Women' -> 'India'; None for A sides, under-19s and the like."""
    base = re.sub(r"\s+Women$", "", (name or "").strip())
    return base if base in TEAMS else None


HIDDEN = re.compile(r"Qualif|Under[- ]?19|U-?19|Youth", re.I)     # qualifiers and age-group events, not shown


def shown(m: dict) -> bool:
    text = f"{m.get('league') or ''} {m.get('description') or ''}"
    if HIDDEN.search(text) or any(HIDDEN.search(t.get("name") or "") for t in m.get("teams") or []):
        return False
    if EVENTS.search(m.get("league") or "") or EVENTS.search(m.get("description") or ""):
        return True
    return bool(m.get("international")) and any(_senior(t.get("name")) for t in m.get("teams") or [])


def live(everything: bool = False) -> dict:
    """Today's matches (live, about to start, just finished) and tomorrow's,
    grouped by competition; internationals first. Only the ones shown()
    unless everything."""
    tomorrow = (datetime.now(IST) + timedelta(days=1)).strftime("%Y%m%d")
    seen, ms = set(), []
    for day in (None, tomorrow):
        try:
            got = _panel(day)
        except Exception as e:
            if day is None:
                raise
            print(f"[cricket] tomorrow's fixtures: {e}", flush=True)
            got = []
        for m in got:
            if not everything and not shown(m):
                continue
            if m["id"] not in seen:
                seen.add(m["id"])
                ms.append(m)
    by: dict[str, dict] = {}
    for m in ms:
        lg = by.setdefault(m["league_id"], {"id": m["league_id"], "name": m["league"], "international": False,
                                            "format": m["format"], "matches": []})
        lg["international"] = lg["international"] or m["international"]
        lg["matches"].append(m)
    out = sorted(by.values(), key=lambda l: (not l["international"], l["name"] or ""))
    return {"leagues": out, "updated": datetime.now(timezone.utc).isoformat()}


def keep_live() -> None:
    """From server start: the live list re-read before it goes stale (and only
    while someone has asked for it in the last half hour)."""
    time.sleep(25)
    while True:
        if time.time() - _asked < 1800:
            try:
                _panel(None)
            except Exception as e:
                print(f"[cricket] keep live: {e}", flush=True)
        time.sleep(15)


_asked = 0.0


def touch() -> None:
    global _asked
    _asked = time.time()


# ── One match ───────────────────────────────────────────────────────────────

def _stats(node: dict) -> dict:
    out = {}
    for cat in ((node or {}).get("statistics") or {}).get("categories") or []:
        for s in cat.get("stats") or []:
            out[s.get("name")] = s.get("displayValue") if s.get("displayValue") is not None else s.get("value")
    return out


def _player(a: dict) -> dict:
    return {"id": a.get("id"), "name": a.get("displayName") or a.get("name"), "short": a.get("battingName") or a.get("shortName"),
            "photo": (a.get("headshot") or {}).get("href"),
            "role": (a.get("position") or {}).get("name"),
            "bat": next((s.get("description") for s in a.get("style") or [] if s.get("type") == "batting"), None),
            "bowl": next((s.get("description") for s in a.get("style") or [] if s.get("type") == "bowling"), None)}


def _innings(summary: dict, wickets: dict) -> list[dict]:
    """Each innings: total, batting card (in order) and bowling figures.
    ESPN's linescore 'period' is the match innings number for both sides -
    the batting side's batters and the fielding side's bowlers."""
    comp = (summary.get("header") or {}).get("competitions", [{}])[0]
    teams = {str(x.get("team", {}).get("id")): x for x in comp.get("competitors") or []}
    rosters = summary.get("rosters") or []
    inns: dict[int, dict] = {}
    for r in rosters:
        tid = str((r.get("team") or {}).get("id"))
        for p in r.get("roster") or []:
            a = p.get("athlete") or {}
            for per in p.get("linescores") or []:
                n = per.get("period")
                for ls in per.get("linescores") or []:
                    s = _stats(ls)
                    if str(s.get("batted")) == "1":
                        i = inns.setdefault(n, {"number": n, "bat": [], "bowl": [], "team": tid})
                        i["team"] = tid
                        how = wickets.get(str(a.get("id")))
                        not_out = str(s.get("notouts")) == "1"
                        i["bat"].append({"id": a.get("id"), "name": a.get("displayName"), "pos": _num(s.get("battingPosition")) or 99,
                                         "runs": _num(s.get("runs")) or 0, "balls": _num(s.get("ballsFaced")) or 0,
                                         "fours": _num(s.get("fours")) or 0, "sixes": _num(s.get("sixes")) or 0,
                                         "sr": s.get("strikeRate"), "out": not not_out,
                                         "how": "not out" if not_out else (how or s.get("dismissalCard") or "out"),
                                         "captain": bool(p.get("captain"))})
                    if _num(s.get("overs")) and str(s.get("overs")) not in ("0", "-"):
                        i = inns.setdefault(n, {"number": n, "bat": [], "bowl": [], "team": None})
                        i["bowl"].append({"id": a.get("id"), "name": a.get("displayName"), "overs": s.get("overs"),
                                          "maidens": _num(s.get("maidens")) or 0, "runs": _num(s.get("conceded")) or 0,
                                          "wickets": _num(s.get("wickets")) or 0, "econ": s.get("economyRate"),
                                          "dots": _num(s.get("dots")) or 0, "wides": _num(s.get("wides")) or 0,
                                          "noballs": _num(s.get("noballs")) or 0})
    out = []
    for n in sorted(inns):
        i = inns[n]
        if not i["bat"]:
            continue
        x = teams.get(i["team"]) or {}
        tot = next((l for l in x.get("linescores") or [] if l.get("period") == n), {})
        i["bat"].sort(key=lambda b: b["pos"])
        runs = tot.get("runs")
        out.append({**i, "team_name": (x.get("team") or {}).get("displayName"), "team_abbr": (x.get("team") or {}).get("abbreviation"),
                    "runs": runs, "wickets": tot.get("wickets"), "overs": tot.get("overs"),
                    "score": tot.get("score") or "", "target": tot.get("target") or None,
                    "extras": (runs - sum(b["runs"] for b in i["bat"])) if isinstance(runs, int) else None,
                    "current": bool(tot.get("isCurrent"))})
    return out


def _ball(it: dict) -> dict:
    ov = it.get("over") or {}
    d = it.get("dismissal") or {}
    return {"id": it.get("id"), "over": ov.get("overs") or ov.get("actual"), "innings": (it.get("innings") or {}).get("number") or it.get("period"),
            "runs": it.get("scoreValue"), "type": (it.get("playType") or {}).get("description"),
            "short": it.get("shortText") or "", "text": re.sub(r"<[^>]+>", "", it.get("text") or "")[:600],
            "wicket": d.get("text") if d.get("dismissal") else None,
            "team": (it.get("team") or {}).get("abbreviation"),
            "score": (it.get("innings") or {}).get("runs"), "wkts": (it.get("innings") or {}).get("wickets")}


# Ball-by-ball pages already complete never change: kept per match, so a
# scorecard's dismissals ("c Shanaka b Madushanka") are built up once - the
# first and latest pages read straight away, the ones between in the background.
_pages: dict[str, dict[int, list]] = {}
_filling: set[str] = set()
_HOW = re.compile(r"\s(?=(c\s|c ?& ?b\s|b\s|lbw\b|run out\b|st\s|hit wicket\b|retired\b|obstructing\b|handled\b|timed out\b))")


def _how(text: str) -> str:
    """'RG Sharma c Rathnayake b Chameera 179 (122b 16x4 11x6) SR: 146.72' -> 'c Rathnayake b Chameera'."""
    m = _HOW.search(text or "")
    how = text[m.end():] if m else (text or "")
    return re.sub(r"\s+\d+\s*\(.*$", "", how).strip()


def _page(league: str, event: str, n: int) -> dict:
    return _get(f"{SITE}/{league}/playbyplay?event={event}&page={n}", 3).get("commentary") or {}


def _fill(league: str, event: str, upto: int) -> None:
    try:
        have = _pages.setdefault(event, {})
        for n in range(2, upto):
            if n not in have:
                have[n] = _page(league, event, n).get("items") or []
                time.sleep(0.2)
    except Exception as e:
        print(f"[cricket] commentary {event}: {e}", flush=True)
    finally:
        _filling.discard(event)


def _commentary(league: str, event: str, live_now: bool) -> tuple[list, dict]:
    """The latest balls (newest first) and every dismissal's text by batter id."""
    first = _hold(f"pbp:{event}:1", 20 if live_now else 3600, lambda: _page(league, event, 1))
    count = first.get("pageCount") or 1
    have = _pages.setdefault(event, {})
    have[1] = first.get("items") or []
    if count > 1:
        key = f"pbp:{event}:last:{count}"
        if key in _held:                           # the latest page: waited on only once it's been read before
            have[count] = _hold(key, 20 if live_now else 3600, lambda: _page(league, event, count)).get("items") or []
        else:
            threading.Thread(target=lambda: _hold(key, 0, lambda: _page(league, event, count)), daemon=True).start()
        for n in [k for k in have if k > count]:
            have.pop(n)
        if any(n not in have for n in range(2, count)) and event not in _filling:
            _filling.add(event)
            threading.Thread(target=_fill, args=(league, event, count), daemon=True).start()
    if len(_pages) > 40:
        _pages.pop(next(iter(_pages)))
    items = [it for n in sorted(have) for it in have[n]]
    wk = {}
    for it in items:
        d = it.get("dismissal") or {}
        if d.get("dismissal"):
            bid = str(((d.get("batsman") or {}).get("athlete") or {}).get("id"))
            wk[bid] = _how(d.get("text") or "")
    balls = [_ball(it) for it in items if it.get("shortText")][-60:][::-1]
    if count > 1 and count not in have:            # the latest page still on its way: no opening overs shown as "latest"
        balls = []
    return balls, wk


def match(league: str, event: str) -> dict:
    def read():
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(2) as pool:          # the scorecard and the first ball-by-ball page at once
            fs = pool.submit(_get, f"{SITE}/{league}/summary?event={event}", 3)
            fp = pool.submit(lambda: _hold(f"pbp:{event}:1", 20, lambda: _page(league, event, 1)))
            s = fs.result()
            try:
                fp.result()
            except Exception:
                pass
        h = s.get("header") or {}
        c = (h.get("competitions") or [{}])[0]
        st = c.get("status") or {}
        state = _state((st.get("type") or {}).get("state"), st.get("summary"), c.get("date"))
        balls, wk = [], {}
        if c.get("playByPlayAvailable", True) and state != "upcoming":
            try:
                balls, wk = _commentary(league, event, state == "live")
            except Exception as e:
                print(f"[cricket] commentary {event}: {e}", flush=True)
        gi = s.get("gameInfo") or {}
        venue = (gi.get("venue") or {}).get("fullName")
        squads = []
        for r in s.get("rosters") or []:
            t = r.get("team") or {}
            squads.append({"team": t.get("displayName"), "abbr": t.get("abbreviation"), "logo": t.get("logo") or ((t.get("logos") or [{}])[0].get("href")),
                           "players": [{**_player(p.get("athlete") or {}), "captain": bool(p.get("captain")), "keeper": bool(p.get("keeper"))}
                                       for p in r.get("roster") or []]})
        cl = c.get("class") or {}
        return {"id": event, "league_id": league, "league": (h.get("league") or {}).get("name") or ((h.get("leagues") or [{}])[0]).get("name"),
                "name": h.get("name") or "", "title": h.get("description") or "", "start": c.get("date"),
                "state": state, "status": st.get("summary") or (st.get("type") or {}).get("detail") or "",
                "format": cl.get("generalClassCard") or "", "venue": venue,
                "teams": [_team(x) for x in sorted(c.get("competitors") or [], key=lambda x: x.get("order") or 0)],
                "notes": [n.get("text") for n in s.get("notes") or [] if n.get("text")][:12],
                "officials": [o.get("displayName") for o in gi.get("officials") or [] if o.get("displayName")],
                "innings": _innings(s, wk), "balls": balls, "squads": squads}
    # live: 20s; finished: an hour; upcoming: 5 minutes
    hit = _held.get(f"match:{event}")
    ttl = 20 if not hit or hit[1].get("state") == "live" or event in _filling \
        else (3600 if hit[1].get("state") == "finished" else 300)
    return _hold(f"match:{event}", ttl, read)


# ── Players ─────────────────────────────────────────────────────────────────

def player(pid: str) -> dict:
    def read():
        from concurrent.futures import ThreadPoolExecutor
        pool = ThreadPoolExecutor(2)
        fstats = pool.submit(_get, f"{CORE}/athletes/{pid}/statistics", 3)    # ESPN's flaky one, alongside the profile
        a = (_get(f"{WEB}/athletes/{pid}", 3).get("athlete") or {})
        out = {"id": a.get("id"), "name": a.get("displayName"), "full": a.get("fullName"),
               "photo": (a.get("headshot") or {}).get("href"), "age": a.get("age"), "born": a.get("displayDOB"),
               "role": (a.get("position") or {}).get("name"),
               "bat": next((s.get("description") for s in a.get("batStyle") or []), None),
               "bowl": next((s.get("description") for s in a.get("bowlStyle") or []), None),
               "country": (a.get("flag") or {}).get("alt") or (a.get("team") or {}).get("displayName"),
               "flag": (a.get("flag") or {}).get("href"), "stats": None}
        try:       # ESPN's stats service is the flaky one - 5 tries, and the player still shows without it
            st = _stats({"statistics": (fstats.result() or {}).get("splits") or {}})
            out["stats"] = {k: st.get(k) for k in ("matches", "runs", "battingAverage", "highScore", "battingStrikeRate",
                                                   "wickets", "bowlingAverage", "bowlingStrikeRate", "bestBowlingFigures", "economyRate")}
        except Exception as e:
            print(f"[cricket] stats {pid}: {e}", flush=True)
        finally:
            pool.shutdown(wait=False)
        return out
    hit = _held.get(f"player:{pid}")
    ttl = 86400 if hit and hit[1].get("stats") else 120      # no stats yet: asked again soon
    return _hold(f"player:{pid}", ttl, read)

"""Football in the sports section: fixtures, live scores and results for the
top five leagues, the Champions League, the World Cup and the Euros, each
with our odds (football_model) and the bookmakers' where football-data.co.uk
has them; how backing the bookmakers' favourite has gone; league tables.
Data: football.py. (No consider / skip for football: on the closing prices
the model's suggestions lost at every threshold - see picks._football.)

For the same people as the other sports (routers.tennis.owner).
"""
from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

import football as fb
import football_model as fm
from database import get_db
from models import User
from routers.tennis import owner

router = APIRouter(prefix="/football", tags=["football"])


def _names(db, m: dict) -> tuple[str, str | None, str | None, bool]:
    """(the model's competition, home, away, neutral ground) for a football-data.org match."""
    comp = m["comp"]
    if m.get("nation"):
        return "INTL", m["home"]["name"], m["away"]["name"], False
    if m.get("isl"):
        return "ISL", m["home"]["name"], m["away"]["name"], False
    if comp in fb.LEAGUES:
        code = fb.LEAGUES[comp][0]
        return code, fb.club_name(db, m["raw_home"], [code]), fb.club_name(db, m["raw_away"], [code]), False
    if comp == "CL":
        name = lambda t: fb.club_name(db, t, list(fb.CO_UK_OF)) or t.get("shortName") or t.get("name")
        return "CL", name(m["raw_home"]), name(m["raw_away"]), (m.get("stage") or "") == "FINAL"
    return "INTL", fb.nation_name(m["raw_home"].get("name")), fb.nation_name(m["raw_away"].get("name")), True


def _nation_window(db) -> list[dict]:
    """National-team matches, yesterday to tomorrow (API-Football), and the
    ISL's week (ESPN); whichever answers."""
    out = []
    for fn in (lambda: fb.national_fixtures(db), fb.isl_window):
        try:
            out += fn()
        except Exception:
            pass
    return out


def _base(db, m: dict, books: dict) -> dict:
    """The part of a match's line that's the same for everyone: names, our
    model's price and the market's. `_key` (competition, home, away) is kept
    for _overlay and taken off there."""
    comp, h, a, neutral = _names(db, m)
    mod = None
    if h and a:
        if m["state"] == "finished":
            try:
                mod = fm.before(comp, date.fromisoformat(m["start"][:10]), h, a)
            except ValueError:
                mod = None
        mod = mod or (fm.predict(comp, h, a, neutral) if m["state"] != "finished" else None)
    out = {k: v for k, v in m.items() if not k.startswith("raw_")}
    out["model"] = mod
    book = books.get((comp, h, a)) if comp in fb.CO_UK_OF else None
    if book and all(book["avg"]):
        out["book"] = {"avg": [book["avg"][0], book["avg"][2], book["avg"][1]],      # home, away, draw
                       "max": [book["max"][0], book["max"][2], book["max"][1]] if all(book["max"]) else None,
                       "source": "football-data.co.uk"}
    out["_key"] = (comp, h, a)
    return out


def _overlay(base: dict, mine: dict, watch: set) -> dict:
    """The caller's own part: teams they follow, prices they typed."""
    out = dict(base)
    comp, h, a = out.pop("_key")
    club_comp = comp if comp in fb.CO_UK_OF else None
    follows = lambda t: bool(t) and (((club_comp, t) in watch) or (comp == "CL" and any((c, t) in watch for c in fb.CO_UK_OF))
                                     or (comp == "INTL" and ("INTL", t) in watch))
    out["mine"] = follows(h) or follows(a)
    prices, src = (out["book"]["avg"], "market average") if out.get("book") else (None, None)
    typed = mine.get(str(m_id)) if (m_id := out.get("id")) is not None else None
    if typed and typed.odds_draw:
        prices, src = [typed.odds1, typed.odds2, typed.odds_draw], typed.book or "bookmaker"
    if typed:
        out["typed"] = {"prices": prices, "book": src}
    return out


def _annotate(db, m: dict, books: dict, mine: dict, watch: set) -> dict:
    return _overlay(_base(db, m, books), mine, watch)


def _shared(fn):
    """fn(db) with a session of its own - for swr's background refreshes."""
    def run():
        from database import get_session_factory
        db = get_session_factory()()
        try:
            return fn(db)
        finally:
            db.close()
    return run


def _live_base(db) -> list[dict]:
    try:
        ms = fb.window(2, 7)
    except Exception as e:
        raise HTTPException(502, f"football-data.org didn't answer: {type(e).__name__}")
    ms = ms + _nation_window(db)
    try:
        books = fb.book_prices()
    except Exception:
        books = {}
    return [_base(db, m, books) for m in ms if m["state"] != "off"]


@router.get("/live", response_model=dict)
def live(db: Session = Depends(get_db), caller: User = Depends(owner)):
    """Two days back to a week ahead across our competitions, by competition."""
    import swr
    from models import BookOdds
    # Fixtures, names and prices: the same for everyone - held, and refreshed
    # in the background every 30 s (swr) instead of inside someone's request
    base = swr.get("football-live", 30, _shared(_live_base))
    mine = {b.match_key: b for b in db.query(BookOdds).filter(BookOdds.sport == "football", BookOdds.voter_id == caller.id)}
    watch = {(c, t) for c, ts in _watch(db, caller.id).items() for t in ts}
    out = [_overlay(m, mine, watch) for m in base]
    order = list(fb.COMPS)
    out.sort(key=lambda m: (m["start"] or "", order.index(m["comp"]) if m["comp"] in order else 99))
    return {"matches": out, "comps": {**fb.COMPS, "NT": "National teams", "ISL": "Indian Super League"}}


@router.get("/favourites", response_model=dict)
def favourites(stake: float = 100, db: Session = Depends(get_db), _: User = Depends(owner)):
    """Rs stake on the bookmakers' favourite in every top-five league match,
    at the market's closing average (football-data.co.uk): the last 30, 60
    and 90 days, overall and by league."""
    from datetime import timedelta
    from sqlalchemy import text
    stake = max(1.0, min(stake, 100000.0))
    names = {v[0]: v[1] for v in fb.LEAGUES.values()}
    rows = db.execute(text(
        "SELECT comp, day, home, away, home_goals, away_goals, avg_h, avg_d, avg_a FROM football_matches "
        "WHERE comp = ANY(:c) AND day >= :d AND avg_h IS NOT NULL AND avg_d IS NOT NULL AND avg_a IS NOT NULL"),
        {"c": list(names), "d": date.today() - timedelta(days=90)}).all()

    def rec(xs):
        n = len(xs)
        won = [x for x in xs if x["won"]]
        pl = sum(stake * (x["odds"] - 1) for x in won) - stake * (n - len(won))
        return {"bets": n, "won": len(won), "draws": sum(x["draw"] for x in xs), "pl": round(pl, 2),
                "roi": round(pl / (stake * n), 4) if n else None,
                "avg_odds": round(sum(x["odds"] for x in xs) / n, 2) if n else None}
    bets = []
    for comp, day, h, a, hg, ag, ah, ad, aa in rows:
        prices = {"H": ah, "D": ad, "A": aa}
        fav = min(prices, key=prices.get)
        res = "H" if hg > ag else "A" if ag > hg else "D"
        bets.append({"comp": comp, "day": day, "odds": prices[fav], "won": fav == res, "draw": res == "D",
                     "label": f"{h} v {a} {hg}-{ag}", "pick": {"H": h, "A": a, "D": "Draw"}[fav]})
    periods = []
    for n in (30, 60, 90):
        since = date.today() - timedelta(days=n)
        xs = [b for b in bets if b["day"] >= since]
        periods.append({"days": n, "since": since.isoformat(), **rec(xs),
                        "leagues": [{"comp": c, "name": names[c], **rec([b for b in xs if b["comp"] == c])} for c in names]})
    recent = sorted((b for b in bets if b["day"] >= date.today() - timedelta(days=30)), key=lambda b: b["day"], reverse=True)
    last = max((b["day"] for b in bets), default=None)
    return {"stake": stake, "periods": periods, "results_to": last.isoformat() if last else None,
            "recent": [{"day": b["day"].isoformat(), "league": names[b["comp"]], "match": b["label"], "pick": b["pick"],
                        "odds": b["odds"], "won": b["won"],
                        "pl": round(stake * (b["odds"] - 1), 2) if b["won"] else -stake} for b in recent[:120]]}


# -- My teams: the football "My teams" page ----------------------------------
# Each team I follow is either tracked (its results, nothing more) or one I bet
# on (counted in the P/L).

MODES = ("track", "bet")


class WatchIn(BaseModel):
    teams: dict[str, dict[str, str]]     # {"E0": {"Arsenal": "bet", "Chelsea": "track"}, "INTL": {"India": "track"}}


def _modes(db, user_id: int) -> dict[str, dict[str, str]]:
    from models import FootballWatch
    out: dict[str, dict[str, str]] = {}
    for w in db.query(FootballWatch).filter(FootballWatch.user_id == user_id).order_by(FootballWatch.team):
        out.setdefault(w.comp, {})[w.team] = w.mode or "track"
    return out


def _watch(db, user_id: int, mode: str | None = None) -> dict[str, list[str]]:
    """{comp: [team]} - every team I follow, or only those in `mode`."""
    return {c: [t for t, m in ts.items() if mode in (None, m)] for c, ts in _modes(db, user_id).items()}


def _options(db) -> dict:
    """What the questionnaire offers: each league's clubs this season, best
    placed first; national teams that have played since 2022, strongest
    first by our model (India always in)."""
    from collections import defaultdict
    from datetime import timedelta
    from sqlalchemy import text
    season = fb._season_code(fb.current_season_start())
    pts = defaultdict(lambda: [0, 0])
    for comp, h, a, hg, ag in db.execute(text(
            "SELECT comp, home, away, home_goals, away_goals FROM football_matches WHERE season = :s AND comp <> 'CL'"), {"s": season}):
        for side, gf, ga in ((h, hg, ag), (a, ag, hg)):
            r = pts[(comp, side)]
            r[0] += 3 if gf > ga else 1 if gf == ga else 0
            r[1] += gf - ga
    clubs = {}
    for code, name in [(v[0], v[1]) for v in fb.LEAGUES.values()] + [("ISL", "Indian Super League")]:
        teams = [t for (c, t) in pts if c == code]
        clubs[code] = {"name": name, "teams": sorted(teams, key=lambda t: (-pts[(code, t)][0], -pts[(code, t)][1], t))}
    since = date.today() - timedelta(days=4 * 366)
    nations = {t for (t,) in db.execute(text(
        "SELECT home FROM football_matches WHERE comp = 'INTL' AND day >= :d UNION SELECT away FROM football_matches "
        "WHERE comp = 'INTL' AND day >= :d"), {"d": since})}
    pool = fm._state.get("nations")
    strength = (lambda t: pool.A.get(t, 0) + pool.D.get(t, 0)) if pool else (lambda t: 0)
    ranked = sorted(nations, key=lambda t: -strength(t))
    return {"clubs": clubs, "nations": ranked[:60] + (["India"] if "India" not in ranked[:60] else []),
            "all_nations": sorted(nations)}


@router.get("/watch", response_model=dict)
def get_watch(db: Session = Depends(get_db), caller: User = Depends(owner)):
    return {"teams": _modes(db, caller.id), "options": _options(db)}


@router.put("/watch", response_model=dict)
def put_watch(body: WatchIn, db: Session = Depends(get_db), caller: User = Depends(owner)):
    """Replace the teams I follow with these, each tracked or bet on."""
    from models import FootballWatch
    allowed = set(fb.CO_UK_OF) | {"INTL", "ISL"}
    rows = {(c, t.strip()[:80]): (m if m in MODES else "track") for c, ts in body.teams.items() if c in allowed
            for t, m in list(ts.items())[:60] if t and t.strip()}
    db.query(FootballWatch).filter(FootballWatch.user_id == caller.id).delete()
    for (c, t), m in rows.items():
        db.add(FootballWatch(user_id=caller.id, comp=c, team=t, mode=m))
    db.commit()
    return {"teams": _modes(db, caller.id)}


@router.get("/watch/results", response_model=dict)
def watch_results(back: str = "mine", stake: float = 100, skip1: bool = False, close: float = 0.5,
                  db: Session = Depends(get_db), caller: User = Depends(owner)):
    """The matches of the teams I bet on. Clubs: Rs stake a match at the
    market's closing average (the last price before kick-off), on my team
    (`back` mine; the better priced of two if both are mine) or the
    bookmakers' favourite (`back` fav) - the last 30 / 60 / 90 days and since
    2023/24. Bets can be skipped by pattern 1 - a close match, the two
    sides' win prices within `close` of each other - with what the skipped
    ones would have made beside. (Skipping by my team's price - 1.60, 1.85 -
    was tried: those bets made money, so it's gone.)
    National teams: there are no free prices, so each team's won / drawn / lost."""
    from datetime import timedelta
    from sqlalchemy import text
    stake = max(1.0, min(stake, 100000.0))
    mine = _watch(db, caller.id, "bet")
    names = {v[0]: v[1] for v in fb.LEAGUES.values()}
    today = date.today()
    long_from = fm.CLUB_TEST
    bets = []
    for comp, day, h, a, hg, ag, ph, pd, pa in db.execute(text(
            "SELECT comp, day, home, away, home_goals, away_goals, avg_h, avg_d, avg_a FROM football_matches "
            "WHERE comp = ANY(:c) AND day >= :d AND avg_h IS NOT NULL AND avg_d IS NOT NULL AND avg_a IS NOT NULL ORDER BY day"),
            {"c": [c for c in names if mine.get(c)], "d": long_from}):
        sel = set(mine.get(comp, []))
        ours = [s for s, t in (("H", h), ("A", a)) if t in sel]
        if not ours:
            continue
        prices = {"H": ph, "D": pd, "A": pa}
        pick = min(ours, key=lambda s: prices[s]) if back == "mine" else min(prices, key=prices.get)
        res = "H" if hg > ag else "A" if ag > hg else "D"
        won = pick == res
        p1 = abs(ph - pa) <= close + 1e-9                      # pattern 1: too close to call
        bets.append({"day": day, "comp": comp, "team": h if "H" in ours else a, "odds": prices[pick], "won": won,
                     "pl": round(stake * (prices[pick] - 1), 2) if won else -stake,
                     "pick": {"H": h, "A": a, "D": "Draw"}[pick], "match": f"{h} v {a} {hg}-{ag}",
                     "rival": prices["A" if pick == "H" else "H"], "p1": p1, "skip": skip1 and p1})

    def rec(xs):
        k = len(xs)
        pl = sum(x["pl"] for x in xs)
        return {"bets": k, "won": sum(x["won"] for x in xs), "pl": round(pl, 2), "roi": round(pl / (stake * k), 4) if k else None,
                "avg_odds": round(sum(x["odds"] for x in xs) / k, 2) if k else None}
    windows = [(f"{d} days", today - timedelta(days=d), d) for d in (30, 60, 90)] + [("Since 2023/24", long_from, None)]
    kept = [b for b in bets if not b["skip"]]
    clubs = [{"label": lbl, "days": d, **rec([b for b in kept if b["day"] >= s]),
              "all": rec([b for b in bets if b["day"] >= s]),
              "skipped": rec([b for b in bets if b["day"] >= s and b["skip"]]),
              "teams": sorted(({"team": t, **rec([b for b in kept if b["day"] >= s and b["team"] == t])}
                               for t in {b["team"] for b in kept if b["day"] >= s}), key=lambda x: -x["pl"])}
             for lbl, s, d in windows]

    unpriced = {(c, t) for c in ("INTL", "ISL") for t in mine.get(c, [])}
    games = []
    if unpriced:
        for comp, day, h, a, hg, ag, tour in db.execute(text(
                "SELECT comp, day, home, away, home_goals, away_goals, tournament FROM football_matches WHERE comp IN ('INTL', 'ISL') "
                "AND day >= :d AND (home = ANY(:t) OR away = ANY(:t)) ORDER BY day"),
                {"d": today - timedelta(days=366), "t": [t for _, t in unpriced]}):
            for t, gf, ga, opp in ((h, hg, ag, a), (a, ag, hg, h)):
                if (comp, t) in unpriced:
                    games.append({"day": day, "team": t, "opp": opp, "gf": gf, "ga": ga,
                                  "tournament": "Indian Super League" if comp == "ISL" else tour,
                                  "res": "W" if gf > ga else "D" if gf == ga else "L"})

    def wdl(xs):
        return {"played": len(xs), "won": sum(x["res"] == "W" for x in xs), "drawn": sum(x["res"] == "D" for x in xs),
                "lost": sum(x["res"] == "L" for x in xs)}
    nations = [{"label": f"{d} days", "days": d, **wdl([g for g in games if g["day"] >= today - timedelta(days=d)])}
               for d in (30, 60, 90)] + [{"label": "Last 12 months", "days": 365, **wdl(games)}]
    recent = sorted((b for b in bets if b["day"] >= today - timedelta(days=90)), key=lambda b: b["day"], reverse=True)
    return {"back": back, "stake": stake, "skip1": skip1, "close": close,
            "teams": mine, "clubs": clubs, "nations": nations,
            "club_bets": [{**b, "day": b["day"].isoformat(), "league": names[b["comp"]]} for b in recent[:150]],
            "nation_games": [{**g, "day": g["day"].isoformat()} for g in sorted(games, key=lambda g: g["day"], reverse=True)[:60]]}


@router.get("/watch/feed", response_model=dict)
def watch_feed(db: Session = Depends(get_db), caller: User = Depends(owner)):
    """Each team I follow: its form (last five, any competition on file), its
    last results and its next match this week (with our odds and the
    bookmakers' where there are some)."""
    from datetime import timedelta
    from sqlalchemy import text
    modes = _modes(db, caller.id)
    if not modes:
        return {"teams": []}
    names = {v[0]: v[1] for v in fb.LEAGUES.values()}
    want = {t for ts in modes.values() for t in ts}
    since = date.today() - timedelta(days=240)
    games: dict[tuple, list] = {}
    for comp, day, h, a, hg, ag, tour in db.execute(text(
            "SELECT comp, day, home, away, home_goals, away_goals, tournament FROM football_matches "
            "WHERE day >= :d AND (home = ANY(:t) OR away = ANY(:t)) ORDER BY day DESC"), {"d": since, "t": list(want)}):
        for t, gf, ga, opp, at_home in ((h, hg, ag, a, True), (a, ag, hg, h, False)):
            for c, ts in modes.items():
                if t not in ts or (c == "INTL") != (comp == "INTL"):
                    continue
                if c != "INTL" and comp not in (c, "CL"):
                    continue
                games.setdefault((c, t), []).append({
                    "day": day.isoformat(), "opp": opp, "home": at_home, "gf": gf, "ga": ga,
                    "code": fb.CO_UK_OF.get(comp) or ("NT" if comp == "INTL" else comp),      # the match centre's competition
                    "comp": names.get(comp) or ("Champions League" if comp == "CL" else "Indian Super League" if comp == "ISL" else tour),
                    "res": "W" if gf > ga else "D" if gf == ga else "L"})
    nxt: dict[tuple, dict] = {}
    try:
        ms = fb.window(2, 7)
        books = fb.book_prices()
    except Exception:
        ms, books = [], {}
    ms = ms + _nation_window(db)
    for m in ms:
        if m["state"] not in ("upcoming", "live"):
            continue
        comp, h, a, neutral = _names(db, m)
        for t, opp, at_home in ((h, a, True), (a, h, False)):
            for c, ts in modes.items():
                if t in ts and (c, t) not in nxt and ((c == "INTL") == (comp == "INTL")):
                    mod = fm.predict(comp, h, a, neutral) if h and a else None
                    bk = books.get((comp, h, a)) if comp in fb.CO_UK_OF else None
                    nxt[(c, t)] = {"start": m["start"], "state": m["state"], "opp": opp, "home": at_home,
                                   "code": m["comp"], "id": str(m["id"]),
                                   "comp": m.get("comp_name"), "probs": mod["probs"] if mod else None,
                                   "book": [bk["avg"][0], bk["avg"][2], bk["avg"][1]] if bk and all(bk["avg"]) else None}
    out = []
    for c, ts in modes.items():
        for t, mode in ts.items():
            g = games.get((c, t), [])
            out.append({"comp": c, "league": names.get(c) or ("Indian Super League" if c == "ISL" else "National team"), "team": t, "mode": mode,
                        "form": [x["res"] for x in g[:5]], "last": g[:5], "next": nxt.get((c, t))})
    out.sort(key=lambda x: (x["mode"] != "bet", (x["next"] or {}).get("start") or "9", x["team"]))
    return {"teams": out}


@router.get("/day", response_model=dict)
def day(date: str = "", db: Session = Depends(get_db), caller: User = Depends(owner)):
    """Every match in our competitions on one day (`date_`, ISO), any day:
    football-data.org's, the ISL's and national teams' (ESPN), with our odds."""
    from datetime import date as Date, timedelta
    from models import BookOdds
    try:
        d = Date.fromisoformat(date) if date else Date.today()
    except ValueError:
        raise HTTPException(400, "Date as YYYY-MM-DD")
    import swr

    def day_base(db):
        ms = []
        for fn in (lambda: fb.clubs_day(d), lambda: fb.isl_day(d), lambda: fb.nations_day(db, d)):
            try:
                ms += fn()
            except Exception:
                pass
        try:
            books = fb.book_prices()
        except Exception:
            books = {}
        return [_base(db, m, books) for m in ms if m["state"] != "off"]
    base = swr.get(f"football-day:{d.isoformat()}", 120, _shared(day_base))
    mine = {b.match_key: b for b in db.query(BookOdds).filter(BookOdds.sport == "football", BookOdds.voter_id == caller.id)}
    watch = {(c, t) for c, ts in _watch(db, caller.id).items() for t in ts}
    out = [_overlay(m, mine, watch) for m in base]
    order = list(fb.COMPS) + ["ISL", "NT"]
    out.sort(key=lambda m: (m["start"] or "", order.index(m["comp"]) if m["comp"] in order else 99))
    return {"date": d.isoformat(), "prev": (d - timedelta(days=1)).isoformat(), "next": (d + timedelta(days=1)).isoformat(),
            "matches": out}


def _our_name(db, comp: str, t: dict) -> str | None:
    """ESPN's team as our results store names it."""
    if comp in fb.LEAGUES:
        return fb.club_name(db, {"shortName": t.get("short"), "name": t.get("name")}, [fb.LEAGUES[comp][0]])
    if comp == "CL":
        return fb.club_name(db, {"shortName": t.get("short"), "name": t.get("name")}, list(fb.CO_UK_OF)) or t.get("short")
    if comp == "ISL":
        return t.get("name")
    return fb._nation(db, t.get("name") or "")


@router.get("/match", response_model=dict)
def match(comp: str, date: str = "", home: str = "", away: str = "", home_short: str = "", away_short: str = "",
          espn: str = "", db: Session = Depends(get_db), caller: User = Depends(owner)):
    """The match centre for one match, played or to come: ESPN's line-ups,
    events, stats, last five, table and news (football_match.py) with our odds,
    the bookmakers' prices (closing average once played), head-to-head from
    our results, each side's rotation, and whether it's one of my teams and
    a skip by my rules (the page applies my close-match setting)."""
    from datetime import date as Date, timedelta
    from sqlalchemy import text
    import football_match as fmc
    event = espn.removeprefix("espn") if espn else ""
    if not event:
        try:
            d = Date.fromisoformat(date[:10])
        except ValueError:
            raise HTTPException(400, "Need the match's date (YYYY-MM-DD)")
        event = fmc.find_event(comp, d, [home, home_short], [away, away_short])
        if not event:
            raise HTTPException(404, "ESPN doesn't have this match")
    try:
        out = fmc.centre(event, comp)
    except Exception as e:
        raise HTTPException(502, f"ESPN didn't answer: {type(e).__name__}")
    day = Date.fromisoformat(out["start"][:10]) if out.get("start") else Date.today()
    mcomp = fb.LEAGUES[comp][0] if comp in fb.LEAGUES else comp if comp in ("CL", "ISL") else "INTL"
    h, a = _our_name(db, comp, out["home"]), _our_name(db, comp, out["away"])
    out["ours"] = {"home": h, "away": a, "model_comp": mcomp}
    neutral = out["neutral"] or comp in ("WC", "EC")
    mod = None
    if h and a:
        if out["state"] == "finished":
            mod = fm.before(mcomp, day, h, a)
        mod = mod or fm.predict(mcomp, h, a, neutral)
    out["model"] = mod

    # the bookmakers': the closing average once played (football-data.co.uk), else the week's average
    book = None
    if h and a and mcomp in fb.CO_UK_OF:
        row = db.execute(text(
            "SELECT avg_h, avg_d, avg_a, pin_h, pin_d, pin_a FROM football_matches WHERE comp = :c AND home = :h AND away = :a "
            "AND day BETWEEN :d0 AND :d1 AND avg_h IS NOT NULL"), {"c": mcomp, "h": h, "a": a, "d0": day - timedelta(days=1),
                                                                 "d1": day + timedelta(days=1)}).first()
        if row:
            book = {"kind": "closing", "avg": [row[0], row[1], row[2]], "pin": [row[3], row[4], row[5]] if row[3] else None,
                    "source": "football-data.co.uk closing average"}
        else:
            try:
                bk = fb.book_prices().get((mcomp, h, a))
            except Exception:
                bk = None
            if bk and all(bk["avg"]):
                book = {"kind": "average", "avg": bk["avg"], "max": bk["max"] if all(bk["max"]) else None,
                        "source": "football-data.co.uk market average"}
    out["book"] = book

    # the betting model (football_ml): both sides' chances against the price, with rotation once both XIs are out
    out["ml"] = None
    if h and a and mcomp in fb.CO_UK_OF and out["state"] != "finished":      # it knows today's form, not a past day's
        import football_ml
        trio = book["avg"] if book else ([out["espn_odds"]["home"], out["espn_odds"]["draw"], out["espn_odds"]["away"]]
                                         if out.get("espn_odds") else None)
        xi = lambda s: [p["id"] for p in ((out["lineups"].get(s) or {}).get("starters") or [])] or None
        try:
            out["ml"] = football_ml.predict(mcomp, h, a, tuple(trio) if trio else None, day, xi("home"), xi("away"))
            if out["ml"]:
                out["ml"]["prices"] = book["source"] if book else (out["espn_odds"] or {}).get("book")
        except Exception:
            out["ml"] = None

    # each side's last 14 days of news, scored (football_news)
    out["sentiment"] = None
    if h and a and mcomp in fb.CO_UK_OF:
        import football_news
        from datetime import datetime as DT, timezone
        asof = DT.fromisoformat(out["start"].replace("Z", "+00:00")) if out.get("start") else DT.now(timezone.utc)
        try:
            out["sentiment"] = {"home": football_news.team_sentiment(db, mcomp, h, asof),
                                "away": football_news.team_sentiment(db, mcomp, a, asof)}
        except Exception:
            out["sentiment"] = None

    # my teams: tracked or bet on, at home or away
    modes = _modes(db, caller.id)
    def mode(t):
        if not t:
            return None
        if comp in ("NT", "WC", "EC"):
            return modes.get("INTL", {}).get(t)
        if comp == "ISL":
            return modes.get("ISL", {}).get(t)
        if comp == "CL":
            return next((modes[c][t] for c in fb.CO_UK_OF if t in modes.get(c, {})), None)
        return modes.get(mcomp, {}).get(t)
    out["mine"] = {"home": mode(h), "away": mode(a)}

    # head-to-head: every meeting in our results before this day
    h2h = []
    if h and a:
        group = "comp = 'INTL'" if mcomp == "INTL" else "comp = 'ISL'" if mcomp == "ISL" else "comp NOT IN ('INTL', 'ISL')"
        for c, dd, hh, aa, hg, ag, tour, ph, pdr, pa in db.execute(text(
                f"SELECT comp, day, home, away, home_goals, away_goals, tournament, avg_h, avg_d, avg_a FROM football_matches "
                f"WHERE {group} AND day < :d AND ((home = :h AND away = :a) OR (home = :a AND away = :h)) ORDER BY day DESC LIMIT 12"),
                {"d": day, "h": h, "a": a}):
            h2h.append({"day": dd.isoformat(), "home": hh, "away": aa, "hg": hg, "ag": ag,
                        "comp": {v[0]: v[1] for v in fb.LEAGUES.values()}.get(c) or ("Champions League" if c == "CL" else tour if c == "INTL" else c),
                        "odds": [ph, pdr, pa] if ph else None})
    out["h2h"] = h2h
    return out


class StarsIn(BaseModel):
    stars: int


@router.get("/grades", response_model=dict)
def team_grades(db: Session = Depends(get_db), caller: User = Depends(owner)):
    """Every club in this season's five leagues: the model's 0-100 grade (football_ml.grades),
    my stars (0-5) and the blend - 60% model, 40% mine where I've graded it - with my track / bet mode."""
    import football_ml
    from models import FootballGrade
    mine = {(g.comp, g.team): g.stars for g in db.query(FootballGrade).filter(FootballGrade.user_id == caller.id)}
    modes = _modes(db, caller.id)
    names = {v[0]: v[1] for v in fb.LEAGUES.values()}
    out = []
    for g in football_ml.grades():
        st = mine.get((g["comp"], g["team"]))
        out.append({**g, "league": names.get(g["comp"]), "stars": st, "mode": modes.get(g["comp"], {}).get(g["team"]),
                    "blend": round(0.6 * g["grade"] + 0.4 * 20 * st) if st is not None else g["grade"]})
    out.sort(key=lambda x: -x["blend"])
    return {"teams": out, "built_at": football_ml.state.get("at")}


@router.put("/grades/{comp}/{team}", response_model=dict)
def set_grade(comp: str, team: str, body: StarsIn, db: Session = Depends(get_db), caller: User = Depends(owner)):
    """My stars for a club (0-5); -1 clears them."""
    from models import FootballGrade
    if comp not in fb.CO_UK_OF:
        raise HTTPException(404, "Not one of the five leagues")
    q = db.query(FootballGrade).filter(FootballGrade.user_id == caller.id, FootballGrade.comp == comp, FootballGrade.team == team)
    row = q.first()
    if body.stars < 0:
        if row:
            db.delete(row)
    elif row:
        row.stars = min(5, body.stars)
    else:
        db.add(FootballGrade(user_id=caller.id, comp=comp, team=team[:80], stars=min(5, body.stars)))
    db.commit()
    return {"comp": comp, "team": team, "stars": body.stars if body.stars >= 0 else None}


@router.get("/ml/picks", response_model=dict)
def ml_picks(stake: float = 100, db: Session = Depends(get_db), _: User = Depends(owner)):
    """The betting model's live record: its value picks on favourites, frozen at kick-off and settled."""
    import football_ml_picks
    return football_ml_picks.report(db, max(1.0, min(stake, 100000.0)))


@router.get("/table/{comp}", response_model=dict)
def table(comp: str, _: User = Depends(owner)):
    if comp not in fb.COMPS and comp != "ISL":
        raise HTTPException(404, "Not one of our competitions")
    try:
        return fb.isl_table() if comp == "ISL" else fb.standings(comp)
    except Exception as e:
        raise HTTPException(502, f"football-data.org didn't answer: {type(e).__name__}")


@router.get("/model", response_model=dict)
def model(db: Session = Depends(get_db), _: User = Depends(owner)):
    from sqlalchemy import text
    counts = {c: n for c, n in db.execute(text("SELECT comp, count(*) FROM football_matches GROUP BY comp"))}
    import football_lineups as fl
    sides = db.execute(text("SELECT count(*), count(team) FROM football_lineups")).first()
    import football_ml
    return {"record": fm.record(), "matches": counts, "sync": fb._sync, "ml": football_ml.summary(),
            "lineups": {**{k: v for k, v in fl.status.items() if k != "unmatched"}, "sides": sides[0], "matched": sides[1],
                        "unmatched": sorted(fl.status["unmatched"])}}

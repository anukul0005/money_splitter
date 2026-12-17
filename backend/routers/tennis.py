"""Betting analytics: ATP and WTA tour-level results, 2000 to today, from
the tennis knowledge base (tennis_kb tables, kept current by tennis_sync).

Open to everyone signed in; what's personal in it is kept per person.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

import tennis_early_break
import tennis_kb as kb
import tennis_pressure
import tennis_stats
import tennis_sync
from auth import current_user
from database import get_db
from models import TennisFanVote, User

router = APIRouter(prefix="/tennis", tags=["tennis"])

ANALYTICS_USERS = {"anukul", "utkarsh"}
ROUND_ORDER = ["F", "SF", "QF", "R16", "R32", "R64", "R128", "RR", "BR", "ER"]
LEVEL_ORDER = {"G": 0, "F": 1, "M": 2, "PM": 2, "A": 3, "P": 3, "I": 4, "D": 5}
LEVEL_NAME = {"G": "Grand Slam", "F": "Tour Finals", "M": "Masters 1000", "PM": "WTA 1000", "P": "WTA 500",
              "I": "WTA 250", "A": "Tour", "D": "Davis Cup"}
COLS = ("match_id, tour, tourney_name, surface, tourney_level, tourney_date, match_date, play_date, round, "
        "best_of, winner_id, winner_name, winner_ioc, winner_seed, winner_rank, winner_age, loser_id, loser_name, "
        "loser_ioc, loser_seed, loser_rank, loser_age, score, minutes")


def owner(caller: User = Depends(current_user)) -> User:
    """The sports section is open to everyone signed in - analytics, teams,
    mock picks and their P&L (each person's own). Real bets are bettor()."""
    return caller


def bettor(caller: User = Depends(current_user)) -> User:
    """My bets (real bookmaker bets read from email): only for people an admin
    has switched on (models.User.bet_access), and admins - a 404 for others."""
    if not caller.has_bet_access:
        raise HTTPException(404, "Not found")
    return caller


def _tour_sql(tour: str) -> tuple[str, dict]:
    t = (tour or "").upper()
    return (" AND tour = :tour", {"tour": t}) if t in ("ATP", "WTA") else ("", {})


def _match(r) -> dict:
    side = lambda p: {"id": r[f"{p}_id"], "name": r[f"{p}_name"], "ioc": r[f"{p}_ioc"],
                      "seed": r[f"{p}_seed"], "rank": r[f"{p}_rank"],
                      "age": round(r[f"{p}_age"]) if r[f"{p}_age"] else None}
    return {"id": r["match_id"], "tour": r["tour"], "round": r["round"], "best_of": r["best_of"],
            "score": r["score"], "minutes": r["minutes"], "date": r["play_date"],
            "exact_date": bool(r["match_date"]), "tournament": r["tourney_name"], "surface": r["surface"],
            "winner": side("winner"), "loser": side("loser")}


def _round_key(rnd: str | None) -> int:
    return ROUND_ORDER.index(rnd) if rnd in ROUND_ORDER else len(ROUND_ORDER)


@router.get("/summary", response_model=dict)
def summary(db: Session = Depends(get_db), _: User = Depends(owner)):
    r = db.execute(text("SELECT COUNT(*) n, SUM(CASE WHEN tour='ATP' THEN 1 ELSE 0 END) atp, "
                        "SUM(CASE WHEN tour='WTA' THEN 1 ELSE 0 END) wta, MIN(play_date) first, MAX(play_date) last "
                        "FROM tennis_matches")).mappings().first()
    meta = dict(db.execute(text("SELECT key, value FROM tennis_meta")).fetchall())
    refreshing = tennis_sync.refresh_if_stale(meta.get("last_update"))   # over an hour old: fetch in the background
    return {**dict(r), "last_fetched": meta.get("last_fetched"), "last_update": meta.get("last_update"),
            "refreshing": refreshing}


@router.get("/day", response_model=dict)
def day(date: str = "", tour: str = "all", db: Session = Depends(get_db), _: User = Depends(owner)):
    """One day's results, grouped like a scores app: tournament (biggest
    first) -> round (final first) -> matches. No date: the latest day."""
    tsql, tp = _tour_sql(tour)
    if not date:
        date = db.execute(text(f"SELECT MAX(play_date) FROM tennis_matches WHERE 1=1{tsql}"), tp).scalar()
    if not date:
        return {"date": None, "tournaments": [], "prev": None, "next": None}
    rows = db.execute(text(f"SELECT {COLS} FROM tennis_matches WHERE play_date = :d{tsql}"),
                      {"d": date, **tp}).mappings().all()
    groups: dict[tuple, dict] = {}
    for r in rows:
        k = (r["tour"], r["tourney_name"])
        g = groups.setdefault(k, {"tour": r["tour"], "name": r["tourney_name"], "surface": r["surface"],
                                  "level": r["tourney_level"], "level_name": LEVEL_NAME.get(r["tourney_level"] or "", ""),
                                  "whole_week": not r["match_date"], "rounds": defaultdict(list)})
        g["rounds"][r["round"] or "—"].append(_match(r))
    tournaments = []
    for g in sorted(groups.values(), key=lambda g: (LEVEL_ORDER.get(g["level"] or "", 6), g["tour"], g["name"] or "")):
        g["rounds"] = [{"round": rnd, "matches": ms} for rnd, ms in sorted(g["rounds"].items(), key=lambda x: _round_key(x[0]))]
        g["count"] = sum(len(r["matches"]) for r in g["rounds"])
        tournaments.append(g)
    prev = db.execute(text(f"SELECT MAX(play_date) FROM tennis_matches WHERE play_date < :d{tsql}"), {"d": date, **tp}).scalar()
    nxt = db.execute(text(f"SELECT MIN(play_date) FROM tennis_matches WHERE play_date > :d{tsql}"), {"d": date, **tp}).scalar()
    return {"date": date, "tournaments": tournaments, "count": len(rows), "prev": prev, "next": nxt}


@router.get("/players", response_model=list[dict])
def players(q: str, tour: str = "all", db: Session = Depends(get_db), _: User = Depends(owner)):
    """Players whose name contains q, most matches first."""
    q = (q or "").strip()
    if len(q) < 2:
        return []
    _, tp = _tour_sql(tour)
    tsql = " AND p.tour = :tour" if tp else ""
    rows = db.execute(text(f"""
        SELECT p.tour, p.player_id, p.name, p.ioc,
               (SELECT COUNT(*) FROM tennis_matches m WHERE m.tour = p.tour AND (m.winner_id = p.player_id OR m.loser_id = p.player_id)) n,
               (SELECT MAX(play_date) FROM tennis_matches m WHERE m.tour = p.tour AND (m.winner_id = p.player_id OR m.loser_id = p.player_id)) last
        FROM tennis_players p WHERE LOWER(p.name) LIKE :q{tsql}
        ORDER BY n DESC LIMIT 60"""), {"q": f"%{q.lower()}%", **tp}).mappings().all()
    return [dict(r) for r in rows if r["n"]][:15]


def _record(rows, pid) -> dict:
    w = sum(1 for r in rows if r["winner_id"] == pid)
    return {"won": w, "lost": len(rows) - w, "pct": round(100 * w / len(rows)) if rows else None}


def _years(by_year, pid) -> list[dict]:
    """Every year of the career, newest first - a year without a match (injury,
    a break) is listed too, as 0-0."""
    ys = [int(y) for y in by_year if y.isdigit()]
    if not ys:
        return []
    return [{"year": str(y), **_record(by_year.get(str(y), []), pid)} for y in range(max(ys), min(ys) - 1, -1)]


@router.get("/player/{tour}/{player_id}", response_model=dict)
def player(tour: str, player_id: int, db: Session = Depends(get_db), _: User = Depends(owner)):
    """A player's profile for betting: record overall, by surface, by year,
    the last 12 months, and their recent matches."""
    tour = tour.upper()
    p = db.execute(text("SELECT tour, player_id, name, hand, dob, ioc, height FROM tennis_players "
                        "WHERE tour = :t AND player_id = :p"), {"t": tour, "p": player_id}).mappings().first()
    if not p:
        raise HTTPException(404, "No such player")
    rows = db.execute(text(f"SELECT {COLS} FROM tennis_matches WHERE tour = :t AND (winner_id = :p OR loser_id = :p) "
                           f"ORDER BY play_date DESC, match_id DESC"), {"t": tour, "p": player_id}).mappings().all()
    by_surface = defaultdict(list)
    by_year = defaultdict(list)
    for r in rows:
        by_surface[r["surface"] or "Unknown"].append(r)
        by_year[(r["play_date"] or "")[:4]].append(r)
    last = rows[0]["play_date"] if rows else None
    recent_cut = f"{int(last[:4]) - 1}{last[4:]}" if last else ""
    return {"player": dict(p), "record": _record(rows, player_id),
            "last_12_months": _record([r for r in rows if (r["play_date"] or "") > recent_cut], player_id),
            "by_surface": {s: _record(rs, player_id) for s, rs in sorted(by_surface.items(), key=lambda x: -len(x[1]))},
            "by_year": _years(by_year, player_id),
            "titles": sum(1 for r in rows if r["round"] == "F" and r["winner_id"] == player_id),
            "sets": tennis_stats.player_sets(rows, recent_cut, player_id),
            "sets_vs": tennis_stats.player_sets_vs(rows, recent_cut, player_id),
            "early_break": tennis_early_break.player(tour, p["name"]),
            "pressure": tennis_pressure.player(tour, p["name"]),
            "matches": [_match(r) for r in rows[:40]]}


@router.get("/sets", response_model=dict)
def sets(db: Session = Depends(get_db), _: User = Depends(owner)):
    """Games-per-set histograms (tennis_stats): rows of [tour, surface,
    best_of, set, {games: count}] - the page works out any over/under line
    and filter from them - plus the tournaments for year-on-year."""
    d = tennis_stats.data(db)
    return {"rows": d["main"], "tournaments": d["tournaments"]}


@router.get("/early-break", response_model=dict)
def early_break(_: User = Depends(owner)):
    """A break in a set's first 4 games -> the set closed under 8.5 games
    (tennis_early_break: worked out once from the Match Charting Project)."""
    return tennis_early_break.get()


@router.get("/pressure", response_model=dict)
def pressure(_: User = Depends(owner)):
    """Serving at 4-5 (and the other set-deciding service games): how often
    the server is broken and loses the set (tennis_pressure, Match Charting Project)."""
    return tennis_pressure.get()


@router.get("/patterns", response_model=dict)
def patterns(since: int = 0, db: Session = Depends(get_db), _: User = Depends(owner)):
    """Consecutive sets, for "after a close set 1, set 2 goes under" and the
    like: rows of [tour, surface, best_of, first set (1 or 2), games in it,
    games in the next set, same player won both (1/0), matches] for matches
    from the year `since` (0 = all) - the page works out any condition."""
    rows, years = tennis_stats.pairs(db, since)
    return {"rows": rows, "since": since, "years": years}


@router.get("/sets/tournament", response_model=dict)
def sets_tournament(tour: str, name: str, db: Session = Depends(get_db), _: User = Depends(owner)):
    """One tournament's games-per-set histograms, year by year: [year, set, {games: count}]."""
    return {"tour": tour.upper(), "name": name, "rows": tennis_stats.tournament(db, tour.upper(), name)}


@router.get("/live", response_model=dict)
def live(tour: str = "all", db: Session = Depends(get_db), _: User = Depends(owner)):
    """Matches in progress and starting within a day and a half (tennis_live),
    each player with their ranking now (tennis_rankings)."""
    import tennis_live
    import tennis_rankings
    data = tennis_live.matches(db, tour)
    ranks = {t: tennis_rankings.by_espn(t) for t in ("ATP", "WTA")}
    return {**data, "matches": [{**m, "players": [{**p, "rank": ranks.get(m.get("tour"), {}).get(p.get("espn_id"))}
                                                   for p in m.get("players", [])]} for m in data.get("matches", [])]}


@router.get("/upcoming", response_model=dict)
def upcoming(_: User = Depends(owner)):
    """ATP and WTA tournaments starting in the next two months (ESPN), soonest first."""
    import tennis_upcoming
    return {"upcoming": tennis_upcoming.upcoming()}


@router.get("/rankings", response_model=dict)
def rankings(tour: str = "ATP", db: Session = Depends(get_db), _: User = Depends(owner)):
    """The current ATP or WTA singles top 150 (ESPN), with knowledge-base ids."""
    import tennis_rankings
    if tour.upper() not in ("ATP", "WTA"):
        raise HTTPException(400, "ATP or WTA")
    return tennis_rankings.with_players(db, tour.upper())


@router.get("/live/points", response_model=dict)
def live_points(_: User = Depends(owner)):
    """The game score of live WTA matches, by ESPN id - polled every few seconds."""
    import tennis_live
    return tennis_live.points()


@router.get("/news", response_model=dict)
def news(source: str | None = None, sport: str | None = None, limit: int = 80,
         db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Sports headlines, newest first, one per story (tennis_news) - read
    again in the background when the last read is 10 minutes old. Badminton
    for everyone; tennis and football for the sports-section people."""
    import tennis_news
    tennis_news.maybe_refresh()
    mine = tennis_news.sports_for(caller)
    if sport and sport not in mine:
        raise HTTPException(404, "Not found")
    feeds = [f for f in tennis_news.FEEDS if f[0] in mine and (not sport or f[0] == sport)]
    return {"items": tennis_news.latest(db, min(max(limit, 1), 200), source, [sport] if sport else mine),
            "sports": mine, "sources": list(dict.fromkeys(s for _sp, s, _u in feeds))}


@router.get("/news/{news_id}", response_model=dict)
def news_article(news_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """One story's text, to read in the app (tennis_news.article)."""
    import tennis_news
    got = tennis_news.article(db, news_id)
    if not got or got["sport"] not in tennis_news.sports_for(caller):
        raise HTTPException(404, "Story not found")
    return got


@router.get("/live/feed", response_model=dict)
def live_feed(espn: str, _: User = Depends(owner)):
    """Text commentary of a live WTA match (tennis_feed), newest line first."""
    import tennis_feed
    return tennis_feed.feed(espn)


def _form(rows, pid: int, surface: str | None) -> dict:
    """One player for the match page: records (career / 12 months / this
    surface), the last 10 results, and how their sets go - over 8.5 games,
    tie-breaks - over the last 12 months, on this surface and on all."""
    from datetime import date as _date, timedelta as _td
    cut = (_date.today() - _td(days=365)).isoformat()
    recent = [r for r in rows if (r["play_date"] or "") >= cut]
    on = lambda rs: [r for r in rs if surface and r["surface"] == surface]

    def sets(rs):
        n = over = tb = first_over = 0
        for r in rs:
            games, _ = tennis_stats.sets_of(r["score"])
            for i, g in enumerate(games):
                n += 1
                over += g >= 9
                tb += g == 13
                first_over += i == 0 and g >= 9
        firsts = sum(1 for r in rs if tennis_stats.sets_of(r["score"])[0])
        return {"sets": n, "over": over, "tb": tb, "matches": firsts, "first_over": first_over}

    last = []
    for r in rows[:10]:
        won = r["winner_id"] == pid
        last.append({"id": r["match_id"], "date": r["play_date"], "tournament": r["tourney_name"], "round": r["round"],
                     "surface": r["surface"], "won": won, "score": r["score"],
                     "opponent": r["loser_name"] if won else r["winner_name"],
                     "opp_rank": r["loser_rank"] if won else r["winner_rank"]})
    return {"career": _record(rows, pid), "last_12_months": _record(recent, pid),
            "surface": _record(on(rows), pid), "surface_12_months": _record(on(recent), pid),
            "sets_12_months": sets(recent), "sets_surface_12_months": sets(on(recent)),
            "last": last}


@router.get("/matchup", response_model=dict)
def matchup(tour: str, a: int | None = None, b: int | None = None, surface: str = "", match_id: str = "",
            db: Session = Depends(get_db), _: User = Depends(owner)):
    """Everything the match page shows for two players: the match itself
    (match_id, when it is in the results), each player's form and set
    habits, and their head-to-head. For a live or upcoming match the page
    passes the two player ids it has (either may be unknown)."""
    tour = tour.upper()
    match = None
    if match_id:
        r = db.execute(text(f"SELECT {COLS} FROM tennis_matches WHERE match_id = :m"), {"m": match_id}).mappings().first()
        if not r:
            raise HTTPException(404, "No such match")
        match = _match(r)
        tour, a, b, surface = r["tour"], r["winner_id"], r["loser_id"], r["surface"] or ""
    surface = surface or None
    import tennis_rankings
    rank_now = tennis_rankings.by_player(db, tour) if tour in ("ATP", "WTA") else {}
    out = {"tour": tour, "surface": surface, "match": match, "players": {}}
    for key, pid in (("a", a), ("b", b)):
        if not pid:
            continue
        p = db.execute(text("SELECT player_id, name, hand, dob, ioc, height, espn_id FROM tennis_players WHERE tour = :t AND player_id = :p"),
                       {"t": tour, "p": pid}).mappings().first()
        rows = db.execute(text(f"SELECT {COLS} FROM tennis_matches WHERE tour = :t AND (winner_id = :p OR loser_id = :p) "
                               f"ORDER BY play_date DESC, match_id DESC"), {"t": tour, "p": pid}).mappings().all()
        out["players"][key] = {"info": dict(p) if p else {"player_id": pid}, "rank": rank_now.get(pid),
                               **_form(rows, pid, surface),
                               # their side of the early-break pattern - the live "at this score" card
                               "early_break": tennis_early_break.player(tour, p["name"]) if p else None,
                               "pressure": tennis_pressure.player(tour, p["name"]) if p else None}
    if a and b:
        out["h2h"] = h2h(tour, a, b, db, _)
    return out


class FanVoteIn(BaseModel):
    tour: str
    espn: str
    pick: str


def _pair(a: str, b: str) -> str:
    return "|".join(sorted((kb.norm(a), kb.norm(b))))


@router.get("/fans", response_model=dict)
def fans(tour: str, a: str, b: str, date: str, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Who the fans picked for a match: the two players' names and when it
    starts (or the day it was played). Picks made within two days either
    side count; when the pair met twice in that time, the nearest."""
    try:
        when = datetime.fromisoformat(date.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(400, "Bad date")
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    rows = (db.query(TennisFanVote, User.name).join(User, User.id == TennisFanVote.voter_id)
            .filter(TennisFanVote.tour == tour.upper(), TennisFanVote.pair == _pair(a, b),
                    TennisFanVote.start.between(when - timedelta(days=2), when + timedelta(days=2))).all())
    if rows:
        near = min({v.espn: abs((v.start - when).total_seconds()) for v, _ in rows}.items(), key=lambda x: x[1])[0]
        rows = [(v, n) for v, n in rows if v.espn == near]
    counts = defaultdict(int)
    for v, _ in rows:
        counts[v.pick] += 1
    return {"total": len(rows), "counts": dict(counts),
            "mine": next((v.pick for v, _ in rows if v.voter_id == caller.id), None),
            "voters": sorted(({"name": n, "pick": v.pick} for v, n in rows), key=lambda x: x["name"].lower())}


def _kept_shape(k: dict) -> dict:
    """A kept row in the shape the match page reads (names are surnames)."""
    return {"source": k["source"], "kept": True, "day": k["day"], "totals": k["totals"],
            "winner": [{"name": n, **p} for n, p in k["prices"].items()]}


@router.get("/odds", response_model=dict)
def odds(tour: str, a: str, b: str, tournament: str = "", start: str = "",
         db: Session = Depends(get_db), _: User = Depends(owner)):
    """Bookmaker prices before the match (tennis_odds): winner and the total
    lines. Before the start they're read now (and kept); after it, the kept
    pre-match ones."""
    import tennis_odds
    when = tennis_odds._when(start) if start else None
    if when and when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    try:
        if when is None or (len(start) > 10 and when <= datetime.now(timezone.utc)) or len(start) == 10:
            k = tennis_odds.kept(db, tour, a, b, (when or datetime.now(timezone.utc)).date())
            return _kept_shape(k) if k else {"none": True, "kept": True}
        out = tennis_odds.match(tour, a, b, tournament, start)
        if out.get("winner"):
            tennis_odds.store(db, tour.upper(), a, b, when.date(), when,
                              {w["name"]: {k: w[k] for k in ("median", "best", "books")} for w in out["winner"]},
                              out.get("totals"), out.get("source"))
        print(f"[tennis-odds] {a} v {b}: " + (out.get("source") and f"{out['source']}, {len(out.get('winner', []))} prices, "
                                               f"{len(out.get('totals') or [])} totals" or ", ".join(k for k in out if out[k] is True)), flush=True)
        return out
    except Exception as err:
        db.rollback()
        print(f"[tennis-odds] {err}", flush=True)
        return {"error": True}


@router.get("/odds/live", response_model=dict)
def odds_live(tour: str, a: str, b: str, _: User = Depends(owner)):
    """A match in play: the bookmakers' current prices (tennis_odds.live)."""
    import tennis_odds
    return tennis_odds.live(tour, a, b)


@router.get("/odds/days", response_model=dict)
def odds_days(start: str, end: str, tour: str = "all", db: Session = Depends(get_db), _: User = Depends(owner)):
    """Every kept pre-match price between two days - the Live and Results lists."""
    import tennis_odds
    from datetime import date as _date
    from models import TennisOdds
    q = db.query(TennisOdds).filter(TennisOdds.day.between(_date.fromisoformat(start), _date.fromisoformat(end)))
    if tour.upper() in ("ATP", "WTA"):
        q = q.filter(TennisOdds.tour == tour.upper())
    return {"odds": [tennis_odds.as_dict(r) for r in q.all()]}


@router.get("/fans/mine/history", response_model=dict)
def my_pick_history(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Every pick I've made: the pre-match price of my pick and of the other
    player (tennis_odds kept), and how it went (the results) - My picks'
    mock betting works out profit and loss from these."""
    import tennis_odds
    votes = db.query(TennisFanVote).filter(TennisFanVote.voter_id == caller.id).order_by(TennisFanVote.start.desc()).all()
    out = []
    for v in votes:
        a, b = v.pair.split("|")
        sur = lambda n: tennis_odds._surname(n)
        k = tennis_odds.kept(db, v.tour, a, b, v.start.date())
        lo, hi = (v.start - timedelta(days=2)).date().isoformat(), (v.start + timedelta(days=2)).date().isoformat()
        res = None
        for r in db.execute(text("SELECT winner_name, loser_name, score, play_date, match_id, tourney_name FROM tennis_matches "
                                 "WHERE tour = :t AND play_date BETWEEN :lo AND :hi"), {"t": v.tour, "lo": lo, "hi": hi}).mappings():
            if {sur(r["winner_name"]), sur(r["loser_name"])} == {sur(a), sur(b)}:
                res = dict(r)
                break
        other = b if kb.norm(a) == v.pick else a
        prices = (k or {}).get("prices", {})
        status = "pending"
        if res:
            sc = (res["score"] or "").upper()
            status = "void" if "W/O" in sc or "WO" == sc.strip() else ("won" if sur(res["winner_name"]) == sur(v.pick) else "lost")
        out.append({"espn": v.espn, "tour": v.tour, "start": v.start.isoformat(), "pick": v.pick_name,
                    "other": res and (res["loser_name"] if status == "won" else res["winner_name"]) or other.title(),
                    "odds": (prices.get(sur(v.pick)) or {}).get("median"),
                    "other_odds": (prices.get(sur(other)) or {}).get("median"),
                    "odds_source": (k or {}).get("source"), "status": status,
                    "score": res and res["score"], "match_id": res and res["match_id"],
                    "tournament": res and res["tourney_name"]})
    return {"picks": out}


@router.get("/fans/mine", response_model=dict)
def my_fan_picks(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """The caller's picks on matches from the last day on, by ESPN id -
    the Live list marks which ones they have picked."""
    since = datetime.now(timezone.utc) - timedelta(days=1)
    rows = db.query(TennisFanVote).filter(TennisFanVote.voter_id == caller.id, TennisFanVote.start >= since).all()
    return {"picks": {v.espn: v.pick_name for v in rows}}


@router.post("/fans", response_model=dict)
def fan_vote(body: FanVoteIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Picks (or changes the pick of) who wins a match that hasn't started."""
    import tennis_live
    m = next((x for x in tennis_live.matches(db, body.tour)["matches"] if x["espn"] == body.espn), None)
    start = None
    if m and m.get("start"):
        start = datetime.fromisoformat(m["start"].replace("Z", "+00:00"))
    if not m or m["state"] != "upcoming" or not start or start <= datetime.now(timezone.utc):
        raise HTTPException(409, "Voting closed - the match has started")
    names = [p["name"] for p in m["players"]]
    pick = kb.norm(body.pick)
    if pick not in [kb.norm(n) for n in names]:
        raise HTTPException(400, "Pick one of the two players")
    v = db.query(TennisFanVote).filter_by(espn=body.espn, voter_id=caller.id).first()
    if not v:
        v = TennisFanVote(espn=body.espn, voter_id=caller.id)
        db.add(v)
    v.tour, v.pair, v.start = m["tour"], _pair(*names), start
    v.pick, v.pick_name = pick, next(n for n in names if kb.norm(n) == pick)
    db.commit()
    return fans(m["tour"], names[0], names[1], m["start"], db, caller)


@router.get("/h2h", response_model=dict)
def h2h(tour: str, a: int, b: int, db: Session = Depends(get_db), _: User = Depends(owner)):
    """Every meeting between two players, newest first."""
    rows = db.execute(text(f"SELECT {COLS} FROM tennis_matches WHERE tour = :t AND "
                           f"((winner_id = :a AND loser_id = :b) OR (winner_id = :b AND loser_id = :a)) "
                           f"ORDER BY play_date DESC"), {"t": tour.upper(), "a": a, "b": b}).mappings().all()
    return {"a_wins": sum(1 for r in rows if r["winner_id"] == a), "b_wins": sum(1 for r in rows if r["winner_id"] == b),
            "matches": [_match(r) for r in rows]}

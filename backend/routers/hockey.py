"""Field hockey in the sports section: FIH live scores, tournaments and
results, standings, stats, head-to-heads and world rankings (data: hockey.py).

For the same people as tennis and badminton (routers.tennis.owner).
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

import hockey as fih
from database import get_db
from models import HockeyMatch, User
from routers.tennis import owner

router = APIRouter(prefix="/hockey", tags=["hockey"])


def _fih(what: str, fn, *args):
    try:
        return fn(*args)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"FIH's {what} didn't answer: {type(e).__name__}")


@router.get("/live", response_model=dict)
def live(_: User = Depends(owner)):
    return _fih("live scores", fih.live)


@router.get("/events", response_model=dict)
def events(status: str = "r", page: int = 1, _: User = Depends(owner)):
    if status not in ("r", "l,u"):
        raise HTTPException(400, "status is r or l,u")
    return _fih("tournaments", fih.events, status, max(1, page), 20)


@router.get("/event/{series_id}", response_model=dict)
def event(series_id: int, _: User = Depends(owner)):
    """One tournament whole: its matches, the table and its leaders."""
    e = _fih("tournament", fih.event, series_id)
    if e is None:
        raise HTTPException(404, "No such tournament")
    return {"event": e, "matches": _fih("fixtures", fih.matches, series_id),
            "standings": _fih("standings", fih.standings, series_id)}


@router.get("/stats/{series_id}", response_model=dict)
def stats(series_id: int, _: User = Depends(owner)):
    return _fih("stats", fih.stats, series_id)


@router.get("/h2h/{match_id}", response_model=dict)
def h2h(match_id: int, _: User = Depends(owner)):
    return _fih("head-to-head", fih.h2h, match_id)


@router.get("/rankings", response_model=dict)
def rankings(gender: str = "m", _: User = Depends(owner)):
    if gender not in ("m", "f"):
        raise HTTPException(400, "gender is m or f")
    return _fih("rankings", fih.rankings, gender)


def _form(db: Session, team_id: int | None, before, series: list[dict], n: int = 5) -> list[dict]:
    """A team's last n results before a match, newest first: this tournament's
    finished matches, then the stored history (hockey_matches) behind them."""
    if not team_id:
        return []
    out, seen = [], set()
    for m in sorted(series, key=lambda x: x.get("start") or "", reverse=True):
        if m["state"] != "finished" or team_id not in (m["home"]["id"], m["away"]["id"]):
            continue
        if before and (m.get("start") or "") >= before:
            continue
        home = m["home"]["id"] == team_id
        me, op = (m["home"], m["away"]) if home else (m["away"], m["home"])
        out.append({"id": m["id"], "day": m.get("day"), "series": m.get("series"), "opp": op["name"], "opp_code": op.get("code"),
                    "gf": me["goals"], "ga": op["goals"], "so": [me.get("so"), op.get("so")] if me.get("so") is not None else None,
                    "res": "W" if m["winner"] == (1 if home else 2) else "L" if m["winner"] else "D"})
        seen.add(m["id"])
    if len(out) < n:
        q = (db.query(HockeyMatch).filter(or_(HockeyMatch.home_id == team_id, HockeyMatch.away_id == team_id),
                                          HockeyMatch.home_goals.isnot(None))
             .order_by(HockeyMatch.day.desc(), HockeyMatch.id.desc()).limit(n * 3))
        for r in q:
            if r.id in seen or len(out) >= n:
                continue
            home = r.home_id == team_id
            gf, ga = (r.home_goals, r.away_goals) if home else (r.away_goals, r.home_goals)
            sf, sa = (r.home_so, r.away_so) if home else (r.away_so, r.home_so)
            res = "W" if gf > ga or (gf == ga and sf is not None and sa is not None and sf > sa) else \
                  "L" if gf < ga or (gf == ga and sf is not None and sa is not None and sf < sa) else "D"
            out.append({"id": r.id, "day": r.day.isoformat() if r.day else None, "series": r.series,
                        "opp": r.away if home else r.home, "opp_code": None, "gf": gf, "ga": ga,
                        "so": [sf, sa] if sf is not None else None, "res": res})
    return out[:n]


@router.get("/match/{series_id}/{match_id}", response_model=dict)
def match(series_id: int, match_id: int, db: Session = Depends(get_db), _: User = Depends(owner)):
    """One match whole: the match, its tournament and table, the two teams'
    head-to-head and recent form, and our model's price."""
    games = _fih("fixtures", fih.matches, series_id)
    m = next((g for g in games if g["id"] == match_id), None)
    if m is None:
        raise HTTPException(404, "No such match")
    try:
        import hockey_model as hm
        model = hm.for_match(m)
    except Exception:
        model = None
    try:
        h2h = fih.h2h(match_id) if m["home"]["id"] and m["away"]["id"] else {"teams": [], "matches": []}
    except Exception:
        h2h = {"teams": [], "matches": []}
    try:
        table = fih.standings(series_id)
    except Exception:
        table = []
    return {"match": m, "event": fih.event(series_id), "standings": table, "h2h": h2h, "model": model,
            "form": [_form(db, m["home"]["id"], m.get("start"), games), _form(db, m["away"]["id"], m.get("start"), games)]}

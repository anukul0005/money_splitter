"""Cricket in the sports section: ESPN live scores and fixtures, scorecards,
ball-by-ball, squads and player profiles (data: cricket.py).

For the same people as the other sports (routers.tennis.owner)."""
from __future__ import annotations

import re

from fastapi import APIRouter, Depends, HTTPException

import cricket as espn
from models import User
from routers.tennis import owner

router = APIRouter(prefix="/cricket", tags=["cricket"])


def _espn(what: str, fn, *args):
    try:
        return fn(*args)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"ESPN's {what} didn't answer: {type(e).__name__}")


def _id(v: str) -> str:
    if not re.fullmatch(r"\d{1,10}", v or ""):
        raise HTTPException(400, "Bad id")
    return v



@router.get("/upcoming", response_model=dict)
def upcoming(_: User = Depends(owner)):
    """Series and tournaments still to start (ESPN's fixtures, then a web search for what's further out)."""
    import cricket_upcoming
    return {"upcoming": cricket_upcoming.upcoming()}

@router.get("/live", response_model=dict)
def live(everything: bool = False, _: User = Depends(owner)):
    import swr
    espn.touch()
    return _espn("live scores", lambda: swr.get(f"cricket-live:{everything}", 15, lambda: espn.live(everything)))


@router.get("/match/{league}/{event}", response_model=dict)
def match(league: str, event: str, _: User = Depends(owner)):
    import swr
    league, event = _id(league), _id(event)
    return _espn("scorecard", lambda: swr.get(f"cricket-match:{event}", 15, lambda: espn.match(league, event)))


@router.get("/player/{pid}", response_model=dict)
def player(pid: str, _: User = Depends(owner)):
    import swr
    pid = _id(pid)
    return _espn("player page", lambda: swr.get(f"cricket-player:{pid}", 120, lambda: espn.player(pid)))


# ── History (Cricsheet, stored: cricsheet.py) ───────────────────────────────

from datetime import date as _date

from sqlalchemy.orm import Session

import cricsheet as cs
from database import get_db

_FMT = (("T20I", "T20I"), ("Test", "Test"), ("ODI", "ODI"), ("T20", "T20"), ("First-class", "FC"), ("List A", "LA"))


def _kind(m: dict) -> tuple[str | None, str]:
    """ESPN's format card -> Cricsheet's format; and men's or women's."""
    card = m.get("format") or ""
    fmt = next((v for k, v in _FMT if k in card), None)
    women = "Women" in card or any((t.get("name") or "").endswith(" Women") for t in m.get("teams") or [])
    return fmt, ("F" if women else "M")


def _plain(name: str) -> str:
    return re.sub(r"\s+Women$", "", name or "").strip()


@router.get("/match/{league}/{event}/h2h", response_model=dict)
def match_h2h(league: str, event: str, db: Session = Depends(get_db), _: User = Depends(owner)):
    """The two sides' past meetings in this format, and each side's last ten."""
    m = _espn("scorecard", espn.match, _id(league), _id(event))
    fmt, gender = _kind(m)
    names = [_plain(t.get("name")) for t in m.get("teams") or []]
    if not fmt or len(names) != 2:
        return {"available": False, "format": fmt}
    out = cs.h2h(db, names[0], names[1], gender, fmt)
    out["form"] = {n: cs.team_form(db, n, gender, fmt) for n in names}
    out["available"] = True
    return out


@router.get("/player/{pid}/career", response_model=dict)
def player_career(pid: str, db: Session = Depends(get_db), _: User = Depends(owner)):
    """Careers by format from Cricsheet: pid an ESPN (cricinfo) id, or cs-<Cricsheet id>."""
    if pid.startswith("cs-") and re.fullmatch(r"cs-[0-9a-f]{8}", pid):
        person = pid[3:]
    else:
        person = cs.person_for(db, _id(pid))
    if not person:
        return {"person": None, "formats": [], "recent": []}
    return cs.career(db, person)


@router.get("/records", response_model=dict)
def records(format: str = "Test", gender: str = "M", since: int = 2015, league: str | None = None,
            db: Session = Depends(get_db), _: User = Depends(owner)):
    if format not in cs.FORMATS or gender not in ("M", "F") or not (1870 <= since <= _date.today().year):
        raise HTTPException(400, "Bad filter")
    if league and league not in cs.LEAGUES:
        raise HTTPException(400, "Bad league")
    return cs.records(db, format, gender, since, league)


@router.get("/search", response_model=list)
def search(q: str, db: Session = Depends(get_db), _: User = Depends(owner)):
    if len(q.strip()) < 3:
        return []
    return cs.search(db, q[:40])


@router.get("/history", response_model=dict)
def history(db: Session = Depends(get_db), _: User = Depends(owner)):
    """What's on file, and how the Cricsheet read is going."""
    return {**cs.counts(db), "leagues": cs.LEAGUES}


@router.get("/ping", response_model=dict)
def ping():
    """No sign-in, no personal data: whether ESPN's scores and Cricsheet's
    history answer on the server, for checking from outside."""
    import time as _t
    import traceback
    out = {}
    t = _t.time()
    try:
        d = espn.live()
        out["live"] = {"ok": True, "leagues": len(d["leagues"]), "matches": sum(len(l["matches"]) for l in d["leagues"])}
    except Exception as e:
        out["live"] = {"ok": False, "error": f"{type(e).__name__}: {e}"[:300], "where": traceback.format_exc()[-600:]}
    out["live"]["seconds"] = round(_t.time() - t, 2)
    out["history"] = dict(cs.status)
    import cricket_upcoming
    import tennis_upcoming
    out["tennis_upcoming"] = dict(tennis_upcoming.status)
    out["cricket_upcoming"] = {k: {"rows": len(cricket_upcoming._held(k)), "status": cricket_upcoming.status.get(k)}
                               for k in (cricket_upcoming.ESPN_KEY, cricket_upcoming.WEB_KEY)}
    return out

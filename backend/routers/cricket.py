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


@router.get("/live", response_model=dict)
def live(_: User = Depends(owner)):
    espn.touch()
    return _espn("live scores", espn.live)


@router.get("/match/{league}/{event}", response_model=dict)
def match(league: str, event: str, _: User = Depends(owner)):
    return _espn("scorecard", espn.match, _id(league), _id(event))


@router.get("/player/{pid}", response_model=dict)
def player(pid: str, _: User = Depends(owner)):
    return _espn("player page", espn.player, _id(pid))

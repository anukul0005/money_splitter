"""The 1xbet account page (/1x): the balance as the person writes it down,
and how much they want it to grow each day and each month.

Every balance written is kept, with its time. A day's or a month's growth is
the latest balance against the one it started with - the last balance
written before that day (or month) began, else the first one written in it.
A target is in rupees, or a percent of that starting balance. Owner only,
like My bets.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from database import get_db
from models import OnexBalance, OnexTarget, User
from routers.tennis import bettor as owner

router = APIRouter(prefix="/onex", tags=["onex"])

IST = timezone(timedelta(hours=5, minutes=30))


class BalanceIn(BaseModel):
    amount: float
    note: str | None = None
    on: str | None = None          # YYYY-MM-DD: the balance as it closed that day; none = right now


class TargetIn(BaseModel):
    daily: float | None = None
    daily_unit: str = "inr"
    monthly: float | None = None
    monthly_unit: str = "inr"


def _ist(dt: datetime) -> datetime:
    return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).astimezone(IST)


def _start(rows: list, since: datetime) -> float | None:
    """The balance a period began with: the last one written before it, else
    the first written in it."""
    before = [r for r in rows if _ist(r.at) < since]
    if before:
        return before[-1].amount
    inside = [r for r in rows if _ist(r.at) >= since]
    return inside[0].amount if inside else None


def _goal(target: float | None, unit: str, start: float | None) -> float | None:
    if target is None or start is None:
        return None
    return round(start * target / 100, 2) if unit == "pct" else target


def _pct(change: float | None, base: float | None) -> float | None:
    return round(change / base * 100, 2) if change is not None and base else None


# Where the balance gets to at the targets, months from now
HORIZONS = [(3, "3 months"), (6, "6 months"), (9, "9 months"), (12, "1 year"), (24, "2 years")]
DAYS_A_MONTH = 30.44


def _projections(current: float | None, t: dict) -> list[dict]:
    """The balance n months on, hitting the monthly target every month (the
    daily one every day when there's no monthly): % targets compound, rupee
    ones add up."""
    if current is None or (t["monthly"] is None and t["daily"] is None):
        return []
    out = []
    for n, label in HORIZONS:
        if t["monthly"] is not None:
            v = (current * (1 + t["monthly"] / 100) ** n if t["monthly_unit"] == "pct"
                 else current + t["monthly"] * n)
        else:
            days = round(DAYS_A_MONTH * n)
            v = (current * (1 + t["daily"] / 100) ** days if t["daily_unit"] == "pct"
                 else current + t["daily"] * days)
        out.append({"months": n, "label": label, "balance": round(v, 2), "pct": _pct(v - current, current)})
    return out


def _view(db: Session, user: User) -> dict:
    rows = db.query(OnexBalance).filter(OnexBalance.user_id == user.id).order_by(OnexBalance.at, OnexBalance.id).all()
    tg = db.get(OnexTarget, user.id)
    now = datetime.now(IST)
    day0 = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month0 = day0.replace(day=1)
    current = rows[-1].amount if rows else None
    t = {"daily": tg.daily if tg else None, "daily_unit": tg.daily_unit if tg else "inr",
         "monthly": tg.monthly if tg else None, "monthly_unit": tg.monthly_unit if tg else "inr"}

    def period(since, target, unit):
        start = _start(rows, since)
        goal = _goal(target, unit, start)
        gained = round(current - start, 2) if current is not None and start is not None else None
        return {"start": start, "gained": gained, "goal": goal, "pct": _pct(gained, start),
                "goal_pct": _pct(goal, start),
                "target_balance": round(start + goal, 2) if goal is not None else None}

    # Day by day, newest first: each day's closing balance and its change
    days: list[dict] = []
    by_day: dict[str, OnexBalance] = {}
    for r in rows:
        by_day[_ist(r.at).date().isoformat()] = r          # the day's last entry
    prev = None
    for d in sorted(by_day):
        close = by_day[d].amount
        opening = prev if prev is not None else next(r.amount for r in rows if _ist(r.at).date().isoformat() == d)
        days.append({"day": d, "close": close, "change": round(close - opening, 2),
                     "pct": _pct(close - opening, opening),
                     "goal": _goal(t["daily"], t["daily_unit"], opening)})
        prev = close
    days.reverse()

    # What the month ends at if every remaining day hits the daily target
    last_day = (month0.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    left = (last_day.date() - now.date()).days
    projected = None
    if current is not None and t["daily"] is not None:
        projected = current * (1 + t["daily"] / 100) ** left if t["daily_unit"] == "pct" else current + t["daily"] * left
        projected = round(projected, 2)

    return {"current": current, "updated_at": rows[-1].at.isoformat() if rows else None,
            "targets": t, "today": period(day0, t["daily"], t["daily_unit"]),
            "month": {**period(month0, t["monthly"], t["monthly_unit"]), "name": now.strftime("%B"),
                      "days_left": left, "projected": projected,
                      "projected_pct": _pct(projected - _start(rows, month0), _start(rows, month0))
                      if projected is not None and _start(rows, month0) else None},
            "projections": _projections(current, t),
            "days": days[:400],
            "entries": [{"id": r.id, "amount": r.amount, "note": r.note, "at": r.at.isoformat()} for r in reversed(rows[-50:])]}


@router.get("", response_model=dict)
def view(db: Session = Depends(get_db), caller: User = Depends(owner)):
    return _view(db, caller)


@router.post("/balance", response_model=dict, status_code=201)
def add_balance(payload: BalanceIn, db: Session = Depends(get_db), caller: User = Depends(owner)):
    if payload.amount < 0 or payload.amount > 1e9:
        raise HTTPException(400, "Enter the balance in rupees")
    at = datetime.now(timezone.utc)
    if payload.on:
        try:
            day = date.fromisoformat(payload.on[:10])
        except ValueError:
            raise HTTPException(400, "Pick a date")
        today = datetime.now(IST).date()
        if day > today:
            raise HTTPException(400, "That date hasn't come yet")
        if day < date(2015, 1, 1):
            raise HTTPException(400, "Pick a later date")
        if day < today:
            # a past day: its closing balance, after anything already written that day
            at = datetime(day.year, day.month, day.day, 23, 59, tzinfo=IST).astimezone(timezone.utc)
    db.add(OnexBalance(user_id=caller.id, amount=round(payload.amount, 2),
                       note=(payload.note or "").strip()[:200] or None, at=at))
    db.commit()
    return _view(db, caller)


@router.delete("/balance/{entry_id}", response_model=dict)
def delete_balance(entry_id: int, db: Session = Depends(get_db), caller: User = Depends(owner)):
    r = db.get(OnexBalance, entry_id)
    if not r or r.user_id != caller.id:
        raise HTTPException(404, "No such entry")
    db.delete(r)
    db.commit()
    return _view(db, caller)


@router.put("/targets", response_model=dict)
def set_targets(payload: TargetIn, db: Session = Depends(get_db), caller: User = Depends(owner)):
    for v, u in ((payload.daily, payload.daily_unit), (payload.monthly, payload.monthly_unit)):
        if u not in ("inr", "pct") or (v is not None and not (0 <= v <= (1000 if u == "pct" else 1e9))):
            raise HTTPException(400, "Enter a target in rupees or a percent")
    tg = db.get(OnexTarget, caller.id) or OnexTarget(user_id=caller.id)
    tg.daily, tg.daily_unit, tg.monthly, tg.monthly_unit = payload.daily, payload.daily_unit, payload.monthly, payload.monthly_unit
    db.add(tg)
    db.commit()
    return _view(db, caller)

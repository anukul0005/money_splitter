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
from models import OnexBalance, OnexTarget, OnexTargetStep, User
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
    if target is None or start is None or (unit == "pct" and start <= 0):
        return None             # a percent of a zero or negative balance means nothing
    return round(start * target / 100, 2) if unit == "pct" else target


def _pct(change: float | None, base: float | None) -> float | None:
    return round(change / base * 100, 2) if change is not None and base and base > 0 else None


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


def _steps(db: Session, user: User, rows: list) -> list:
    """The target steps, oldest first. Targets set before steps were kept are
    the first step, from the first balance written (or when they were set)."""
    steps = db.query(OnexTargetStep).filter(OnexTargetStep.user_id == user.id).order_by(OnexTargetStep.from_day, OnexTargetStep.id).all()
    if not steps:
        tg = db.get(OnexTarget, user.id)
        if tg is not None and (tg.daily is not None or tg.monthly is not None):
            first = _ist(rows[0].at).date().isoformat() if rows else \
                (_ist(tg.updated_at).date().isoformat() if tg.updated_at else datetime.now(IST).date().isoformat())
            steps = [OnexTargetStep(user_id=user.id, from_day=first, daily=tg.daily, daily_unit=tg.daily_unit,
                                    monthly=tg.monthly, monthly_unit=tg.monthly_unit)]
    return steps


def _step_on(steps: list, day: str):
    """The step in force on `day` (YYYY-MM-DD): the latest begun by then; None before the first."""
    got = None
    for st in steps:
        if st.from_day <= day:
            got = st
    return got


def _history(steps: list, days_asc: list, rows: list, now: datetime) -> list:
    """Each step, newest first: its targets, its days, and the growth made
    under it - start and end balance, the change, and the days the daily
    target was hit."""
    out = []
    today = now.date().isoformat()
    for k, st in enumerate(steps):
        to = (date.fromisoformat(steps[k + 1].from_day) - timedelta(days=1)).isoformat() if k + 1 < len(steps) else today
        if to < st.from_day:
            continue
        inside = [d for d in days_asc if st.from_day <= d["day"] <= to]
        start = _start(rows, datetime.fromisoformat(st.from_day).replace(tzinfo=IST))
        ends = [r for r in rows if _ist(r.at).date().isoformat() <= to]
        end = ends[-1].amount if ends else None
        gained = round(end - start, 2) if start is not None and end is not None else None
        n_days = (date.fromisoformat(to) - date.fromisoformat(st.from_day)).days + 1
        hit = sum(1 for d in inside if d["goal"] is not None and d["change"] >= d["goal"] - 0.005)
        out.append({"from": st.from_day, "to": to, "current": k + 1 == len(steps),
                    "daily": st.daily, "daily_unit": st.daily_unit, "monthly": st.monthly, "monthly_unit": st.monthly_unit,
                    "days": n_days, "logged_days": len(inside), "hit_days": hit,
                    "start": start, "end": end, "gained": gained, "pct": _pct(gained, start),
                    "per_day": round(gained / n_days, 2) if gained is not None and n_days else None})
    return list(reversed(out))


def _day_rate(st, day: date):
    """The growth one day should bring under step `st`: ("pct", %) or ("inr", ₹).
    The daily target; with only a monthly one, its share of that month's days."""
    if st is None:
        return None
    if st.daily is not None:
        return (st.daily_unit, st.daily)
    if st.monthly is not None:
        n = ((day.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)).day
        if st.monthly_unit == "pct":
            return ("pct", ((1 + st.monthly / 100) ** (1 / n) - 1) * 100)
        return ("inr", st.monthly / n)
    return None


def _expected(steps: list, rows: list, since: str, today: date, current: float | None) -> dict | None:
    """Where the balance should be at the end of today had every day from
    `since` hit the target in force that day (a % compounds, ₹ adds up) -
    against where it is."""
    start = _start(rows, datetime.fromisoformat(since).replace(tzinfo=IST))
    if start is None or current is None:
        return None
    v, d, n = start, date.fromisoformat(since), 0
    while d <= today:
        r = _day_rate(_step_on(steps, d.isoformat()), d)
        if r is not None:
            if r[0] == "pct":
                if v <= 0:
                    return None          # a percent of nothing
                v *= 1 + r[1] / 100
            else:
                v += r[1]
            n += 1
        d += timedelta(days=1)
    if n == 0:
        return None
    return {"from": since, "start": start, "days": n, "expected": round(v, 2),
            "gain": round(v - start, 2), "diff": round(current - v, 2)}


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

    steps = _steps(db, user, rows)

    # Day by day, newest first: each day's closing balance and its change,
    # judged by the daily target in force that day
    days: list[dict] = []
    by_day: dict[str, OnexBalance] = {}
    for r in rows:
        by_day[_ist(r.at).date().isoformat()] = r          # the day's last entry
    prev = None
    for d in sorted(by_day):
        close = by_day[d].amount
        opening = prev if prev is not None else next(r.amount for r in rows if _ist(r.at).date().isoformat() == d)
        st = _step_on(steps, d)
        dt, du = (st.daily, st.daily_unit) if st is not None else (None, "inr")      # before any target
        days.append({"day": d, "close": close, "change": round(close - opening, 2),
                     "pct": _pct(close - opening, opening),
                     "goal": _goal(dt, du, opening)})
        prev = close
    history = _history(steps, days, rows, now)
    days.reverse()

    # What the month ends at if every remaining day hits the daily target
    last_day = (month0.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    left = (last_day.date() - now.date()).days
    projected = None
    if current is not None and t["daily"] is not None:
        projected = current * (1 + t["daily"] / 100) ** left if t["daily_unit"] == "pct" else current + t["daily"] * left
        projected = round(projected, 2)

    # Expected today: since this target began, since the 1st, since the first target
    expected = []
    if steps:
        today = now.date()
        for key, label, since in (("step", "Since this target began", steps[-1].from_day),
                                  ("month", f"Since 1 {now.strftime('%B')}", max(month0.date().isoformat(), steps[0].from_day)),
                                  ("all", "Since your first target", steps[0].from_day)):
            e = _expected(steps, rows, since, today, current)
            if e and not any(x["from"] == e["from"] for x in expected):
                expected.append({"key": key, "label": label, **e})

    return {"current": current, "updated_at": rows[-1].at.isoformat() if rows else None,
            "targets": t, "today": period(day0, t["daily"], t["daily_unit"]),
            "month": {**period(month0, t["monthly"], t["monthly_unit"]), "name": now.strftime("%B"),
                      "days_left": left, "projected": projected,
                      "projected_pct": _pct(projected - _start(rows, month0), _start(rows, month0))
                      if projected is not None and _start(rows, month0) else None},
            "projections": _projections(current, t),
            "expected": expected,
            "target_history": history,
            "days": days[:400],
            "entries": [{"id": r.id, "amount": r.amount, "note": r.note, "at": r.at.isoformat()} for r in reversed(rows[-50:])]}


@router.get("", response_model=dict)
def view(db: Session = Depends(get_db), caller: User = Depends(owner)):
    return _view(db, caller)


@router.post("/balance", response_model=dict, status_code=201)
def add_balance(payload: BalanceIn, db: Session = Depends(get_db), caller: User = Depends(owner)):
    if not -1e9 <= payload.amount <= 1e9:       # below zero allowed: a balance that's gone negative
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
    new = (payload.daily, payload.daily_unit, payload.monthly, payload.monthly_unit)
    if (tg.daily, tg.daily_unit, tg.monthly, tg.monthly_unit) != new:
        # A step: the old targets stay, with the days they ran; the new ones
        # count from today. Changed again the same day: today's step is redone.
        rows = db.query(OnexBalance).filter(OnexBalance.user_id == caller.id).order_by(OnexBalance.at, OnexBalance.id).all()
        steps = _steps(db, caller, rows)
        for st in steps:
            if st.id is None:            # the targets from before steps were kept
                db.add(st)
        today = datetime.now(IST).date().isoformat()
        if steps and steps[-1].from_day == today:
            st = steps[-1]
            st.daily, st.daily_unit, st.monthly, st.monthly_unit = new
        else:
            db.add(OnexTargetStep(user_id=caller.id, from_day=today, daily=new[0], daily_unit=new[1],
                                  monthly=new[2], monthly_unit=new[3]))
    tg.daily, tg.daily_unit, tg.monthly, tg.monthly_unit = new
    db.add(tg)
    db.commit()
    return _view(db, caller)

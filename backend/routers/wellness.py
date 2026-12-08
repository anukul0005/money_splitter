"""Water & alcohol: a daily water tracker with a goal from the usual
guidelines, and a counter of days since the last drink.

Only for people an admin has switched on (models.User.health_access, set in
users.py /admin/health-access) - and admins.

Water goal, in this order:
  - the user's own goal, if they set one;
  - 35 ml for each kg they weigh (the common clinical rule of thumb),
    rounded to the nearest 250 ml and kept between 1.5 and 4 L;
  - else 2.5 L - about what ICMR-NIN and EFSA suggest an adult drinks a day.

Days since alcohol: the latest of the days the user logged a drink and the
days of Alcohol expenses (category "Alcohol") they had a share of in any of
their groups - except days in a stretch they've said was dry (a bottle bought
for someone else, a ledger import). A day they log themselves always counts.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth import caller_groups, current_user
from database import get_db
from models import AlcoholDry, AlcoholLog, Expense, HealthProfile, User, WaterLog, WaterShare

router = APIRouter(prefix="/wellness", tags=["wellness"])

IST = timezone(timedelta(hours=5, minutes=30))
DEFAULT_GOAL = 2500
# 9:30 in the morning, then 3, 5 and 3 hours apart - nothing after 10:30 PM
# or before 7 AM (EARLIEST, LATEST), so none comes at night
DEFAULT_TIMES = ["09:30", "12:30", "17:30", "20:30"]
EARLIEST, LATEST = "07:00", "22:30"


def _awake(t: str) -> bool:
    return EARLIEST <= t <= LATEST


def _today() -> date:
    return datetime.now(IST).date()


def _allowed(caller: User) -> None:
    if not caller.has_health_access:
        raise HTTPException(403, "Water & alcohol isn't on for you - ask an admin")


def _day(s: str | None) -> date:
    """A day the user picked - today if none; never in the future."""
    if not s:
        return _today()
    try:
        d = date.fromisoformat(s[:10])
    except ValueError:
        raise HTTPException(400, "That's not a date")
    if d > _today():
        raise HTTPException(400, "That day hasn't come yet")
    return d


def _profile(db: Session, caller: User) -> HealthProfile:
    p = db.get(HealthProfile, caller.id)
    if p is None:
        p = HealthProfile(user_id=caller.id, glass_ml=250)
        db.add(p)
        db.flush()
    return p


def _goal(p: HealthProfile) -> tuple[int, str]:
    if p.goal_ml:
        return p.goal_ml, "your own goal"
    if p.weight_kg:
        g = round(p.weight_kg * 35 / 250) * 250
        g = max(1500, min(4000, g))
        return g, f"35 ml for each kg you weigh ({p.weight_kg:g} kg)"
    return DEFAULT_GOAL, "the usual guideline for an adult (ICMR-NIN, EFSA) - add your weight to make it yours"


# ── alcohol ─────────────────────────────────────────────────────────────────

def _in_split(e: Expense, name: str) -> bool:
    people = [p.strip().lower() for p in (e.participants or "").split(",") if p.strip()]
    return not people or name.lower() in people


def _drink_days(db: Session, caller: User) -> dict[str, str]:
    """day -> what says they drank that day (the expense, or "you logged it")."""
    out: dict[str, str] = {}
    dry = [(a, b) for a, b in db.query(AlcoholDry.start, AlcoholDry.end).filter(AlcoholDry.user_id == caller.id)]
    gids = {g.id: g.name for g in caller_groups(db, caller)}
    if gids:
        for e in db.query(Expense).filter(Expense.group_id.in_(list(gids)), Expense.category == "Alcohol"):
            d = (e.date or "")[:10]
            try:
                date.fromisoformat(d)
            except ValueError:
                continue
            if _in_split(e, caller.name) and not any(a <= d <= b for a, b in dry):
                out.setdefault(d, f"{e.title or 'Alcohol'} · {gids[e.group_id]}")
    for (d,) in db.query(AlcoholLog.day).filter(AlcoholLog.user_id == caller.id):
        out[d] = "you logged it"
    return out


def _year_dry(days: dict, today: date) -> dict:
    """This year so far (1 Jan to today): the days without a drink, the
    stretches they make (a run of dry days between drinks - the one before
    the year's first drink and the one running now count too), and the
    average stretch, which is what "how long do I usually go" means."""
    start = date(today.year, 1, 1)
    total = (today - start).days + 1
    drank = sorted(d for d in days if start.isoformat() <= d <= today.isoformat())
    runs, cur = [], 0
    for i in range(total):
        if (start + timedelta(days=i)).isoformat() in days:
            if cur:
                runs.append(cur)
            cur = 0
        else:
            cur += 1
    if cur:
        runs.append(cur)
    dry_days = total - len(drank)
    return {"since": start.isoformat(), "days": total, "drink_days": len(drank), "dry_days": dry_days,
            "stretches": len(runs), "avg_stretch": round(dry_days / len(runs), 1) if runs else None,
            "dry_per_week": round(dry_days / total * 7, 1) if total else None,
            "dry_pct": round(dry_days / total * 100) if total else None}


def _alcohol(db: Session, caller: User) -> dict:
    today = _today()
    days = {d: w for d, w in _drink_days(db, caller).items() if d <= today.isoformat()}
    dry = [{"id": r.id, "start": r.start, "end": r.end}
           for r in db.query(AlcoholDry).filter(AlcoholDry.user_id == caller.id).order_by(AlcoholDry.start.desc())]
    if not days:
        return {"dry": dry, "last_day": None, "days_since": None, "what": None, "longest_dry": None, "year": _year_dry({}, today),
                "weeks": _weeks({}, today),
                "recent": [], "logged_today": False}
    ordered = sorted(days)
    last = ordered[-1]
    since = (today - date.fromisoformat(last)).days
    # the longest run of days without a drink in the last year (today's run included)
    year_ago = (today - timedelta(days=365)).isoformat()
    marks = [d for d in ordered if d >= year_ago]
    longest = since
    for a, b in zip(marks, marks[1:]):
        longest = max(longest, (date.fromisoformat(b) - date.fromisoformat(a)).days - 1)
    logged = {d for (d,) in db.query(AlcoholLog.day).filter(AlcoholLog.user_id == caller.id)}
    return {"dry": dry, "last_day": last, "days_since": since, "what": days[last], "longest_dry": longest,
            "year": _year_dry(days, today),
            "weeks": _weeks(days, today),
            "recent": [{"day": d, "what": days[d], "logged": d in logged} for d in reversed(ordered[-12:])],
            "logged_today": today.isoformat() in logged}


def _weeks(days: dict, today: date) -> list[dict]:
    """Days with a drink in each of the last 12 weeks (Monday to Sunday)."""
    monday = today - timedelta(days=today.weekday())
    out = []
    for i in range(11, -1, -1):
        start = monday - timedelta(weeks=i)
        n = sum(1 for k in range(7) if (start + timedelta(days=k)).isoformat() in days)
        out.append({"week": start.isoformat(), "days": n})
    return out


# ── the page ─────────────────────────────────────────────────────────────────

def _times(p: HealthProfile) -> list[str]:
    return [t for t in (p.reminder_times or ",".join(DEFAULT_TIMES)).split(",") if t and _awake(t)] or DEFAULT_TIMES


def _summary(db: Session, caller: User, sel: date | None = None) -> dict:
    p = _profile(db, caller)
    goal, basis = _goal(p)
    today = _today()
    start = today - timedelta(days=29)
    per_day: dict[str, int] = {}
    for d, ml in db.query(WaterLog.day, WaterLog.ml).filter(WaterLog.user_id == caller.id,
                                                            WaterLog.day >= start.isoformat()):
        per_day[d] = per_day.get(d, 0) + ml
    days = [{"day": (start + timedelta(days=i)).isoformat(),
             "ml": per_day.get((start + timedelta(days=i)).isoformat(), 0)} for i in range(30)]
    entries = (db.query(WaterLog).filter(WaterLog.user_id == caller.id, WaterLog.day == today.isoformat())
               .order_by(WaterLog.id).all())
    # days in a row the goal was met - today counts once it's met, and
    # doesn't break the run before then
    streak = 0
    for d in reversed(days[:-1] if days[-1]["ml"] < goal else days):
        if d["ml"] >= goal:
            streak += 1
        else:
            break
    last7 = [d["ml"] for d in days[-8:-1]]
    tracked = [d["ml"] for d in days if d["ml"] > 0]
    sel = sel or today
    sel_rows = (db.query(WaterLog).filter(WaterLog.user_id == caller.id, WaterLog.day == sel.isoformat())
                .order_by(WaterLog.id).all())
    db.commit()
    return {
        "sel": {"day": sel.isoformat(), "ml": sum(e.ml for e in sel_rows),
                "entries": [{"id": e.id, "ml": e.ml, "at": e.created_at} for e in sel_rows]},
        "reminders": bool(p.reminders), "reminder_times": _times(p), "all_times": DEFAULT_TIMES,
        "today": today.isoformat(),
        "goal_ml": goal, "goal_basis": basis,
        "weight_kg": p.weight_kg, "own_goal_ml": p.goal_ml, "glass_ml": p.glass_ml or 250,
        "today_ml": per_day.get(today.isoformat(), 0),
        "entries": [{"id": e.id, "ml": e.ml, "at": e.created_at} for e in entries],
        "days": days,
        "streak": streak,
        "avg7_ml": round(sum(last7) / 7) if last7 else 0,
        "met_days": sum(1 for d in days if d["ml"] >= goal),
        "tracked_days": len(tracked),
        "alcohol": _alcohol(db, caller),
    }


@router.get("", response_model=dict)
def summary(day: str | None = None, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    _allowed(caller)
    return _summary(db, caller, _day(day))


class WaterIn(BaseModel):
    ml: int
    day: str | None = None


@router.post("/water", response_model=dict)
def add_water(payload: WaterIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    _allowed(caller)
    if not 10 <= payload.ml <= 3000:
        raise HTTPException(400, "Between 10 ml and 3 L at a time")
    d = _day(payload.day)
    db.add(WaterLog(user_id=caller.id, day=d.isoformat(), ml=payload.ml))
    db.commit()
    return _summary(db, caller, d)


@router.delete("/water/last", response_model=dict)
def undo_water(day: str | None = None, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Takes back the last glass added that day (today by default)."""
    _allowed(caller)
    row = (db.query(WaterLog).filter(WaterLog.user_id == caller.id, WaterLog.day == _day(day).isoformat())
           .order_by(WaterLog.id.desc()).first())
    if row is None:
        raise HTTPException(400, "Nothing to take back for that day")
    db.delete(row)
    db.commit()
    return _summary(db, caller, _day(day))


class DayTotalIn(BaseModel):
    day: str
    ml: int


@router.put("/water/day", response_model=dict)
def set_day_total(payload: DayTotalIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """A past day filled in as one total - replaces whatever was logged that day."""
    _allowed(caller)
    if not 0 <= payload.ml <= 10000:
        raise HTTPException(400, "Between 0 and 10 L for a day")
    d = _day(payload.day)
    db.query(WaterLog).filter(WaterLog.user_id == caller.id, WaterLog.day == d.isoformat()).delete()
    if payload.ml:
        db.add(WaterLog(user_id=caller.id, day=d.isoformat(), ml=payload.ml))
    db.commit()
    return _summary(db, caller, d)


class ProfileIn(BaseModel):
    weight_kg: float | None = None
    goal_ml: int | None = None
    glass_ml: int | None = None


@router.put("/profile", response_model=dict)
def set_profile(payload: ProfileIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    _allowed(caller)
    if payload.weight_kg is not None and not (20 <= payload.weight_kg <= 300):
        raise HTTPException(400, "Weight should be between 20 and 300 kg")
    if payload.goal_ml is not None and not (500 <= payload.goal_ml <= 6000):
        raise HTTPException(400, "A goal between 0.5 and 6 L")
    if payload.glass_ml is not None and not (50 <= payload.glass_ml <= 2000):
        raise HTTPException(400, "A glass between 50 ml and 2 L")
    p = _profile(db, caller)
    p.weight_kg = payload.weight_kg
    p.goal_ml = payload.goal_ml
    if payload.glass_ml:
        p.glass_ml = payload.glass_ml
    db.commit()
    return _summary(db, caller)


class DrinkIn(BaseModel):
    day: str | None = None


@router.post("/alcohol", response_model=dict)
def log_drink(payload: DrinkIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    _allowed(caller)
    d = _day(payload.day).isoformat()
    if not db.query(AlcoholLog.id).filter(AlcoholLog.user_id == caller.id, AlcoholLog.day == d).first():
        db.add(AlcoholLog(user_id=caller.id, day=d))
        db.commit()
    return _summary(db, caller)


@router.delete("/alcohol/{day}", response_model=dict)
def unlog_drink(day: str, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Removes a day the user logged (an Alcohol expense stays - edit that instead)."""
    _allowed(caller)
    row = db.query(AlcoholLog).filter(AlcoholLog.user_id == caller.id, AlcoholLog.day == day[:10]).first()
    if row is None:
        raise HTTPException(400, "You didn't log that day - it comes from an Alcohol expense")
    db.delete(row)
    db.commit()
    return _summary(db, caller)


class DryIn(BaseModel):
    start: str
    end: str | None = None


@router.post("/alcohol/dry", response_model=dict)
def add_dry(payload: DryIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """No drink from start to end (one day when end is left out): Alcohol
    expenses in it stop counting as drinking days."""
    _allowed(caller)
    a = _day(payload.start).isoformat()
    b = _day(payload.end or payload.start).isoformat()
    if b < a:
        a, b = b, a
    db.add(AlcoholDry(user_id=caller.id, start=a, end=b))
    db.commit()
    return _summary(db, caller)


@router.delete("/alcohol/dry/{dry_id}", response_model=dict)
def remove_dry(dry_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    _allowed(caller)
    row = db.get(AlcoholDry, dry_id)
    if row is None or row.user_id != caller.id:
        raise HTTPException(404, "No such stretch")
    db.delete(row)
    db.commit()
    return _summary(db, caller)


# ── reminders ────────────────────────────────────────────────────────────────

class RemindersIn(BaseModel):
    on: bool
    times: list[str] | None = None


@router.put("/reminders", response_model=dict)
def set_reminders(payload: RemindersIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    import re
    _allowed(caller)
    p = _profile(db, caller)
    p.reminders = payload.on
    if payload.times is not None:
        times = sorted({t for t in payload.times if re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", t) and _awake(t)})
        if payload.on and not times:
            raise HTTPException(400, "Pick at least one time")
        p.reminder_times = ",".join(times)
    db.commit()
    return _summary(db, caller)


def _L(ml: int) -> str:
    return f"{ml / 1000:.1f} L".replace(".0 L", " L") if ml >= 1000 else f"{ml} ml"


def _message(ml: int, goal: int, first: bool, late: bool, yesterday: int) -> str:
    left = max(0, goal - ml)
    if first:
        y = f" Yesterday: {_L(yesterday)}." if yesterday else " Nothing was logged yesterday - add it if you can."
        return f"Good morning - start with a glass of water.{y}"
    if late:
        return (f"Last one for today - {_L(ml)} of {_L(goal)} so far. Drink a glass and log anything you missed."
                if ml < goal else f"Goal met today ({_L(ml)}). Log anything you missed before the day ends.")
    if not ml:
        return f"Nothing logged yet today - drink a glass and log what you've had. Goal {_L(goal)}."
    if not left:
        return f"Goal met today ({_L(ml)}) - a glass now keeps it going."
    return f"Time for a glass - {_L(ml)} so far today, {_L(left)} to go."


# ── adding water from the reminder itself ───────────────────────────────────
# The notification's buttons (+1 glass, +500 ml) are pressed in the service
# worker, which holds no login - so the reminder carries a pass of its own,
# signed by the server, good only for adding water to that person's day.

def _water_sig(uid: int, day: str) -> str:
    import hmac
    from hashlib import sha256
    from auth import _secret
    return hmac.new(_secret(), f"water:{uid}:{day}".encode(), sha256).hexdigest()[:32]


def _water_buttons(uid: int, day: date, p) -> dict:
    glass = (p.glass_ml if p and getattr(p, "glass_ml", None) else None) or 250
    d = day.isoformat()
    return {"tag": "water", "water": {"token": f"{uid}.{d}.{_water_sig(uid, d)}",
                                      "amounts": [glass, 500] if glass != 500 else [250, 500]}}


class QuickWaterIn(BaseModel):
    token: str
    ml: int


@router.post("/water/quick", response_model=dict)
def quick_water(payload: QuickWaterIn, db: Session = Depends(get_db)):
    """A button on a water reminder: adds that much to the reminder's day.
    No login - the reminder's signed pass says whose day it is. Good for
    the day it was sent and the next (a late-night reminder pressed after
    midnight still lands)."""
    import hmac
    try:
        uid_s, d, sig = payload.token.split(".")
        uid = int(uid_s)
        day = date.fromisoformat(d)
    except ValueError:
        raise HTTPException(400, "That reminder can't add water")
    if not hmac.compare_digest(sig, _water_sig(uid, d)) or not timedelta(0) <= _today() - day <= timedelta(days=1):
        raise HTTPException(403, "That reminder has expired - open the app to add water")
    if not 10 <= payload.ml <= 3000:
        raise HTTPException(400, "Between 10 ml and 3 L at a time")
    u = db.get(User, uid)
    if u is None or not u.has_health_access:
        raise HTTPException(403, "Water & alcohol isn't on for you")
    db.add(WaterLog(user_id=uid, day=d, ml=payload.ml))
    db.commit()
    ml = sum(x for (x,) in db.query(WaterLog.ml).filter(WaterLog.user_id == uid, WaterLog.day == d))
    goal, _ = _goal(_profile(db, u))
    return {"added": payload.ml, "ml": ml, "goal_ml": goal}


def send_reminders(db: Session, now: datetime | None = None) -> int:
    """Pushes each due water reminder once: a time that came in the last 20
    minutes (the timer runs every 15) and wasn't sent yet."""
    import push
    if not push.available():
        return 0
    now = now or datetime.now(IST)
    sent = 0
    for p in db.query(HealthProfile).filter(HealthProfile.reminders.is_(True)).all():
        u = db.get(User, p.user_id)
        if u is None or not u.has_health_access:
            continue
        times = _times(p)
        for t in times:
            h, m = map(int, t.split(":"))
            slot = now.replace(hour=h, minute=m, second=0, microsecond=0)
            if not timedelta(0) <= now - slot < timedelta(minutes=20):
                continue
            key = f"{slot.date().isoformat()} {t}"
            if p.last_reminder == key:
                break
            if not _awake(t):
                continue
            late = t == max(times) and len(times) > 1
            day = slot.date()
            ml = sum(x for (x,) in db.query(WaterLog.ml).filter(WaterLog.user_id == u.id, WaterLog.day == day.isoformat()))
            y = sum(x for (x,) in db.query(WaterLog.ml).filter(
                WaterLog.user_id == u.id, WaterLog.day == (day - timedelta(days=1)).isoformat()))
            first = t == min(times)
            goal, _ = _goal(p)
            p.last_reminder = key
            db.commit()
            try:
                push.send_push_to_user(db, u.name, "Drink water", _message(ml, goal, first, late, y),
                                       url="/wellness?add=water", extra=_water_buttons(u.id, day, p))
                sent += 1
            except Exception as e:
                print(f"[wellness] push to {u.name} failed: {e}")
            break
    return sent


# ── comparing water with people who share theirs ────────────────────────────

def _water_stats(db: Session, u: User, days: int = 30) -> dict:
    p = db.get(HealthProfile, u.id)
    goal = _goal(p)[0] if p else DEFAULT_GOAL
    today = _today()
    start = today - timedelta(days=days - 1)
    per: dict[str, int] = {}
    for d, ml in db.query(WaterLog.day, WaterLog.ml).filter(WaterLog.user_id == u.id, WaterLog.day >= start.isoformat()):
        per[d] = per.get(d, 0) + ml
    series = [{"day": (start + timedelta(days=i)).isoformat(), "ml": per.get((start + timedelta(days=i)).isoformat(), 0)}
              for i in range(days)]
    last7 = [x["ml"] for x in series[-8:-1]]
    return {"name": u.name, "full_name": u.full_name, "goal_ml": goal, "today_ml": per.get(today.isoformat(), 0),
            "avg7_ml": round(sum(last7) / 7), "good_days": sum(1 for x in series if x["ml"] >= 2500),
            "logged_days": sum(1 for x in series if x["ml"] > 0), "days": series}


@router.get("/compare", response_model=dict)
def compare(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """You and everyone sharing their water with you; who you share yours
    with; and who you could share with (people who have Water & alcohol)."""
    _allowed(caller)
    theirs = [db.get(User, o) for (o,) in db.query(WaterShare.owner_id).filter(WaterShare.viewer_id == caller.id)]
    mine = {v for (v,) in db.query(WaterShare.viewer_id).filter(WaterShare.owner_id == caller.id)}
    people = [u for u in db.query(User).order_by(User.name) if u.id != caller.id and u.has_health_access]
    return {
        "me": _water_stats(db, caller),
        "others": [_water_stats(db, u) for u in theirs if u is not None and u.has_health_access],
        "people": [{"name": u.name, "full_name": u.full_name, "sharing_with_them": u.id in mine,
                    "they_share": any(t and t.id == u.id for t in theirs)} for u in people],
    }


class ShareIn(BaseModel):
    name: str
    on: bool


def share_water(db: Session, owner: User, viewer: User, on: bool) -> None:
    row = db.query(WaterShare).filter(WaterShare.owner_id == owner.id, WaterShare.viewer_id == viewer.id).first()
    if on and row is None:
        db.add(WaterShare(owner_id=owner.id, viewer_id=viewer.id))
        db.commit()
        try:
            import push
            push.send_push_to_user(db, viewer.name, "Water", f"{owner.full_name or owner.name} is sharing their water "
                                   "with you - compare on the Water page.", url="/wellness")
        except Exception as e:
            print(f"[wellness] share push failed: {e}")
    elif not on and row is not None:
        db.delete(row)
        db.commit()


@router.post("/share", response_model=dict)
def set_share(payload: ShareIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Let someone see your water days - or stop. Only your own water."""
    _allowed(caller)
    viewer = db.query(User).filter(User.name.ilike((payload.name or "").strip())).first()
    if viewer is None or viewer.id == caller.id:
        raise HTTPException(404, "No such person")
    if payload.on and not viewer.has_health_access:
        raise HTTPException(400, f"{viewer.name} doesn't have Water & alcohol")
    share_water(db, caller, viewer, payload.on)
    return compare(db, caller)

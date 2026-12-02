"""The monthly "sync your PhonePe / bank statements" reminder.

From the 1st of every month (IST) the person is reminded - a card on Home
and, from the daily cron, one push a day - until that month's sync is done.
It is done by importing any payment-app or bank statement that month
(routers/expenses.run_import calls record()), or by saying so on the card.

Only people who have imported a statement before are reminded: someone who
never uses statements has nothing to sync.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from auth import current_user
from database import get_db
from models import Expense, SyncReminder, User

router = APIRouter(prefix="/sync-reminder", tags=["sync-reminder"])

IST = timezone(timedelta(hours=5, minutes=30))


def this_month() -> str:
    return datetime.now(IST).strftime("%Y-%m")


def _last_month(month: str) -> str:
    y, m = map(int, month.split("-"))
    d = date(y, m, 1) - timedelta(days=1)
    return d.strftime("%B")


def record(db: Session, user_id: int, via: str | None) -> None:
    """This month's sync is done (not committed - the caller's commit takes it)."""
    row = db.get(SyncReminder, user_id) or SyncReminder(user_id=user_id)
    row.month, row.done_at, row.done_via = this_month(), datetime.now(timezone.utc), (via or "statement")[:60]
    db.add(row)


def _uses_statements(db: Session, user: User) -> bool:
    if db.get(SyncReminder, user.id):
        return True
    return db.query(Expense.id).filter(Expense.paid_by.ilike(user.name), Expense.txn_ref.isnot(None)).first() is not None


def pending(db: Session, user: User) -> bool:
    row = db.get(SyncReminder, user.id)
    if row and row.month == this_month() and row.done_at:
        return False
    return _uses_statements(db, user)


@router.get("", response_model=dict)
def status(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    row = db.get(SyncReminder, caller.id)
    month = this_month()
    return {"pending": pending(db, caller), "month": month, "for_month": _last_month(month),
            "last": {"month": row.month, "at": row.done_at.isoformat() if row.done_at else None,
                     "via": row.done_via} if row and row.done_at else None}


@router.post("/done", response_model=dict)
def mark_done(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    record(db, caller.id, "marked")
    db.commit()
    return status(db, caller)


def push_due(db: Session, today: date) -> list[str]:
    """Daily cron: one push to each person whose sync this month isn't done."""
    from push import send_push_to_user
    sent = []
    month = this_month()
    for user in db.query(User).all():
        try:
            if not pending(db, user):
                continue
            row = db.get(SyncReminder, user.id) or SyncReminder(user_id=user.id)
            if row.last_push == today.isoformat():
                continue
            late = today.day > 1
            send_push_to_user(
                db, user.name,
                "Still to do: sync your statements" if late else "New month - sync your statements",
                f"Upload your PhonePe and bank statements for {_last_month(month)} so the month's spending is complete.",
                "/add")
            row.last_push = today.isoformat()
            db.add(row)
            db.commit()
            sent.append(user.name)
        except Exception as e:  # one person's failure must not stop the rest
            db.rollback()
            print(f"[sync-reminder] {user.name}: {e!r}")
    return sent

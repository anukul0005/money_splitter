"""The "On me" page (/on-me): spends the person bears themselves, added by
hand or from a card bill's line, with a running total of what's still on
them. An entry paid off is marked paid and stays in the list, out of the
total. Each person sees only their own."""
from __future__ import annotations

import re
from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth import current_user
from database import get_db
from models import CreditCardStatement, OnMeEntry, User

router = APIRouter(prefix="/on-me", tags=["on-me"])


class EntryIn(BaseModel):
    title: str
    amount: float
    day: str | None = None            # YYYY-MM-DD; none = today
    note: str | None = None
    card_ref: str | None = None       # "bill:<id>:<line>" - from a card bill
    source: str | None = None


class EntryEdit(BaseModel):
    title: str | None = None
    amount: float | None = None
    day: str | None = None
    note: str | None = None
    paid: bool | None = None
    paid_on: str | None = None


def _day(v: str | None) -> str:
    if not v:
        return date.today().isoformat()
    try:
        return date.fromisoformat(v[:10]).isoformat()
    except ValueError:
        raise HTTPException(400, "Date must be YYYY-MM-DD")


def _out(e: OnMeEntry) -> dict:
    return {"id": e.id, "title": e.title, "amount": round(e.amount, 2), "day": e.day, "note": e.note,
            "card_ref": e.card_ref, "source": e.source, "paid_on": e.paid_on}


def _own(db: Session, entry_id: int, caller: User) -> OnMeEntry:
    e = db.query(OnMeEntry).filter(OnMeEntry.id == entry_id, OnMeEntry.user_id == caller.id).first()
    if not e:
        raise HTTPException(404, "Not found")
    return e


@router.get("", response_model=dict)
def list_on_me(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Oldest first, each with the running total of what's still on the
    person up to it (paid entries don't add to it)."""
    rows = (db.query(OnMeEntry).filter(OnMeEntry.user_id == caller.id)
            .order_by(OnMeEntry.day, OnMeEntry.id).all())
    run, out = 0.0, []
    for e in rows:
        if not e.paid_on:
            run += e.amount
        out.append({**_out(e), "running": round(run, 2)})
    paid = sum(e.amount for e in rows if e.paid_on)
    return {"entries": out, "total": round(run, 2), "paid": round(paid, 2),
            "open": sum(1 for e in rows if not e.paid_on), "count": len(rows)}


@router.post("", response_model=dict, status_code=201)
def add_on_me(payload: EntryIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    title = (payload.title or "").strip()[:200]
    if not title or not payload.amount or payload.amount <= 0:
        raise HTTPException(400, "A name and an amount above zero")
    ref = payload.card_ref
    if ref:
        m = re.fullmatch(r"bill:(\d+):(\d+)", ref)
        if not m or not db.query(CreditCardStatement).filter(CreditCardStatement.id == int(m.group(1)),
                                                             CreditCardStatement.user_id == caller.id).first():
            raise HTTPException(400, "Not a line of your card bills")
        if db.query(OnMeEntry).filter(OnMeEntry.user_id == caller.id, OnMeEntry.card_ref == ref).first():
            raise HTTPException(409, "This line is on you already")
    e = OnMeEntry(user_id=caller.id, title=title, amount=round(payload.amount, 2), day=_day(payload.day),
                  note=(payload.note or "").strip() or None, card_ref=ref, source=(payload.source or None))
    db.add(e)
    db.commit()
    return _out(e)


@router.patch("/{entry_id}", response_model=dict)
def edit_on_me(entry_id: int, payload: EntryEdit, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    e = _own(db, entry_id, caller)
    if payload.title is not None and payload.title.strip():
        e.title = payload.title.strip()[:200]
    if payload.amount is not None:
        if payload.amount <= 0:
            raise HTTPException(400, "Amount must be above zero")
        e.amount = round(payload.amount, 2)
    if payload.day is not None:
        e.day = _day(payload.day)
    if payload.note is not None:
        e.note = payload.note.strip() or None
    if payload.paid is not None:
        e.paid_on = _day(payload.paid_on) if payload.paid else None
    db.commit()
    return _out(e)


@router.delete("/{entry_id}", status_code=204)
def delete_on_me(entry_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    db.delete(_own(db, entry_id, caller))
    db.commit()


def for_bill(db: Session, bill_id: int, caller: User) -> dict[str, dict]:
    """{line: entry} - a bill's lines that are on the caller."""
    pre = f"bill:{bill_id}:"
    return {e.card_ref[len(pre):]: _out(e) for e in
            db.query(OnMeEntry).filter(OnMeEntry.user_id == caller.id, OnMeEntry.card_ref.like(f"{pre}%"))}

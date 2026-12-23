"""The "On me" page (/on-me): spends the person bears themselves, added by
hand or from a card bill's line, with a running total of what's still on
them. An entry paid off is marked paid and stays in the list, out of the
total. A spend paid off with a card is linked to the card spend that paid
it: the old one is marked paid and the new one stands in its place, so the
total moves by the difference - down when the card paid less, up when more.
Each person sees only their own."""
from __future__ import annotations

import re
import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth import current_user
from database import get_db
from models import CreditCard, CreditCardStatement, OnMeEntry, User

router = APIRouter(prefix="/on-me", tags=["on-me"])


class EntryIn(BaseModel):
    title: str
    amount: float
    day: str | None = None            # YYYY-MM-DD; none = today
    note: str | None = None
    card_ref: str | None = None       # "bill:<id>:<line>" - from a card bill
    source: str | None = None
    # An EMI plan: `amount` is one EMI, `day` the 1st one's due date; this
    # many are added, each due 30 days after the one before.
    emi_count: int | None = None
    card_id: int | None = None        # the credit card it's on


class EmiIn(BaseModel):
    count: int                        # how many EMIs in all, this one the 1st
    amount: float | None = None       # one EMI; none = this one's amount


class LinkIn(BaseModel):
    pays_off: int                     # the older entry this one paid


class EntryEdit(BaseModel):
    title: str | None = None
    amount: float | None = None
    day: str | None = None
    note: str | None = None
    paid: bool | None = None
    paid_on: str | None = None
    card_id: int | None = None        # 0 = no card; an EMI's card is the whole plan's


def _day(v: str | None) -> str:
    if not v:
        return date.today().isoformat()
    try:
        return date.fromisoformat(v[:10]).isoformat()
    except ValueError:
        raise HTTPException(400, "Date must be YYYY-MM-DD")


def _out(e: OnMeEntry) -> dict:
    return {"id": e.id, "title": e.title, "amount": round(e.amount, 2), "day": e.day, "note": e.note,
            "card_ref": e.card_ref, "source": e.source, "paid_on": e.paid_on, "rolled_from": e.rolled_from,
            "emi_group": e.emi_group, "emi_no": e.emi_no, "emi_count": e.emi_count}


def _card(db: Session, card_id: int | None, caller: User) -> int | None:
    """A card of the caller's, or None for 0/none."""
    if not card_id:
        return None
    if not db.query(CreditCard.id).filter(CreditCard.id == card_id, CreditCard.user_id == caller.id).first():
        raise HTTPException(400, "Not one of your cards")
    return card_id


def _cards(db: Session, caller: User) -> dict[int, dict]:
    import card_bills
    return {c.id: {"id": c.id, "bank": c.bank, "last4": c.last4, "label": c.label, "name": card_bills.card_name(c)}
            for c in db.query(CreditCard).filter(CreditCard.user_id == caller.id)}


def _bill_cards(db: Session, rows) -> dict[int, int]:
    """statement id -> its card, for spends kept from a bill's line."""
    ids = {int(m.group(1)) for e in rows if e.card_ref for m in [re.match(r"bill:(\d+):", e.card_ref)] if m}
    if not ids:
        return {}
    return {s.id: s.card_id for s in db.query(CreditCardStatement).filter(CreditCardStatement.id.in_(ids)) if s.card_id}


def _card_of(e: OnMeEntry, bills: dict[int, int]) -> int | None:
    if e.card_id:
        return e.card_id
    m = re.match(r"bill:(\d+):", e.card_ref or "")
    return bills.get(int(m.group(1))) if m else None


def _own(db: Session, entry_id: int, caller: User) -> OnMeEntry:
    e = db.query(OnMeEntry).filter(OnMeEntry.id == entry_id, OnMeEntry.user_id == caller.id).first()
    if not e:
        raise HTTPException(404, "Not found")
    return e


@router.get("", response_model=dict)
def list_on_me(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Oldest first, as a statement: each spend adds on its day; a spend
    marked paid comes off on the day it was paid; a card spend that paid
    off an older one (rolled_from) is one row on its day, moving the
    balance by the difference. `running` is the balance after each row."""
    rows = (db.query(OnMeEntry).filter(OnMeEntry.user_id == caller.id)
            .order_by(OnMeEntry.day, OnMeEntry.id).all())
    cards, bills = _cards(db, caller), _bill_cards(db, rows)
    by_id = {e.id: e for e in rows}
    paid_by = {e.rolled_from: e for e in rows if e.rolled_from}
    run, out = 0.0, []
    for e in rows:
        if not e.paid_on:
            run += e.amount
        cid = _card_of(e, bills)
        row = {**_out(e), "running": round(run, 2), "card_id": cid, "card": cards.get(cid)}
        old = by_id.get(e.rolled_from)
        if old:
            row["pays_off"] = {"id": old.id, "title": old.title, "day": old.day, "amount": round(old.amount, 2)}
        new = paid_by.get(e.id)
        if new:
            row["paid_by"] = {"id": new.id, "title": new.title, "day": new.day, "amount": round(new.amount, 2)}
        out.append(row)
    # the statement: (day, order, row) - spends before payments on a day
    ev = []
    for e in rows:
        old = by_id.get(e.rolled_from)
        if old:
            ev.append((e.day, 0, e.id, {"kind": "link", "id": e.id, "day": e.day, "title": e.title,
                                        "amount": round(e.amount - old.amount, 2), "spend": round(e.amount, 2),
                                        "replaces": {"id": old.id, "title": old.title, "day": old.day,
                                                     "amount": round(old.amount, 2)}}))
        else:
            ev.append((e.day, 0, e.id, {"kind": "spend", "id": e.id, "day": e.day, "title": e.title,
                                        "amount": round(e.amount, 2)}))
        if e.paid_on and e.id not in paid_by:
            ev.append((e.paid_on, 1, e.id, {"kind": "paid", "id": e.id, "day": e.paid_on, "title": e.title,
                                            "amount": -round(e.amount, 2)}))
    bal, statement = 0.0, []
    for _, _, _, r in sorted(ev, key=lambda x: (x[0], x[1], x[2])):
        bal += r["amount"]
        statement.append({**r, "running": round(bal, 2)})
    paid = sum(e.amount for e in rows if e.paid_on and e.id not in paid_by)   # a replaced one was not paid off
    # what's on you, card by card: its total and the EMIs in it
    per: dict = {}
    for e in rows:
        if e.paid_on:
            continue
        cid = _card_of(e, bills)
        cid = cid if cid in cards else None
        b = per.setdefault(cid, {"card": cards.get(cid), "total": 0.0, "emi": 0.0, "emis": 0})
        b["total"] += e.amount
        if e.emi_group:
            b["emi"] += e.amount
            b["emis"] += 1
    by_card = sorted(({**b, "total": round(b["total"], 2), "emi": round(b["emi"], 2),
                       "spends": round(b["total"] - b["emi"], 2)} for b in per.values()),
                     key=lambda b: (b["card"] is None, -b["total"]))
    return {"entries": out, "statement": statement, "by_card": by_card, "cards": list(cards.values()),
            "total": round(run, 2), "paid": round(paid, 2),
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
    if payload.emi_count is not None:
        n = payload.emi_count
        if ref:
            raise HTTPException(400, "A card bill's line can't be an EMI plan")
        if not 2 <= n <= 120:
            raise HTTPException(400, "Between 2 and 120 EMIs")
        first, group = date.fromisoformat(_day(payload.day)), uuid.uuid4().hex[:16]
        rows = [OnMeEntry(user_id=caller.id, title=title, amount=round(payload.amount, 2),
                          day=(first + timedelta(days=30 * i)).isoformat(),
                          note=(payload.note or "").strip() or None, source=(payload.source or None),
                          emi_group=group, emi_no=i + 1, emi_count=n, card_id=_card(db, payload.card_id, caller))
                for i in range(n)]
        db.add_all(rows)
        db.commit()
        return {**_out(rows[0]), "added": n}
    e = OnMeEntry(user_id=caller.id, title=title, amount=round(payload.amount, 2), day=_day(payload.day),
                  note=(payload.note or "").strip() or None, card_ref=ref, source=(payload.source or None),
                  card_id=_card(db, payload.card_id, caller))
    db.add(e)
    db.commit()
    return _out(e)


@router.post("/{entry_id}/emi", response_model=dict)
def make_emi(entry_id: int, payload: EmiIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """A spend that is really an EMI plan ("1795*6 - QI SPINE"): it becomes
    EMI 1 on its own day, and the rest are added, each 30 days after the last."""
    e = _own(db, entry_id, caller)
    n = payload.count
    if e.emi_group:
        raise HTTPException(400, "This is an EMI already")
    if not 2 <= n <= 120:
        raise HTTPException(400, "Between 2 and 120 EMIs")
    amt = round(payload.amount if payload.amount else e.amount, 2)
    if amt <= 0:
        raise HTTPException(400, "An EMI above zero")
    group, first = uuid.uuid4().hex[:16], date.fromisoformat(e.day)
    e.amount, e.emi_group, e.emi_no, e.emi_count = amt, group, 1, n
    db.add_all([OnMeEntry(user_id=caller.id, title=e.title, amount=amt,
                          day=(first + timedelta(days=30 * i)).isoformat(), note=e.note, source=e.source,
                          emi_group=group, emi_no=i + 1, emi_count=n, card_id=e.card_id) for i in range(1, n)])
    db.commit()
    return _out(e)


@router.delete("/plan/{group}", status_code=204)
def delete_plan(group: str, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Every EMI of a plan."""
    rows = db.query(OnMeEntry).filter(OnMeEntry.user_id == caller.id, OnMeEntry.emi_group == group).all()
    if not rows:
        raise HTTPException(404, "Not found")
    for e in rows:
        _reopen(db, e, caller)
        db.delete(e)
    db.commit()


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
    if payload.card_id is not None:
        cid = _card(db, payload.card_id, caller)
        plan = (db.query(OnMeEntry).filter(OnMeEntry.user_id == caller.id, OnMeEntry.emi_group == e.emi_group).all()
                if e.emi_group else [e])
        for x in plan:
            x.card_id = cid
    db.commit()
    return _out(e)


@router.post("/{entry_id}/link", response_model=dict)
def link_on_me(entry_id: int, payload: LinkIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """This entry (a card spend) paid off an older open one: that one is
    marked paid on this one's day, and this one takes its place."""
    e = _own(db, entry_id, caller)
    old = _own(db, payload.pays_off, caller)
    if old.id == e.id:
        raise HTTPException(400, "Pick another spend")
    if old.paid_on:
        raise HTTPException(400, "That one's paid already")
    if e.paid_on:
        raise HTTPException(400, "This one's paid already - mark it not paid first")
    if e.rolled_from:
        raise HTTPException(400, "This one pays off another spend already - unlink that first")
    if old.rolled_from == e.id:
        raise HTTPException(400, "That one pays off this one")
    e.rolled_from = old.id
    old.paid_on = e.day
    db.commit()
    return _out(e)


def _reopen(db: Session, e: OnMeEntry, caller: User) -> None:
    if e.rolled_from:
        old = db.query(OnMeEntry).filter(OnMeEntry.id == e.rolled_from, OnMeEntry.user_id == caller.id).first()
        if old:
            old.paid_on = None
        e.rolled_from = None


@router.post("/{entry_id}/unlink", response_model=dict)
def unlink_on_me(entry_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Undo a link: the spend it paid off is open again."""
    e = _own(db, entry_id, caller)
    _reopen(db, e, caller)
    db.commit()
    return _out(e)


@router.delete("/{entry_id}", status_code=204)
def delete_on_me(entry_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    e = _own(db, entry_id, caller)
    _reopen(db, e, caller)          # the spend it paid off is on you again
    db.delete(e)
    db.commit()


def for_bill(db: Session, bill_id: int, caller: User) -> dict[str, dict]:
    """{line: entry} - a bill's lines that are on the caller."""
    pre = f"bill:{bill_id}:"
    return {e.card_ref[len(pre):]: _out(e) for e in
            db.query(OnMeEntry).filter(OnMeEntry.user_id == caller.id, OnMeEntry.card_ref.like(f"{pre}%"))}

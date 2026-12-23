"""Credit Cards: the user's cards (bank, last 4, the day the bill is
generated, its own statement PDF password), the older per-bank PDF
passwords, and each card's bills read from Gmail on those days - see
card_bills.py. Lives alongside /loans as its own section of the same page.
"""
from __future__ import annotations

import re
from datetime import date, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

import card_bills
import secret_box
import statement_sync
from auth import current_user
from database import get_db
from models import BankPassword, CardPayment, CreditCard, CreditCardStatement, GmailConnection, User

router = APIRouter(prefix="/credit-cards", tags=["credit-cards"])


class SetBankPassword(BaseModel):
    bank: str
    password: str


@router.get("/banks", response_model=list[dict])
def list_banks(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Bank names only - the password itself is never sent back once set."""
    rows = db.query(BankPassword).filter(BankPassword.user_id == caller.id).all()
    return [{"bank": r.bank, "updated_at": r.updated_at} for r in rows]


@router.post("/banks", response_model=dict, status_code=201)
def set_bank_password(payload: SetBankPassword, db: Session = Depends(get_db),
                      caller: User = Depends(current_user)):
    bank = payload.bank.strip()
    if not bank or not payload.password:
        raise HTTPException(400, "Bank name and password are required")

    row = (
        db.query(BankPassword)
        .filter(BankPassword.user_id == caller.id, BankPassword.bank.ilike(bank))
        .first()
    )
    encrypted = secret_box.encrypt(payload.password)
    if row:
        row.password_encrypted = encrypted
    else:
        db.add(BankPassword(user_id=caller.id, bank=bank, password_encrypted=encrypted))
    db.commit()
    return {"bank": bank, "saved": True}


@router.get("/banks/{bank}/password", response_model=dict)
def reveal_bank_password(bank: str, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """The caller's own saved password, decrypted - only when they tap Show."""
    row = (db.query(BankPassword)
           .filter(BankPassword.user_id == caller.id, BankPassword.bank.ilike(bank)).first())
    if not row:
        raise HTTPException(404, "No saved password by that name")
    return {"bank": row.bank, "password": secret_box.decrypt(row.password_encrypted)}


@router.delete("/banks/{bank}", status_code=204)
def delete_bank_password(bank: str, db: Session = Depends(get_db),
                         caller: User = Depends(current_user)):
    row = (
        db.query(BankPassword)
        .filter(BankPassword.user_id == caller.id, BankPassword.bank.ilike(bank))
        .first()
    )
    if row:
        db.delete(row)
        db.commit()


# ── cards and their bills ─────────────────────────────────────────────────
class CardIn(BaseModel):
    bank: str
    label: str | None = None
    last4: str | None = None
    bill_day: int


def _clean_card(payload: CardIn) -> dict:
    if payload.bank not in card_bills.BANKS:
        raise HTTPException(400, "Pick a bank from the list")
    if not 1 <= payload.bill_day <= 31:
        raise HTTPException(400, "Bill day must be between 1 and 31")
    last4 = (payload.last4 or "").strip() or None
    if last4 and not (len(last4) == 4 and last4.isdigit()):
        raise HTTPException(400, "Last 4 digits must be 4 numbers")
    return {"bank": payload.bank, "label": (payload.label or "").strip()[:60] or None,
            "last4": last4, "bill_day": payload.bill_day}


def _cycle(r: CreditCardStatement) -> tuple[str | None, str | None]:
    """The billing period a bill covers: the statement's own (read with its
    details), else the previous bill date to the day before this one's -
    how the banks here run it (SBI's 21 Oct bill: 21 Sep to 20 Oct)."""
    import json
    if r.details_json:
        try:
            sm = json.loads(r.details_json).get("summary") or {}
            if sm.get("period_from") and sm.get("period_to"):
                return sm["period_from"], sm["period_to"]
        except ValueError:
            pass
    if not r.statement_date:
        return None, None
    try:
        d = date.fromisoformat(r.statement_date)
    except ValueError:
        return None, None
    y, m = (d.year, d.month - 1) if d.month > 1 else (d.year - 1, 12)
    import calendar
    start = date(y, m, min(d.day, calendar.monthrange(y, m)[1]))
    return start.isoformat(), (d - timedelta(days=1)).isoformat()


def _spend_month(r: CreditCardStatement) -> str | None:
    """The month a bill's spending is from - where the middle of its billing
    period falls, not the month it was generated: ICICI's 6 Oct bill (6 Sep -
    5 Oct) is September's, SBI's 21 Oct one (21 Sep - 20 Oct) October's."""
    a, b = _cycle(r)
    if not (a and b):
        return r.period
    lo, hi = date.fromisoformat(a), date.fromisoformat(b)
    return (lo + (hi - lo) / 2).strftime("%Y-%m")


def _due_gap(bills: list[CreditCardStatement]) -> int | None:
    """Days from statement to due date on this card's bills that have both -
    the commonest gap (ICICI: 6th -> 23rd, 17 days)."""
    from collections import Counter
    gaps = []
    for b in bills:
        try:
            g = (date.fromisoformat(b.due_date) - date.fromisoformat(b.statement_date)).days
        except (TypeError, ValueError):
            continue
        if 5 <= g <= 40:
            gaps.append(g)
    return Counter(gaps).most_common(1)[0][0] if gaps else None


def _bill_out(r: CreditCardStatement, payments: list[CardPayment], latest: bool, gap: int | None = None) -> dict:
    paid = round(sum(p.amount for p in payments), 2)
    cycle_from, cycle_to = _cycle(r)
    due, estimated = r.due_date, False
    if not due and gap and r.statement_date:   # the statement's date wasn't read: the card's usual gap
        try:
            due, estimated = (date.fromisoformat(r.statement_date) + timedelta(days=gap)).isoformat(), True
        except ValueError:
            pass
    return {"cycle_from": cycle_from, "cycle_to": cycle_to, "spend_month": _spend_month(r),"payments": [{"id": p.id, "amount": p.amount, "paid_on": p.paid_on} for p in payments],
            "paid": paid, "remaining": round(max((r.total_due or 0) - paid, 0), 2) if r.total_due is not None else None,
            "can_pay": latest, "has_details": bool(r.details_json), "id": r.id, "card_id": r.card_id, "period": r.period, "bank": r.bank, "card_last4": r.card_last4,
            "statement_date": r.statement_date, "due_date": due, "due_estimated": estimated, "total_due": r.total_due,
            "minimum_due": r.minimum_due, "email_subject": r.email_subject, "source": r.source,
            "extracted_at": r.extracted_at}


def _own_card(db: Session, card_id: int, caller: User) -> CreditCard:
    card = db.query(CreditCard).filter(CreditCard.id == card_id, CreditCard.user_id == caller.id).first()
    if not card:
        raise HTTPException(404, "Card not found")
    return card


@router.get("/bank-options", response_model=list[str])
def bank_options(caller: User = Depends(current_user)):
    return list(card_bills.BANKS)


@router.get("/cards", response_model=list[dict])
def list_cards(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Each card with its saved bills (newest month first) and next bill date."""
    today = date.today()
    out = []
    for c in db.query(CreditCard).filter(CreditCard.user_id == caller.id).order_by(CreditCard.bill_day, CreditCard.id):
        bills = (db.query(CreditCardStatement).filter(CreditCardStatement.card_id == c.id)
                 .order_by(CreditCardStatement.period.desc()).all())
        pays: dict[int, list[CardPayment]] = {}
        for p in (db.query(CardPayment).filter(CardPayment.statement_id.in_([b.id for b in bills]))
                  .order_by(CardPayment.paid_on, CardPayment.id)):
            pays.setdefault(p.statement_id, []).append(p)
        gap = _due_gap(bills)
        last = card_bills.recent_bill_dates(c.bill_day, today, 1)[0]
        y, m = (last.year, last.month + 1) if last.month < 12 else (last.year + 1, 1)
        out.append({"id": c.id, "bank": c.bank, "label": c.label, "last4": c.last4, "bill_day": c.bill_day,
                    "has_password": bool(c.pdf_password_encrypted), "pass_on_gap": c.pass_on_gap,
                    "name": card_bills.card_name(c), "last_bill": last.isoformat(),
                    "next_bill": card_bills.bill_date(c.bill_day, y, m).isoformat(),
                    "bills": [_bill_out(b, pays.get(b.id, []), i == 0, gap) for i, b in enumerate(bills)]})
    return out


@router.post("/cards", response_model=dict, status_code=201)
def add_card(payload: CardIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    card = CreditCard(user_id=caller.id, **_clean_card(payload))
    db.add(card)
    db.commit()
    return {"id": card.id}


@router.put("/cards/{card_id}", response_model=dict)
def update_card(card_id: int, payload: CardIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    card = _own_card(db, card_id, caller)
    fields = _clean_card(payload)
    if (fields["bill_day"], fields["bank"]) != (card.bill_day, card.bank):
        # Found on the old day / bank - fetch again with the new one. (A new
        # card number alone keeps them: the same card, reissued.)
        db.query(CreditCardStatement).filter(CreditCardStatement.card_id == card.id).delete()
    for k, v in fields.items():
        setattr(card, k, v)
    db.commit()
    return {"id": card.id}


class CardNumberIn(BaseModel):
    last4: str | None = None


@router.put("/cards/{card_id}/number", response_model=dict)
def set_card_number(card_id: int, payload: CardNumberIn, db: Session = Depends(get_db),
                    caller: User = Depends(current_user)):
    """Change the card's last 4 digits (a reissued card) - its saved bills stay;
    empty clears it. The bill search matches statements on this number."""
    card = _own_card(db, card_id, caller)
    last4 = (payload.last4 or "").strip() or None
    if last4 and not (len(last4) == 4 and last4.isdigit()):
        raise HTTPException(400, "Last 4 digits must be 4 numbers")
    card.last4 = last4
    db.commit()
    return {"last4": last4, "name": card_bills.card_name(card)}


class CardPasswordIn(BaseModel):
    password: str | None = None


@router.get("/cards/{card_id}/password", response_model=dict)
def reveal_card_password(card_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """This card's own PDF password, decrypted - only when the owner taps Show."""
    card = _own_card(db, card_id, caller)
    return {"password": secret_box.decrypt(card.pdf_password_encrypted) if card.pdf_password_encrypted else None}


@router.put("/cards/{card_id}/password", response_model=dict)
def set_card_password(card_id: int, payload: CardPasswordIn, db: Session = Depends(get_db),
                      caller: User = Depends(current_user)):
    """Set or change this card's PDF password; empty removes it. A breakup
    that failed for want of it can then be read again."""
    card = _own_card(db, card_id, caller)
    pw = payload.password or ""
    card.pdf_password_encrypted = secret_box.encrypt(pw) if pw else None
    db.commit()
    return {"has_password": bool(pw)}


@router.delete("/cards/{card_id}", status_code=204)
def delete_card(card_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    card = _own_card(db, card_id, caller)
    db.query(CreditCardStatement).filter(CreditCardStatement.card_id == card.id).delete()
    db.delete(card)
    db.commit()


@router.delete("/bills/{bill_id}", status_code=204)
def delete_bill(bill_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """A wrong bill - removing it lets the next fetch look for that month again."""
    row = db.query(CreditCardStatement).filter(CreditCardStatement.id == bill_id,
                                               CreditCardStatement.user_id == caller.id).first()
    if row:
        db.delete(row)
        db.commit()


class PaymentIn(BaseModel):
    amount: float
    paid_on: str | None = None


@router.post("/bills/{bill_id}/payments", response_model=dict, status_code=201)
def record_payment(bill_id: int, payload: PaymentIn, db: Session = Depends(get_db),
                   caller: User = Depends(current_user)):
    """A full or part payment against one bill - whichever billing cycle it
    paid off (the form asks), so each bill's paid-vs-billed stays true."""
    bill = db.query(CreditCardStatement).filter(CreditCardStatement.id == bill_id,
                                                CreditCardStatement.user_id == caller.id).first()
    if not bill:
        raise HTTPException(404, "Bill not found")
    amount = round(payload.amount, 2)
    if amount <= 0:
        raise HTTPException(400, "Amount must be more than zero")
    paid_on = payload.paid_on or date.today().isoformat()
    try:
        date.fromisoformat(paid_on)
    except ValueError:
        raise HTTPException(400, "Date must be YYYY-MM-DD")
    row = CardPayment(statement_id=bill.id, user_id=caller.id, amount=amount, paid_on=paid_on)
    db.add(row)
    db.commit()
    return {"id": row.id}


@router.delete("/payments/{payment_id}", status_code=204)
def delete_payment(payment_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    row = db.query(CardPayment).filter(CardPayment.id == payment_id, CardPayment.user_id == caller.id).first()
    if row:
        db.delete(row)
        db.commit()


def _own_bill(db: Session, bill_id: int, caller: User) -> CreditCardStatement:
    bill = db.query(CreditCardStatement).filter(CreditCardStatement.id == bill_id,
                                                CreditCardStatement.user_id == caller.id).first()
    if not bill:
        raise HTTPException(404, "Bill not found")
    return bill


def _transfers(db: Session, bill_id: int, caller: User) -> dict:
    from models import Loan
    out: dict[str, list] = {}
    import loan_dupes
    from sqlalchemy import or_
    pre = f"bill:{bill_id}:"
    for l in db.query(Loan).filter(or_(Loan.card_ref.like(f"{pre}%"), Loan.also_refs.like(f"%{pre}%"))).order_by(Loan.id):
        if l.lender.lower() != caller.name.lower():
            continue
        for r in loan_dupes.refs(l):
            if r.startswith(pre):
                out.setdefault(r.rsplit(":", 1)[1], []).append(
                    {"loan_id": l.id, "to": l.borrower, "amount": l.principal})
    return out


_EMI = __import__("re").compile(r"\bEMI\b\D{0,3}0*(\d{1,2})\s*/\s*0*(\d{1,2})", __import__("re").I)


def _emi_covered(db: Session, bill: CreditCardStatement, caller: User) -> dict:
    """line -> {loan_id, to, at, of}: this bill's "EMI 02/03" when "EMI 01/03" of
    the same plan (same card, same instalment amount, same length) was passed
    on from an earlier bill - its loan already holds every instalment, so the
    line isn't to be passed on again."""
    import json
    from models import Loan
    if not bill.details_json or not bill.card_id:
        return {}
    try:
        txns = json.loads(bill.details_json).get("transactions") or []
    except ValueError:
        return {}
    here = [(i, _EMI.search(t.get("description") or ""), t) for i, t in enumerate(txns)]
    here = [(i, m, t) for i, m, t in here if m and int(m.group(1)) > 1]
    if not here:
        return {}
    out: dict[str, dict] = {}
    src_cache: dict[int, list] = {}
    for l in db.query(Loan).filter(Loan.card_ref.like("bill:%"), Loan.emi_plan.isnot(None)).order_by(Loan.id):
        if l.lender.lower() != caller.name.lower():
            continue
        try:
            sid, idx = (int(v) for v in l.card_ref.split(":")[1:3])
        except ValueError:
            continue
        if sid not in src_cache:
            src = db.get(CreditCardStatement, sid)
            ok = src and src.card_id == bill.card_id and src.details_json and (src.period or "") < (bill.period or "")
            src_cache[sid] = (json.loads(src.details_json).get("transactions") or []) if ok else []
        if idx >= len(src_cache[sid]):
            continue
        st = src_cache[sid][idx]
        sm = _EMI.search(st.get("description") or "")
        if not sm:
            continue
        for i, m, t in here:
            if (m.group(2) == sm.group(2) and int(m.group(1)) > int(sm.group(1))
                    and abs((t.get("amount") or 0) - (st.get("amount") or 0)) < 1 and str(i) not in out):
                out[str(i)] = {"loan_id": l.id, "to": l.borrower, "at": int(m.group(1)), "of": int(m.group(2))}
    return out


def _booking_covered(db: Session, bill: CreditCardStatement, caller: User) -> dict:
    """line -> {loan_id, to, at, of}: this bill's "FP EMI 02/06" when the
    purchase behind that EMI (a CardEmiBooking, card_emi.py) was passed on
    with the EMI - the loan already holds every instalment, the first too."""
    import json
    import card_emi
    from models import Loan
    if not bill.details_json:
        return {}
    try:
        txns = json.loads(bill.details_json).get("transactions") or []
    except ValueError:
        return {}
    here = [(i, _EMI.search(t.get("description") or ""), t) for i, t in enumerate(txns)]
    here = [(i, m, t) for i, m, t in here if m]
    if not here:
        return {}
    covered = []                                   # (loan, booking)
    by_bill: dict[int, dict] = {}
    for l in db.query(Loan).filter(Loan.card_ref.like("bill:%"), Loan.emi_plan.isnot(None)).order_by(Loan.id):
        if l.lender.lower() != caller.name.lower():
            continue
        try:
            sid, idx = (int(v) for v in l.card_ref.split(":")[1:3])
        except ValueError:
            continue
        if sid not in by_bill:
            src = db.get(CreditCardStatement, sid)
            ok = src and src.user_id == caller.id and src.card_id == bill.card_id and src.details_json
            by_bill[sid] = card_emi.bookings_for_bill(db, caller.id, json.loads(src.details_json).get("transactions") or []) if ok else {}
        b = by_bill[sid].get(str(idx))
        if b and b.schedule_json:
            covered.append((l, b))
    out: dict[str, dict] = {}
    for l, b in covered:
        rows = json.loads(b.schedule_json)
        for i, m, t in here:
            at, of = int(m.group(1)), int(m.group(2))
            if of != (b.tenure or len(rows)) or str(i) in out:
                continue
            row = next((r for r in rows if r["n"] == at), None)
            # the statement's instalment: its EMI, or (SBI) the EMI less its interest, billed apart
            if row and min(abs(t["amount"] - row["emi"]), abs(t["amount"] - row["principal"])) < 1:
                out[str(i)] = {"loan_id": l.id, "to": l.borrower, "at": at, "of": of}
    return out


class LineCategory(BaseModel):
    category: str
    subcategory: str | None = None


@router.get("/insights", response_model=dict)
def insights(month: str | None = None, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Every card's spending in one month (the month the spending is from -
    _spend_month), merchant by merchant: the biggest merchants and the most
    visited, categories, and the biggest single spends, each split by card.
    Only the lines that are the bills' own count (card_details.assemble), with
    merchants filed by hand taking their category."""
    import json
    from collections import defaultdict
    import card_details
    rows = (db.query(CreditCardStatement, CreditCard)
            .join(CreditCard, CreditCard.id == CreditCardStatement.card_id)
            .filter(CreditCardStatement.user_id == caller.id, CreditCardStatement.details_json.isnot(None)).all())
    by_month: dict[str, list] = defaultdict(list)
    for bill, card in rows:
        by_month[_spend_month(bill)].append((bill, card))
    months = sorted((m for m in by_month if m), reverse=True)
    month = month if month in by_month else (months[0] if months else None)
    out = {"months": months, "month": month, "cards": [], "total": 0, "merchants": [], "frequent": [],
           "categories": [], "biggest": []}
    if not month:
        return out
    merchants: dict[str, dict] = {}
    cats: dict[str, dict] = {}
    spends = []
    cards = {}
    for bill, card in by_month[month]:
        saved = json.loads(bill.details_json)
        ts = saved.get("transactions") or []
        card_details.rerule(ts)
        card_details.apply_known(ts, card_details.known_categories(db, ts, caller.name))
        card_details.assemble(saved.get("summary") or {}, ts, saved.get("read_at"), _cycle(bill))
        cards[card.id] = card_bills.card_name(card)
        for t in ts:
            if t.get("excluded") or t["type"] != "debit" or t.get("category") == "Card fees & interest":
                continue
            amt = t["amount"]
            key = card_details.shown_key(t)
            m = merchants.setdefault(key, {"name": card_details.shown_name(t), "amount": 0.0, "known": bool(t.get("category_by") in ("you", "shared")),
                                           "count": 0, "by_card": defaultdict(float), "category": t.get("category")})
            m["amount"] += amt
            m["count"] += 1
            m["by_card"][card.id] += amt
            c = cats.setdefault(t.get("category") or "Other", {"amount": 0.0, "count": 0, "by_card": defaultdict(float)})
            c["amount"] += amt
            c["count"] += 1
            c["by_card"][card.id] += amt
            spends.append({"date": t.get("date"), "name": card_details.shown_name(t), "amount": amt,
                           "card_id": card.id, "category": t.get("category")})
    fix = lambda d: {k: round(v, 2) for k, v in d.items()}
    out["cards"] = [{"id": k, "name": v} for k, v in cards.items()]
    out["total"] = round(sum(x["amount"] for x in spends), 2)
    out["merchants"] = [{**m, "amount": round(m["amount"], 2), "by_card": fix(m["by_card"])}
                        for m in sorted(merchants.values(), key=lambda m: -m["amount"])[:10]]
    out["frequent"] = [{**m, "amount": round(m["amount"], 2), "by_card": fix(m["by_card"])}
                       for m in sorted(merchants.values(), key=lambda m: (-m["count"], -m["amount"])) if m["count"] > 1][:6]
    out["categories"] = [{"name": k, "amount": round(v["amount"], 2), "count": v["count"], "by_card": fix(v["by_card"])}
                         for k, v in sorted(cats.items(), key=lambda kv: -kv[1]["amount"])]
    out["biggest"] = sorted(spends, key=lambda x: -x["amount"])[:5]
    out["merchant_count"] = len(merchants)
    return out


@router.get("/categories", response_model=dict)
def categories(caller: User = Depends(current_user)):
    """The categories a card spend can be filed under."""
    from spend_categories import TAXONOMY
    return {"categories": {c: subs for c, subs in TAXONOMY.items()}}


@router.post("/bills/{bill_id}/lines/{line}/category", response_model=dict)
def set_line_category(bill_id: int, line: int, payload: LineCategory, db: Session = Depends(get_db),
                      caller: User = Depends(current_user)):
    """File one spend yourself. The merchant goes into the shared merchant
    memory (merchant_memory.learn): everyone's bills and statement imports
    file it so from then on, and no AI is asked about it again. A card swipe
    is a business, so it's shared even when its name reads like a person's;
    a UPI line to a person's name stays the filer's own."""
    import json
    import re
    import card_details
    import merchant_memory
    from spend_categories import TAXONOMY
    if payload.category not in TAXONOMY or (payload.subcategory and payload.subcategory not in TAXONOMY[payload.category]):
        raise HTTPException(400, "Pick a category from the list")
    bill = _own_bill(db, bill_id, caller)
    details = json.loads(bill.details_json or "{}")
    txns = details.get("transactions") or []
    if not 0 <= line < len(txns):
        raise HTTPException(404, "No such line on this bill")
    t = txns[line]
    t["category"], t["subcategory"], t["category_by"] = payload.category, payload.subcategory, "you"
    bill.details_json = json.dumps(details)
    merchant_memory.learn(db, card_details.merchant_name(t["description"]), payload.category, payload.subcategory,
                          caller.name, shared=not re.match(r"\s*upi", t["description"], re.I))
    db.commit()
    return {"ok": True, "merchant": card_details.merchant_name(t["description"])}


# Categories that say the AI and the rules couldn't tell what a merchant is
_UNKNOWN = {"Other", "Small vendors", "One-off payments"}


class MerchantAnswer(BaseModel):
    key: str
    category: str | None = None        # None with skip: "I don't know either"
    subcategory: str | None = None
    venue: str | None = None           # the place's name, for a place to eat
    skip: bool = False


def _unknown_lines(db: Session, caller: User) -> dict[str, dict]:
    """Every card spend, on every bill read so far, whose merchant nobody has
    filed and the AI couldn't place - grouped by merchant (merchant_memory.key
    of its shown name), biggest first. Merchants the caller skipped aren't
    included."""
    import json
    import card_details
    import merchant_memory as mm
    from models import MerchantSkip
    skipped = {k for (k,) in db.query(MerchantSkip.merchant_key).filter(MerchantSkip.user_id == caller.id)}
    rows = (db.query(CreditCardStatement, CreditCard)
            .join(CreditCard, CreditCard.id == CreditCardStatement.card_id)
            .filter(CreditCardStatement.user_id == caller.id, CreditCardStatement.details_json.isnot(None)).all())
    out: dict[str, dict] = {}
    for bill, card in rows:
        saved = json.loads(bill.details_json)
        ts = saved.get("transactions") or []
        card_details.rerule(ts)
        card_details.apply_known(ts, card_details.known_categories(db, ts, caller.name))
        card_details.assemble(saved.get("summary") or {}, ts, saved.get("read_at"), _cycle(bill))
        for i, t in enumerate(ts):
            if t.get("excluded") or t.get("type") != "debit" or t.get("kind") in ("fee", "interest", "tax")                     or t.get("category") == "Card fees & interest" or t.get("venue")                     or t.get("category_by") in ("you", "shared"):
                continue
            if t.get("category") not in _UNKNOWN and t.get("subcategory") != "Unclassified merchant":
                continue
            name = card_details.merchant_name(t["description"])
            k = mm.key(name)
            if len(k) < 3 or k in skipped:
                continue
            g = out.setdefault(k, {"key": k, "name": name, "amount": 0.0, "count": 0, "last": None, "cards": [],
                                   "examples": [], "upi": True, "lines": []})
            g["amount"] += t["amount"]
            g["count"] += 1
            if t.get("date") and (not g["last"] or t["date"] > g["last"]):
                g["last"] = t["date"]
            cn = card_bills.card_name(card)
            if cn not in g["cards"]:
                g["cards"].append(cn)
            if t["description"] not in g["examples"] and len(g["examples"]) < 3:
                g["examples"].append(t["description"])
            g["upi"] = g["upi"] and bool(re.match(r"\s*upi", t["description"], re.I))
            g["lines"].append((bill.id, i))
    return out


@router.get("/unknown-merchants", response_model=dict)
def unknown_merchants(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """The questionnaire on the Credit cards page: the merchants the app
    couldn't identify, across every card, for the person to say what they are."""
    from spend_categories import TAXONOMY
    groups = sorted(_unknown_lines(db, caller).values(), key=lambda g: (-g["amount"], g["name"]))
    return {"merchants": [{k: (round(v, 2) if k == "amount" else v) for k, v in g.items() if k not in ("lines", "upi")}
                          for g in groups],
            "categories": {c: subs for c, subs in TAXONOMY.items() if c not in _UNKNOWN}}


class MerchantRename(BaseModel):
    description: str                 # any line of the merchant, as the statement has it
    name: str = ""                   # "" puts back the statement's own name


@router.post("/merchant-names", response_model=dict)
def rename_merchant(payload: MerchantRename, db: Session = Depends(get_db),
                    caller: User = Depends(current_user)):
    """Name a card merchant. Final, and for everyone: every line of it on
    every bill - anyone's - shows, is passed on and goes into groups under
    this name from now on (models.MerchantName)."""
    import card_details
    from models import MerchantName
    key = card_details.name_key(payload.description)
    if len(key) < 2:
        raise HTTPException(400, "This line has no merchant name to rename")
    name = " ".join((payload.name or "").split())[:120]
    row = db.query(MerchantName).filter(MerchantName.merchant_key == key).first()
    if not name:
        if row:
            db.delete(row)
            db.commit()
        return {"ok": True, "name": None, "key": key}
    if row:
        row.name, row.renamed_by = name, caller.name
    else:
        db.add(MerchantName(merchant_key=key[:200], name=name, renamed_by=caller.name))
    db.commit()
    return {"ok": True, "name": name, "key": key}


@router.post("/unknown-merchants", response_model=dict)
def answer_unknown_merchant(payload: MerchantAnswer, db: Session = Depends(get_db),
                            caller: User = Depends(current_user)):
    """One answer: the merchant is filed - every line of it on every bill, and
    in the shared merchant memory, as filing one line on a bill does - or,
    with skip, never asked about again."""
    import json
    import card_details
    import merchant_memory
    from models import MerchantSkip
    from spend_categories import TAXONOMY
    if payload.skip:
        if not db.query(MerchantSkip.id).filter(MerchantSkip.user_id == caller.id,
                                                MerchantSkip.merchant_key == payload.key).first():
            db.add(MerchantSkip(user_id=caller.id, merchant_key=payload.key[:200]))
        db.commit()
        return {"ok": True}
    if payload.category not in TAXONOMY or payload.category in _UNKNOWN or             (payload.subcategory and payload.subcategory not in TAXONOMY[payload.category]):
        raise HTTPException(400, "Pick a category from the list")
    g = _unknown_lines(db, caller).get(payload.key)
    if not g:
        raise HTTPException(404, "That merchant is already filed")
    by_bill: dict[int, list[int]] = {}
    for bill_id, line in g["lines"]:
        by_bill.setdefault(bill_id, []).append(line)
    for bill_id, lines in by_bill.items():
        bill = _own_bill(db, bill_id, caller)
        details = json.loads(bill.details_json or "{}")
        txns = details.get("transactions") or []
        for line in lines:
            if 0 <= line < len(txns):
                txns[line]["category"], txns[line]["subcategory"], txns[line]["category_by"] =                     payload.category, payload.subcategory, "you"
        bill.details_json = json.dumps(details)
    venue = (payload.venue or "").strip()[:120] or None
    merchant_memory.learn(db, g["name"], payload.category, payload.subcategory, caller.name,
                          venue=venue, shared=not g["upi"])
    db.commit()
    return {"ok": True, "lines": len(g["lines"])}


def _emi_bookings(db: Session, bill: CreditCardStatement, card, txns: list, caller: User) -> dict:
    """line -> the bank's EMI for it, as passing it on would charge (card_emi.plan)."""
    import card_emi
    try:
        found = card_emi.bookings_for_bill(db, caller.id, txns)
    except Exception as e:                    # never stops the bill showing
        print(f"[card_emi] match: {e}")
        return {}
    if not found:
        return {}
    bills = db.query(CreditCardStatement).filter(CreditCardStatement.card_id == bill.card_id).all() if bill.card_id else [bill]
    gap = _due_gap(bills)
    # the day of the month this card's bills are due (SBI: the 10th), from its latest bill
    latest = max((x for x in bills if x.due_date), key=lambda x: x.due_date, default=None)
    due_day = int(latest.due_date[8:10]) if latest else None
    return {line: card_emi.plan(b, gap, card.pass_on_gap if card else 2, due_day) for line, b in found.items()}


@router.post("/emi/scan", response_model=dict)
def scan_emi_bookings(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Look through Gmail for EMI booking emails - only ever on the owner's tap."""
    import card_emi
    try:
        added = card_emi.scan(db, caller.id)
    except RuntimeError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        db.rollback()
        if "invalid_grant" in str(e) or "expired" in str(e).lower():
            raise HTTPException(400, "Gmail access has lapsed - reconnect Gmail on the Credit cards page, then try again")
        raise HTTPException(502, f"Couldn't search Gmail ({str(e)[:80]})")
    return {"added": added}


class PassOnGapIn(BaseModel):
    days: int


@router.put("/cards/{card_id}/pass-on-gap", response_model=dict)
def set_pass_on_gap(card_id: int, payload: PassOnGapIn, db: Session = Depends(get_db),
                    caller: User = Depends(current_user)):
    """How many days before this card's due date an EMI passed on is due."""
    card = _own_card(db, card_id, caller)
    if not 0 <= payload.days <= 25:
        raise HTTPException(400, "Between 0 and 25 days")
    card.pass_on_gap = payload.days
    db.commit()
    return {"pass_on_gap": card.pass_on_gap}


@router.get("/bills/{bill_id}/details", response_model=dict)
def bill_details(bill_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """The bill's breakup from its PDF: "ready" with the details, "reading"
    (with the current step) while a read is running, "error", or "none"
    when it hasn't been read yet - see card_details.py."""
    import json
    import card_details
    bill = _own_bill(db, bill_id, caller)
    card = db.get(CreditCard, bill.card_id) if bill.card_id else None
    head = {"bill": {"id": bill.id, "period": bill.period, "spend_month": _spend_month(bill), "card": card_bills.card_name(card) if card else bill.bank,
                     "total_due": bill.total_due, "minimum_due": bill.minimum_due, "due_date": bill.due_date,
                     "statement_date": bill.statement_date},
            # Lines passed on to someone as a loan: line -> [{loan_id, to, amount}]
            "transfers": _transfers(db, bill.id, caller),
            # Lines put into a group: line -> {group_id, group, expense_id}
            "in_groups": {},
            # Later instalments of an EMI already passed on from an earlier bill
            "emi_covered": {**_booking_covered(db, bill, caller), **_emi_covered(db, bill, caller)}}
    live = card_details.status(bill.id)
    if live and live["status"] == "reading":
        return {**head, **live}
    if bill.details_json:
        # Re-assembled each time it's shown: only the lines that are this bill's
        # count (card_details.reconcile) - bills read before that fix included
        saved = json.loads(bill.details_json)
        card_details.rerule(saved.get("transactions") or [])
        ts = saved.get("transactions") or []
        card_details.apply_known(ts, card_details.known_categories(db, ts, caller.name))
        summary = saved.get("summary") or {}
        # the card's previous amount due: lets the bill read as what's paid this month (card_details._due_view)
        before = (db.query(CreditCardStatement).filter(CreditCardStatement.card_id == bill.card_id,
                                                       CreditCardStatement.period < (bill.period or ""))
                  .order_by(CreditCardStatement.period.desc()).first()) if bill.card_id else None
        summary.pop("previous_due", None)
        if before and before.total_due is not None:
            summary["previous_due"] = before.total_due
        fresh = card_details.assemble(summary, saved.get("transactions") or [],
                                      saved.get("read_at"), _cycle(bill))
        saved.pop("source_text", None)
        fresh.pop("source_text", None)
        head["in_groups"] = _in_groups(db, bill.id, caller, ts)
        from routers import on_me
        head["on_me"] = on_me.for_bill(db, bill.id, caller)
        return {**head, "status": "ready", **saved, **fresh, "emi_bookings": _emi_bookings(db, bill, card, ts, caller)}
    return {**head, **(live or {"status": "none"})}


@router.get("/bills-check", response_model=list[dict])
def bills_check(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Every bill of the caller's that's been read, checked: do its lines add
    up to what the statement says, how many were left out, and what reading
    it again from its saved text changed (card_details.reparse)."""
    import json
    out = []
    for bill in (db.query(CreditCardStatement)
                 .filter(CreditCardStatement.user_id == caller.id, CreditCardStatement.details_json.isnot(None))
                 .order_by(CreditCardStatement.card_id, CreditCardStatement.period.desc())):
        try:
            d = bill_details(bill.id, db, caller)
        except Exception as e:                  # one bad bill doesn't hide the rest
            out.append({"bill_id": bill.id, "card_id": bill.card_id, "period": bill.period, "error": str(e)[:200]})
            continue
        if d.get("status") != "ready":
            continue
        ts = d.get("transactions") or []
        t = d.get("totals") or {}
        out.append({
            "bill_id": bill.id, "card_id": bill.card_id, "card": d["bill"]["card"], "period": bill.period,
            "spend_month": d["bill"].get("spend_month"), "total_due": d["bill"].get("total_due"),
            "lines": t.get("count"), "debits": t.get("debits"), "credits": t.get("credits"),
            "check": d.get("check"), "has_text": bool(json.loads(bill.details_json or "{}").get("source_text")),
            "left_out": [{"date": x.get("date"), "description": x.get("description"), "amount": x.get("amount"),
                          "type": x.get("type"), "why": x.get("excluded")} for x in ts if x.get("excluded")],
            "reparse": d.get("reparse"),
        })
    return out


@router.post("/bills/{bill_id}/details", response_model=dict, status_code=202)
def read_bill_details(bill_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Read (or re-read) the bill's PDF in the background."""
    import card_details
    bill = _own_bill(db, bill_id, caller)
    card_details.start(caller.id, bill.id)
    return {"started": True}


@router.post("/cards/{card_id}/fetch-month", response_model=dict)
def fetch_month(card_id: int, period: str, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """One card's bill for one month ("YYYY-MM"): the saved one, or searched
    in Gmail on that month's bill date now. A future bill date is refused."""
    import re as _re
    card = _own_card(db, card_id, caller)
    if not _re.fullmatch(r"\d{4}-\d{2}", period or ""):
        raise HTTPException(400, "Month must be YYYY-MM")
    y, m = map(int, period.split("-"))
    if not 1 <= m <= 12:
        raise HTTPException(400, "Month must be YYYY-MM")
    d = card_bills.bill_date(card.bill_day, y, m)
    if d > date.today():
        raise HTTPException(400, f"This bill is generated on {d:%d %b %Y} - it isn't out yet")
    try:
        service, passwords = card_bills.gmail_for(db, caller.id)
    except RuntimeError as e:
        raise HTTPException(400, str(e))
    return card_bills.fetch_one(db, caller.id, card, d, service, passwords)


@router.post("/fetch", response_model=dict, status_code=202)
def fetch(months: int = 2, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Each card's last `months` bills from Gmail, in the background - the
    page polls /scan/progress. Months already saved are skipped."""
    if not 1 <= months <= 12:
        raise HTTPException(400, "Months must be 1-12")
    if not db.query(GmailConnection).filter(GmailConnection.user_id == caller.id).first():
        raise HTTPException(400, "Gmail isn't connected for this account")
    if not db.query(CreditCard).filter(CreditCard.user_id == caller.id).first():
        raise HTTPException(400, "Add your cards and their bill dates first")
    try:
        statement_sync.start_card_fetch(caller.id, months, date.today())
    except RuntimeError as e:
        raise HTTPException(409, str(e))
    return {"started": True}


@router.get("/scan/progress", response_model=dict)
def scan_progress(caller: User = Depends(current_user)):
    return statement_sync.get_progress(caller.id)


# ── a card line put into the group for its date ──────────────────────────────

_MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]


def _candidates(db: Session, caller: User, txns: list) -> list:
    """Every expense a card line could be matched to, in one query: paid by
    the caller in their active groups, not tied to a card line, dated within
    the bill's spends (±2 days). Columns only - no members or relations."""
    from datetime import date as _d, timedelta as _td
    from sqlalchemy.orm import noload
    from auth import caller_groups
    from models import Expense
    days = []
    for t in txns:
        try:
            days.append(_d.fromisoformat((t.get("date") or "")[:10]))
        except ValueError:
            pass
    gids = [g.id for g in caller_groups(db, caller, history=False)]
    if not gids or not days:
        return []
    lo, hi = (min(days) - _td(days=2)).isoformat(), (max(days) + _td(days=2)).isoformat()
    return (db.query(Expense).options(noload("*"))
            .filter(Expense.group_id.in_(gids), Expense.paid_by.ilike(caller.name), Expense.card_ref.is_(None),
                    Expense.date >= lo, Expense.date <= hi + "~").all())


def _entered(db: Session, caller: User, t: dict, taken: set | None = None, cands: list | None = None):
    """An expense the caller already entered in one of their groups for this
    card spend: paid by them, the same amount (within a rupee), dated within
    2 days, and not tied to another card line - entered by hand before the
    bill came ("We fit - Swiggy order" for SWIGGY ₹472). Nearest date first."""
    from datetime import date as _d
    from auth import caller_groups
    from models import Expense
    try:
        day = _d.fromisoformat((t.get("date") or "")[:10])
        amount = float(t.get("amount") or 0)
    except (TypeError, ValueError):
        return None
    if amount <= 0:
        return None
    if cands is None:
        gids = [g.id for g in caller_groups(db, caller, history=False)]
        if not gids:
            return None
        cands = db.query(Expense).filter(Expense.group_id.in_(gids), Expense.paid_by.ilike(caller.name),
                                         Expense.card_ref.is_(None), Expense.amount.between(amount - 1, amount + 1))
    best = None
    for e in cands:
        if (taken and e.id in taken) or not (amount - 1 <= (e.amount or 0) <= amount + 1):
            continue
        try:
            gap = abs((_d.fromisoformat((e.date or "")[:10]) - day).days)
        except ValueError:
            continue
        fit = _fits(t, e)
        if gap <= 2 and fit and (best is None or (-fit, gap) < (-best[0], best[1])):
            best = (fit, gap, e)
    return best[2] if best else None


# Words that don't tell one merchant from another
_WEAK = {"food", "foods", "order", "orders", "online", "upi", "paid", "bill", "shop", "store", "stores", "cafe",
         "restaurant", "restaurants", "kitchen", "ventures", "private", "limited", "pvt", "ltd", "india", "new",
         "delhi", "payments", "commerce", "marketplace", "services", "the", "and", "from", "for", "with", "mall",
         "gurgaon", "gurugram", "noida", "ghaziabad", "bangalore", "bengaluru", "mumbai", "plaza", "sector", "sec"}
# Apps a spend goes through - an expense that names one is that app's charge
_APPS = {"swiggy", "zomato", "blinkit", "zepto", "bigbasket", "amazon", "flipkart", "myntra", "uber", "ola",
         "rapido", "airbnb", "dunzo", "eatsure", "magicpin"}
# Categories that say nothing about what the spend was
_VAGUE = {None, "", "Other", "Small vendors", "One-off payments"}
# Kinds of spend one place can be filed under either way
_NEAR = [{"Food & Dining", "Alcohol"}]


def _words(*texts) -> set[str]:
    import re
    s = " ".join(x or "" for x in texts).lower().replace("blink commerce", "blinkit").replace("grofers", "blinkit")
    return {w for w in re.findall(r"[a-z0-9]+", s) if len(w) >= 3 and not w.isdigit() and w not in _WEAK}


def _same_word(a: str, b: str) -> bool:
    if a == b:
        return True
    short, long_ = sorted((a, b), key=len)
    return len(short) >= 4 and long_.startswith(short)


def _fits(t: dict, e) -> int:
    """Could this expense be this card spend, by what each says it was? 2 -
    they name the same place ("KHAN CHACHA GURGAON" / "Khan chacha"); 1 -
    nothing names it but they're the same kind of spend; 0 - they can't be:
    another app named ("Blinkit - diet coke" for a SWIGGY line) or another
    kind of spend ("Chhajarsi toll plaza", a toll, for a Swiggy order)."""
    card = _words(t.get("description"), t.get("venue"))
    mine = _words(e.title, e.venue, e.notes)
    if any(_same_word(a, b) for a in card for b in mine):
        return 2
    if any(a in _APPS and not any(_same_word(a, b) for b in card) for a in mine):
        return 0
    c1, c2 = t.get("category"), e.category
    if c1 in _VAGUE or c2 in _VAGUE or c1 == c2 or any({c1, c2} <= s for s in _NEAR):
        return 1
    return 0


def _in_groups(db: Session, bill_id: int, caller: User | None = None, txns: list | None = None) -> dict:
    """line -> the group expense a card line is in: put there from the bill
    (card_ref), or entered by hand already (matched - see _entered)."""
    from models import Expense, Group
    out = {}
    for e, g in (db.query(Expense, Group).join(Group, Group.id == Expense.group_id)
                 .filter(Expense.card_ref.like(f"bill:{bill_id}:%"))):
        out[e.card_ref.rsplit(":", 1)[1]] = {"group_id": g.id, "group": g.name, "expense_id": e.id}
    if caller is not None and txns:
        taken = {v["expense_id"] for v in out.values()}
        cands = _candidates(db, caller, txns)
        names = dict(db.query(Group.id, Group.name).filter(Group.id.in_({e.group_id for e in cands}))) if cands else {}
        for i, t in enumerate(txns):
            if str(i) in out or t.get("type") != "debit" or t.get("excluded"):
                continue
            e = _entered(db, caller, t, taken, cands)
            if e is not None:
                taken.add(e.id)
                out[str(i)] = {"group_id": e.group_id, "group": names.get(e.group_id, ""), "expense_id": e.id,
                               "matched": e.title or e.venue or "an expense", "_e": e}
    # each one's split: name -> share, for the bill's "who pays" breakup
    members: dict[int, list] = {}
    for v in out.values():
        e = v.pop("_e", None) or db.get(Expense, v["expense_id"])
        v["shares"] = _expense_shares(db, e, members)
    return out


def _expense_shares(db: Session, e, members: dict | None = None) -> dict:
    import json
    from models import Group
    from routers.stats import _member_share
    if e is None:
        return {}
    if e.split_json:
        try:
            return {k: round(float(v), 2) for k, v in json.loads(e.split_json).items() if float(v) > 0}
        except (ValueError, TypeError, AttributeError):
            pass
    names = [p.strip() for p in (e.participants or "").split(",") if p.strip()]
    if not names:
        from models import Member
        members = {} if members is None else members
        if e.group_id not in members:
            members[e.group_id] = [n for (n,) in db.query(Member.name).filter(Member.group_id == e.group_id)]
        names = members[e.group_id]
    out = {}
    for n in names:
        s = _member_share(e, n)
        if s:
            out[n] = round(float(s), 2)
    return out


def _date_group_key(name: str) -> str | None:
    """A group named for a day ("17 nov 26", "05 Jul 26", "17 November 2026")
    as "2026-11-17"; None for any other name."""
    import re
    m = re.fullmatch(r"\s*(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{2}|\d{4})\s*", (name or "").lower())
    if not m or m.group(2) not in _MON:
        return None
    y = int(m.group(3))
    y = y + 2000 if y < 100 else y
    return f"{y:04d}-{_MON.index(m.group(2)) + 1:02d}-{int(m.group(1)):02d}"


def into_date_group(db: Session, caller: User, day: str, people: list[str], background_tasks: BackgroundTasks):
    """The caller's group for a day ("17 Nov 26") with exactly the caller and
    `people` in it - or a new group of that name with them. A group for that
    day with anyone else in it (or missing one of them) is left alone: people
    are never added to an existing group. Returns (group, created, names),
    names mapping lower-case to each member's own spelling."""
    from auth import caller_groups
    from models import Group
    from routers.groups import create_group, update_group
    from schemas import GroupCreate, GroupUpdate
    me = caller.name
    want = {me.lower(), *(n.lower() for n in people)}
    group = next((g for g in caller_groups(db, caller, history=False)
                  if _date_group_key(g.name) == day
                  and {(mb.name or "").strip().lower() for mb in g.members} == want), None)
    y, m, d = day.split("-")
    if group is None:
        made = create_group(GroupCreate(name=f"{int(d)} {_MON[int(m) - 1].title()} {y[2:]}", members=[me, *people],
                                        created_by=me), background_tasks, db, caller)
        group_id, created = made.id, True
    else:
        group_id, created = group.id, False
    g = db.get(Group, group_id)
    db.refresh(g)
    return g, created, {mb.name.lower(): mb.name for mb in g.members}


def clean_people(names: list[str], me: str) -> list[str]:
    out = []
    for n in names:
        n = " ".join((n or "").split())[:100]
        if n and n.lower() != me.lower() and n.lower() not in {p.lower() for p in out}:
            out.append(n)
    return out


class ToGroupIn(BaseModel):
    people: list[str]                       # who shares it with you
    with_me: bool = True                    # you're in the split too
    shares: dict[str, float] | None = None  # name -> amount, when not equal


@router.post("/bills/{bill_id}/lines/{line}/to-group", response_model=dict)
def line_to_group(bill_id: int, line: int, payload: ToGroupIn, background_tasks: BackgroundTasks,
                  db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Put a card spend, whole, into the group for its date - the caller's
    group named for that day ("17 Nov 26"), with the people added if they
    aren't in it; or a new group of that name. Paid by the caller's card,
    split between the people (and the caller). The salary dashboard then
    counts it in the group, not on the card."""
    import json
    from auth import caller_groups
    from models import Expense
    from routers.expenses import create_expense
    from models import Group
    from routers.groups import create_group, update_group
    from schemas import ExpenseCreate, GroupCreate, GroupUpdate
    bill = _own_bill(db, bill_id, caller)
    txns = (json.loads(bill.details_json or "{}").get("transactions") or [])
    if not 0 <= line < len(txns):
        raise HTTPException(404, "No such line on this bill")
    t = txns[line]
    if t.get("type") != "debit" or not t.get("amount"):
        raise HTTPException(400, "Only a spend can go into a group")
    ref = f"bill:{bill.id}:{line}"
    if db.query(Expense.id).filter(Expense.card_ref == ref).first():
        raise HTTPException(400, "This spend is in a group already")
    # Entered by hand already (same amount, within 2 days): tied to this line
    # instead of a second copy
    have = _entered(db, caller, t)
    if have is not None:
        have.card_ref = ref
        db.commit()
        g = db.get(Group, have.group_id)
        return {"group_id": g.id, "group": g.name, "created": False, "expense_id": have.id,
                "already": have.title or have.venue or "an expense"}
    me = caller.name
    people = clean_people(payload.people, me)
    if not people:
        raise HTTPException(400, "Pick who it's shared with")
    day = (t.get("date") or "")[:10]
    if len(day) != 10:
        raise HTTPException(400, "This spend has no date")
    # the group for that day: an active one of the caller's, else a new one
    g, created, names = into_date_group(db, caller, day, people, background_tasks)
    group_id = g.id
    split = [me, *people] if payload.with_me else people
    split = [names.get(n.lower(), n) for n in split]
    amount = round(float(t["amount"]), 2)
    shares = None
    if payload.shares:
        shares = {names.get(k.lower(), k): round(float(v), 2) for k, v in payload.shares.items() if v and float(v) > 0}
        if payload.with_me and me not in shares:
            shares[names.get(me.lower(), me)] = round(amount - sum(shares.values()), 2)
        if abs(sum(shares.values()) - amount) > 1 or any(v < 0 for v in shares.values()):
            raise HTTPException(400, f"The shares add up to ₹{sum(shares.values()):,.2f}, not ₹{amount:,.2f}")
    import card_details
    title = (card_details.renamed(db, [t.get("description")]).get(t.get("description"))
             or card_details.merchant_name(t.get("description") or "") or "Card spend")
    e = create_expense(ExpenseCreate(
        group_id=group_id, date=day, title=title, amount=amount, paid_by=names.get(me.lower(), me),
        participants=",".join(shares.keys() if shares else split), divider=len(shares or split),
        split_json=json.dumps(shares) if shares else None, payment_mode="credit_card",
        category=t.get("category"), subcategory=t.get("subcategory"),
        notes=f"From the card bill: {t.get('description') or ''}"[:500], recorded_by=me), background_tasks, db, caller)
    row = db.get(Expense, e.id)
    row.card_ref = ref
    db.commit()
    return {"group_id": group_id, "group": g.name, "created": created, "expense_id": e.id}

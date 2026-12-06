"""The same spend passed on to the same person twice - kept as one loan.

A card spend can reach someone more than once: passed on from the card
bill and again from the monthly group it was merged into, as a guest's
share and again from the bill, or tapped twice. Loans between the same two
people are compared:

  1. close enough to be the same at all - the same thing passed on (the
     same card_ref, or a bill line and the group expense made from it), or
     the same amount (to 2%) within 3 days
  2. then the AI is shown both - merchant, what the spend said, amounts,
     dates - and says whether they're one purchase or two (two coffees at
     the same place on different days are two). With no AI, only the
     certain cases count: the same thing passed on, or the same merchant,
     amount and day.

find() is asked before a pass-on is saved; repair() once over what's saved.
"""
from __future__ import annotations

import json
import re

JOB = "loan-dupes-v1"
_AMOUNT_GAP = 0.02        # a rupee or two of rounding apart
_DAYS = 3


def _day(s):
    from datetime import date
    try:
        return date.fromisoformat((s or "")[:10])
    except ValueError:
        return None


def _key(s: str) -> str:
    return re.sub(r"[^a-z]", "", (s or "").lower())


def facts(db, loan) -> dict:
    """What the loan was for, as far as the app knows."""
    from models import CreditCardStatement, Expense
    import card_details
    out = {"id": loan.id, "amount": round(loan.principal or 0, 2), "date": loan.start_date,
           "note": (loan.note or "")[:200], "ref": loan.card_ref, "merchant": None, "spend": None,
           "spend_amount": None, "linked": set()}
    ref = loan.card_ref or ""
    if m := re.fullmatch(r"bill:(\d+):(\d+)", ref):
        b = db.get(CreditCardStatement, int(m.group(1)))
        try:
            t = (json.loads(b.details_json or "{}").get("transactions") or [])[int(m.group(2))] if b else None
        except (ValueError, IndexError):
            t = None
        if t:
            out.update(spend=(t.get("description") or "")[:120], spend_amount=t.get("amount"),
                       merchant=t.get("venue") or card_details.merchant_name(t.get("description") or ""),
                       date=(t.get("date") or loan.start_date or "")[:10])
        for (eid,) in db.query(Expense.id).filter(Expense.card_ref == ref):
            out["linked"].add(f"exp:{eid}")
    elif m := re.fullmatch(r"exp:(\d+)", ref):
        e = db.get(Expense, int(m.group(1)))
        if e:
            out.update(spend=" · ".join(x for x in (e.title, e.venue, e.merchant) if x)[:120],
                       spend_amount=e.amount, merchant=e.merchant or e.venue or e.title,
                       date=(e.date or loan.start_date or "")[:10])
            if e.card_ref:
                out["linked"].add(e.card_ref)
    if not out["merchant"]:
        out["merchant"] = re.split(r" · |\(|-", out["note"] or "")[0].strip()[:60] or None
    if ref:
        out["linked"].add(ref)
    return out


def _close(a: dict, b: dict) -> bool:
    if a["linked"] & b["linked"]:
        return True
    hi = max(a["amount"], b["amount"]) or 1
    da, db_ = _day(a["date"]), _day(b["date"])
    return (abs(a["amount"] - b["amount"]) <= max(2, _AMOUNT_GAP * hi)
            and da is not None and db_ is not None and abs((da - db_).days) <= _DAYS)


def _certain(a: dict, b: dict) -> bool:
    if a["linked"] & b["linked"] and abs(a["amount"] - b["amount"]) <= 1:
        return True
    da, db_ = _day(a["date"]), _day(b["date"])
    return bool(_key(a["merchant"])[:5] and _key(a["merchant"])[:5] == _key(b["merchant"])[:5]
                and abs(a["amount"] - b["amount"]) <= 1 and da and db_ and abs((da - db_).days) <= 1)


_SYSTEM = (
    "You check a personal money app's loans. The user passes card spends on to friends; each becomes a loan "
    "the friend owes. Sometimes the SAME purchase gets passed on to the SAME friend twice (from the card bill "
    "and again from a group, or tapped twice). Given two loans to one friend, say if they are the same purchase. "
    "Same merchant (names can be written differently: 'ZOMATO LTD' / 'Zomato', a UPI name vs the shop), "
    "amounts equal or one including EMI interest/GST, dates within a few days -> same. Different merchants, or "
    "the same merchant on clearly different days/amounts (two separate orders) -> different. "
    'Reply as JSON: {"same": true|false, "why": "<one short sentence>"}'
)


def _show(f: dict) -> dict:
    return {k: f[k] for k in ("merchant", "spend", "spend_amount", "amount", "date", "note")}


def same(a: dict, b: dict) -> tuple[bool, str]:
    """Whether two loans' facts are one purchase, and why."""
    import ai_text
    if ai_text.available():
        try:
            r = ai_text.chat_json(_SYSTEM, json.dumps({"loan_a": _show(a), "loan_b": _show(b)}, default=str),
                                  temperature=0, timeout=20)
            return bool(r.get("same")), str(r.get("why") or "")[:200]
        except Exception as e:
            print(f"[loan-dupes] AI check failed, rules only: {str(e)[:100]}")
    if _certain(a, b):
        return True, "same spend, amount and day"
    return False, ""


def _between(db, lender: str, borrower: str):
    from models import Loan
    return (db.query(Loan).filter(Loan.lender.ilike(lender.strip()), Loan.borrower.ilike(borrower.strip()))
            .order_by(Loan.id).all())


def find(db, lender: str, borrower: str, new) -> tuple[object, str] | None:
    """An existing loan to `borrower` that `new` (an unsaved Loan) repeats, and why."""
    nf = facts(db, new)
    for old in _between(db, lender, borrower):
        if new.card_ref and old.card_ref == new.card_ref:
            return old, "the same spend, passed on to them already"
        of = facts(db, old)
        if _close(nf, of):
            ok, why = same(nf, of)
            if ok:
                return old, why
    return None


def _guest_loan(db, loan) -> bool:
    from models import Expense
    m = re.fullmatch(r"exp:(\d+)", loan.card_ref or "")
    e = db.get(Expense, int(m.group(1))) if m else None
    import expense_guests
    return bool(e and any(g.get("loan_id") == loan.id for g in expense_guests.parse(e.guests)))


def _removable(db, loan) -> bool:
    from models import LoanPayment
    return (not loan.payments and not _guest_loan(db, loan)
            and not db.query(LoanPayment.id).filter(LoanPayment.settlement_ref == f"setoff:{loan.id}").first())


def repair() -> dict:
    """Once: copies already saved - for each pair judged the same, the one
    with repayments (or a guest's share, or an EMI plan, or the older) stays,
    the other goes, if nothing was paid on it. A pair where both have
    repayments is left for the user."""
    from database import get_session_factory
    from models import JobRun, Loan
    db = get_session_factory()()
    out = {"checked": 0, "removed": 0}
    try:
        import ai_text
        if db.get(JobRun, JOB) or not ai_text.available():
            return out                     # without the AI, wait for a run that has it
        pairs: dict[tuple, list] = {}
        for l in db.query(Loan).order_by(Loan.id).all():
            pairs.setdefault((l.lender.strip().lower(), l.borrower.strip().lower()), []).append(l)
        for loans in pairs.values():
            if not any(l.card_ref for l in loans):
                continue
            fs = {l.id: facts(db, l) for l in loans}
            gone = set()
            for i, a in enumerate(loans):
                for b in loans[i + 1:]:
                    if a.id in gone or b.id in gone or not (a.card_ref or b.card_ref):
                        continue
                    if not _close(fs[a.id], fs[b.id]):
                        continue
                    out["checked"] += 1
                    ok, why = same(fs[a.id], fs[b.id])
                    if not ok:
                        continue
                    rank = lambda l: (bool(l.payments), _guest_loan(db, l), bool(l.emi_plan), -l.id)
                    keep, drop = sorted((a, b), key=rank, reverse=True)
                    if not _removable(db, drop):
                        print(f"[loan-dupes] loans {a.id} and {b.id} look the same but both have payments - left")
                        continue
                    if keep.card_ref and keep.card_ref == drop.card_ref and abs(keep.principal - drop.principal) > 1:
                        # two parts of one line passed on to them: one loan for the sum
                        keep.principal = round(keep.principal + drop.principal, 2)
                        print(f"[loan-dupes] loan {drop.id} added into {keep.id} (same line, more of it)")
                    else:
                        print(f"[loan-dupes] loan {drop.id} repeats {keep.id} ({why}) - removed")
                    db.delete(drop)
                    gone.add(drop.id)
                    out["removed"] += 1
        db.add(JobRun(name=JOB, source="startup", result=json.dumps(out)))
        db.commit()
        print(f"[loan-dupes] {out}")
        return out
    except Exception as e:
        db.rollback()
        print(f"[loan-dupes] repair failed: {e}")
        return out
    finally:
        db.close()

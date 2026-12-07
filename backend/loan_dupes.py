"""A card spend passed on as a loan to someone who already has it - kept as one.

Before a pass-on is saved, the person's loans from you are looked at: one
with the same amount (to a rupee) and the same merchant is the same spend,
and stays the only loan for it. The same bill line passed on to them again
is that loan too (more of it is added into it - routers/loans.create_loan).

A merchant is known by every name the app has for it - the card line's
place and cleaned-up description, the group expense's merchant, venue and
title, the start of the loan's note - and two loans match when any of
their names match ("ZOMATO LTD GURGAON" and "Zomato" both read "zomato").
"""
from __future__ import annotations

import json
import re


def refs(loan) -> list[str]:
    """Everything the loan passes on: its card_ref and its also_refs."""
    return [r for r in [loan.card_ref, *(loan.also_refs or "").split(",")] if r]


def attach(loan, ref: str | None) -> None:
    """`ref` (a bill line, an expense) is passed on by this loan too."""
    if not ref or ref in refs(loan):
        return
    if not loan.card_ref:
        loan.card_ref = ref
    else:
        loan.also_refs = ",".join([*(loan.also_refs or "").split(","), ref]).strip(",")


def _key(s: str | None) -> str:
    return re.sub(r"[^a-z]", "", (s or "").lower())


def names(db, loan) -> set[str]:
    """Every name the app has for what the loan was for, as keys."""
    from models import CreditCardStatement, Expense
    import card_details
    out = []
    ref = loan.card_ref or ""
    if m := re.fullmatch(r"bill:(\d+):(\d+)", ref):
        b = db.get(CreditCardStatement, int(m.group(1)))
        try:
            t = (json.loads(b.details_json or "{}").get("transactions") or [])[int(m.group(2))] if b else None
        except (ValueError, IndexError):
            t = None
        if t:
            out += [t.get("venue"), card_details.merchant_name(t.get("description") or ""),
                    card_details.renamed(db, [t.get("description")]).get(t.get("description"))]
        for e in db.query(Expense).filter(Expense.card_ref == ref):
            out += [e.merchant, e.venue, e.title]
    elif m := re.fullmatch(r"exp:(\d+)", ref):
        e = db.get(Expense, int(m.group(1)))
        if e:
            out += [e.merchant, e.venue, e.title]
    head = re.split(r" · |\(", loan.note or "")[0].strip()
    if head:
        out += [card_details.merchant_name(head), re.sub(r"^share of ", "", head, flags=re.I)]
    return {k for k in map(_key, out) if len(k) >= 3}


def _same_merchant(a: set[str], b: set[str]) -> bool:
    return any(x == y or (min(len(x), len(y)) >= 4 and (x in y or y in x)) for x in a for y in b)


def find(db, lender: str, borrower: str, new) -> tuple[object, str] | None:
    """The loan to `borrower` that `new` (an unsaved Loan) repeats, and why."""
    from models import Loan
    mine = None
    for old in (db.query(Loan).filter(Loan.lender.ilike(lender.strip()), Loan.borrower.ilike(borrower.strip()))
                .order_by(Loan.id)):
        if new.card_ref and new.card_ref in refs(old):
            return old, "this spend is passed on to them already"
        if abs((old.principal or 0) - (new.principal or 0)) > 1:
            continue
        mine = mine if mine is not None else names(db, new)
        if mine and _same_merchant(mine, names(db, old)):
            return old, f"same amount and merchant as a loan already there (₹{old.principal:,.2f})"
    return None

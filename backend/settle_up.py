"""A transfer recorded from the dashboard, settled where each debt lives.

The dashboard's figure for a person is one number netted from every shared
group, open loan and unpaid bill share (frontend utils/balances.js). A
payment recorded against that number used to land whole in the one group
owing the most. Two things went wrong:
  - the loan and the bill shares it paid stayed open on their own screens,
    and the groups it overpaid showed the payer as owed;
  - in a group of more than two, the settle-up maths re-routes an
    overpayment through other members' debts, so part of it vanished from
    between the two people altogether. Utkarsh paid Anukul the Rs 6,467.92
    the dashboard showed; it went into "19 sep 26", where he owed about
    Rs 1,939, and Rs 1,247 of it stopped counting between them.

settle() spreads the transfer instead, each piece no larger than the debt
it pays, in this order - each one paid off before the next, the last one
reached part-paid:
  1. their loans, each EMI of an EMI loan and their recurring-bill shares,
     all together by due date, soonest (or most overdue) first - ₹165 of
     a ₹167 share leaves ₹2 due on it;
  2. each group where they owe, oldest group first (by its first expense);
  4. anything left is an overpayment: a loan from the payer, due at once
     (Loan.settlement_ref ties it to the transfer).
Loans either side marked no_setoff are never netted against groups.
When the transfer settles everything between the two, what the receiver
owes the payer is netted off too - a payment the other way in that group,
their bill shares paid, their loan repaid - each kind against the payer's
debts of the same kind, so every screen shows square. A part-payment
moves only the cash.
Every piece carries one settlement_ref, so undo() reverses the lot - the
payment list shows it as one entry (routers/payments.payments_between).
"""
from __future__ import annotations

import uuid
from datetime import date as _date

from fastapi import HTTPException

from models import (ChargePayment, Group, Loan, LoanPayment, Payment, RecurringBill, RecurringCharge, User,
                    pay_charge, recheck_charge)


def _same(a: str | None, b: str | None) -> bool:
    return (a or "").strip().lower() == (b or "").strip().lower()


def _shared_groups(db, caller: User, frm: str, to: str) -> list[Group]:
    """The groups the dashboard's figure comes from (stats.compute_friend_
    balances): active, shared, the caller's - with both people in them."""
    from auth import caller_groups
    out = []
    for g in caller_groups(db, caller, shared_only=True, active_only=True):
        names = {m.name.lower() for m in g.members}
        if frm.lower() in names and to.lower() in names:
            out.append(g)
    return out


def _credit_group(groups: list[Group]) -> Group:
    """Where an overpayment waits as credit: a group of just the two, where
    the settle-up maths can't hand it to a third member; else the busiest."""
    from routers.payments import _busiest_group
    pairs = [g for g in groups if len(g.members) == 2]
    return _busiest_group(pairs or groups)


def _charge_due(c: RecurringCharge) -> str:
    """When a bill share is due: its month's due day (the next month's when
    that comes before the billing day), else the day it was billed."""
    y, m = (int(x) for x in c.period.split("-"))
    bill_day = c.bill.day_of_month or 1
    due_day = c.bill.due_day
    if due_day and due_day < bill_day:
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return f"{y:04d}-{m:02d}-{(due_day or bill_day):02d}"


def started(g: Group) -> str:
    """When a group began - its earliest expense, else when it was made.
    "Oldest group first" goes by this."""
    dates = [e.date for e in g.expenses if e.date]
    if dates:
        return min(dates)
    return g.created_at.date().isoformat() if g.created_at else "9999"


def settle(db, caller: User, frm: str, to: str, amount: float, when: str | None,
           note: str | None) -> Payment:
    """Record frm paying to `amount`, spread as above. Returns the piece that
    stands for the whole transfer in lists (amount = its part; the transfer
    itself is settlement_amount). The caller commits."""
    from loan_calc import outstanding
    from routers.stats import _pairwise_group_debts

    if _same(frm, to):
        raise HTTPException(400, "A payment needs two different people")
    groups = _shared_groups(db, caller, frm, to)
    if not groups:
        raise HTTPException(400, f"{frm} and {to} have no active group in common")
    when = when or _date.today().isoformat()
    ref = uuid.uuid4().hex
    amount = round(float(amount), 2)
    party = _same(caller.name, frm) or _same(caller.name, to)
    rows: list[Payment] = []

    def pay(g: Group, a: str, b: str, amt: float, primary: bool) -> Payment:
        names = {m.name.lower(): m.name for m in g.members}
        p = Payment(group_id=g.id, from_member=names[a.lower()], to_member=names[b.lower()],
                    amount=round(amt, 2), date=when, settlement_ref=ref,
                    settlement_amount=amount if primary else None,
                    note=note if primary else f"Netted in {frm}'s ₹{amount:,.0f} payment to {to}")
        db.add(p)
        rows.append(p)
        return p

    owed_by_payer, owed_by_receiver = [], []      # (order, kind, obj, amount)
    for g in groups:
        d = _pairwise_group_debts(g)
        net = sum(v for (a, b), v in d.items() if _same(a, frm) and _same(b, to)) \
            - sum(v for (a, b), v in d.items() if _same(a, to) and _same(b, frm))
        if net > 0.01:
            owed_by_payer.append(((2, started(g)), "group", g, net))
        elif net < -0.01:
            owed_by_receiver.append(((2, started(g)), "group", g, -net))
    if party:   # loans and bills are only theirs to settle
        for c in (db.query(RecurringCharge).join(RecurringBill)      # active bills, as /loans/ counts them
                  .filter(RecurringCharge.paid == False, RecurringBill.active == True).all()):  # noqa: E712
            if c.due <= 0.01:
                continue
            if _same(c.member, frm) and _same(c.bill.payer, to):
                owed_by_payer.append(((1, _charge_due(c)), "charge", c, c.due))
            elif _same(c.member, to) and _same(c.bill.payer, frm):
                owed_by_receiver.append(((1, _charge_due(c)), "charge", c, c.due))
        for l in db.query(Loan).all():
            o = outstanding(l)
            if o["total_due"] <= 0.01:
                continue
            # An EMI loan is each open instalment on its own date (a payment
            # to the loan pays its earliest instalment first), so next
            # month's EMI waits behind a bill due sooner
            parts = [(i["date"], i["balance"]) for i in o.get("installments") or [] if i["balance"] > 0.01] \
                or [(o.get("next_due_date") or l.due_date or "", o["total_due"])]
            for when_due, amt in parts:
                if _same(l.borrower, frm) and _same(l.lender, to):
                    owed_by_payer.append(((1, when_due), "loan", l, amt))
                elif _same(l.borrower, to) and _same(l.lender, frm) and not l.no_setoff:
                    # (a loan kept apart from groups is never netted here)
                    owed_by_receiver.append(((1, when_due), "loan", l, amt))

    def clear(kind, obj, amt, payer, receiver, primary):
        if kind == "group":
            pay(obj, payer, receiver, amt, primary)
        elif kind == "charge":
            pay_charge(obj, amt, when, ref)       # a month can be part-paid: ₹165 of ₹167
        else:
            db.add(LoanPayment(loan_id=obj.id, amount=round(amt, 2), date=when, settlement_ref=ref))

    # The order money goes: loans, EMIs and bill shares together, soonest
    # due first (overdue ones first of all), then groups, oldest first -
    # each paid off before the next, the last one reached part-paid.
    todo = [list(x) for x in sorted(owed_by_payer, key=lambda x: x[0])]   # [order, kind, obj, still owed]

    # Debts the other way are only netted off when this settles everything
    # between the two - then every screen has to show square, and the
    # groups where the receiver owes are cleared against the payer's. A
    # part-payment moves only the cash, in the order above: netting it too
    # reshuffled groups the person never paid towards. Even when netting,
    # each kind only cancels its own kind (group against group, bill
    # against bill) - pooled, a ₹334 payment once marked ₹767 of Netflix paid.
    recv = [list(x) for x in owed_by_receiver]                            # [order, kind, obj, still owed]
    total = sum(x[3] for x in owed_by_payer) - sum(x[3] for x in owed_by_receiver)
    credit: dict[str, float] = {}
    if amount >= total - 1:
        # Only as much of the receiver's side as the payer's debts need
        # beyond the cash - the rest stays where it is, a loan still a loan.
        # Clearing all of it parked the difference as credit in a group:
        # Anukul's ₹18,372 of loans from Anjali, netted against ₹12,000-odd of
        # groups, came out as "₹8,437 owed in 08 nov 26". Groups are netted
        # first, then bill shares, loans last, so loans are what's left open.
        # Loans netted the oldest taken first (then each EMI by its date): a
        # ₹10,000 loan from 8 Nov was once cleared ahead of one from 16 Sep
        # only because it fell due sooner.
        budget = round(sum(x[3] for x in owed_by_payer) - amount, 2)
        rank = {"group": 0, "charge": 1, "loan": 2}
        taken = lambda x: (x[2].start_date or "") if x[1] == "loan" else ""   # noqa: E731
        for x in sorted(recv, key=lambda x: (rank[x[1]], taken(x), x[0])):
            _, kind, obj, amt = x
            part = round(min(amt, budget), 2)
            if part <= 0.01:
                break
            clear(kind, obj, part, to, frm, False)
            credit[kind] = credit.get(kind, 0) + part
            x[3] = round(amt - part, 2)
            budget -= part

    def take(item, budget: float) -> float:
        """Pay `item` out of `budget`; returns how much it used."""
        _, kind, obj, amt = item
        if amt <= 0.01 or budget <= 0.01:
            return 0.0
        part = round(min(budget, amt), 2)
        clear(kind, obj, part, frm, to, True)
        item[3] = round(amt - part, 2)
        return part

    for item in todo:                         # 1. netting, kind by kind
        credit[item[1]] = credit.get(item[1], 0) - take(item, credit.get(item[1], 0))
    spare = sum(v for v in credit.values() if v > 0.01)
    for item in todo:                         # 2. the other person owed more of a kind than
        spare -= take(item, spare)            #    they're owed in it: still netted, books balance
    cash = amount
    for item in todo:                         # 3. the cash
        cash -= take(item, cash)
    left = round(cash + spare, 2)
    if left > 0.01:
        # Paid more than everything: it settles everything - what `to` owed
        # in groups and bill shares is cleared too, and joins the extra in
        # the one loan. Anjali owed ₹5,878 net (₹6,490 in some groups, Anukul
        # ₹612 in others) and paid ₹10,000: every group square, ₹4,122 a loan.
        # Loans `to` already owed stay the loans they are.
        for x in recv:
            if x[1] in ("group", "charge") and x[3] > 0.01:
                clear(x[1], x[2], x[3], to, frm, False)
                left = round(left + x[3], 2)
                x[3] = 0.0
        # More than everything owed: the extra is a loan - `to` owes it back,
        # due now - not credit left in a group. Credit in a group read as
        # "you owe in 07 dec 26" for money that was never that group's.
        lent_on = (when or "")[:10]
        db.add(Loan(lender=frm, borrower=to, principal=left, has_interest=False, start_date=lent_on,
                    due_date=lent_on, settlement_ref=ref, created_by=caller.name,
                    note=f"Overpaid: {frm} paid {to} ₹{amount:,.0f} on {lent_on}, ₹{left:,.0f} more than was owed"))
    if not any(p.settlement_amount is not None for p in rows):
        # Paid only loans and bills: a zero piece still stands for the
        # transfer in the group payment lists, and carries its ref.
        pay(_credit_group(groups), frm, to, 0.0, True)
    db.flush()
    return min((p for p in rows if p.settlement_amount is not None), key=lambda p: p.id)


def undo(db, ref: str) -> None:
    """Take a settlement back entirely: its group payments go, the loan
    repayments it made go, the bill shares it paid are unpaid again."""
    db.query(Payment).filter(Payment.settlement_ref == ref).delete(synchronize_session="fetch")
    db.query(LoanPayment).filter(LoanPayment.settlement_ref == ref).delete(synchronize_session="fetch")
    for l in db.query(Loan).filter(Loan.settlement_ref == ref).all():     # the overpayment it made
        db.delete(l)
    for cp in db.query(ChargePayment).filter(ChargePayment.settlement_ref == ref).all():
        charge = cp.charge
        charge.payments.remove(cp)
        recheck_charge(charge)
    for c in db.query(RecurringCharge).filter(RecurringCharge.settlement_ref == ref).all():
        c.paid, c.paid_on, c.settlement_ref = False, None, None     # paid whole, before part-payments
    db.flush()


def describe(db, ref: str) -> str:
    """What a settlement covered, for the activity feed."""
    pays = db.query(Payment).filter(Payment.settlement_ref == ref).all()
    groups = {p.group_id for p in pays if p.amount > 0.01}
    loans = db.query(LoanPayment).filter(LoanPayment.settlement_ref == ref).count()
    bills = len({cp.charge_id for cp in db.query(ChargePayment).filter(ChargePayment.settlement_ref == ref)}) \
        + db.query(RecurringCharge).filter(RecurringCharge.settlement_ref == ref).count()
    parts = []
    if groups:
        parts.append(f"{len(groups)} group{'s' if len(groups) != 1 else ''}")
    if loans:
        parts.append("a loan" if loans == 1 else f"{loans} loans")
    if bills:
        parts.append(f"{bills} bill share{'s' if bills != 1 else ''}")
    return ", ".join(parts)


def _loan_at(loan: Loan, day: str, keep) -> dict | None:
    """The loan as it stood on `day` with only the payments keep() accepts.
    None when it can't be told: its balance was set by hand on a later date."""
    from types import SimpleNamespace
    from loan_calc import emi_plan, outstanding
    if any((x.get("opening_date") or "") >= day for x in emi_plan(loan)):
        return None
    snap = SimpleNamespace(principal=loan.principal, has_interest=loan.has_interest, rate_pct=loan.rate_pct,
                           due_date=loan.due_date, emi_plan=loan.emi_plan, payments=[p for p in loan.payments if keep(p)])
    return outstanding(snap, _date.fromisoformat(day))


def loan_effect(loan: Loan, pays: list[LoanPayment]) -> dict:
    """What these payments (one transfer's) did to the loan: what was left
    on it right after them, and the EMIs they finished."""
    ids = {p.id for p in pays}
    last = max(pays, key=lambda p: p.id)
    day = (last.date or "")[:10]
    upto = lambda p: ((p.date or "")[:10], p.id) <= (day, last.id)      # noqa: E731
    now, was = _loan_at(loan, day, upto), _loan_at(loan, day, lambda p: upto(p) and p.id not in ids)
    emis = [a["date"] for b, a in zip(was["installments"], now["installments"])
            if a["paid"] and not b["paid"]] if now and was else []
    return {"left": now["total_due"] if now else None, "emis": emis}


def breakdown(db, leads: list[Payment]) -> dict[str, list[dict]]:
    """ref -> everything that transfer paid: loans (with what was left on each
    right after it, and the EMIs it finished), bill shares, groups, and any
    extra that became a loan. `set_off` marks what the receiver owed the
    payer, cancelled rather than paid: the rest less those is the transfer.
    Only for transfers the caller is a side of - loans and bills are private."""
    by_ref = {p.settlement_ref: p for p in leads if p.settlement_ref}
    out: dict[str, list[dict]] = {r: [] for r in by_ref}
    if not by_ref:
        return out
    refs = list(by_ref)

    loans: dict[tuple[str, int], list[LoanPayment]] = {}
    for lp in db.query(LoanPayment).filter(LoanPayment.settlement_ref.in_(refs)).all():
        loans.setdefault((lp.settlement_ref, lp.loan_id), []).append(lp)
    for (ref, _), lps in loans.items():
        loan = lps[0].loan
        out[ref].append({"kind": "loan", "id": loan.id, "date": loan.start_date, "note": loan.note,
                         "amount": round(sum(p.amount for p in lps), 2), "principal": loan.principal,
                         **loan_effect(loan, lps),
                         "set_off": _same(loan.lender, by_ref[ref].from_member)})

    bills: dict[tuple[str, int], list] = {}        # (ref, charge) -> [charge, amount]
    for cp in db.query(ChargePayment).filter(ChargePayment.settlement_ref.in_(refs)).all():
        bills.setdefault((cp.settlement_ref, cp.charge_id), [cp.charge, 0.0])[1] += cp.amount
    for c in db.query(RecurringCharge).filter(RecurringCharge.settlement_ref.in_(refs)).all():
        if not c.payments:                          # paid whole, before part-payments were kept
            bills.setdefault((c.settlement_ref, c.id), [c, c.share])
    for (ref, _), (c, amt) in bills.items():
        out[ref].append({"kind": "bill", "id": c.bill_id, "title": c.bill.title, "period": c.period,
                         "amount": round(amt, 2), "share": c.share,
                         "set_off": _same(c.bill.payer, by_ref[ref].from_member)})

    for p in db.query(Payment).filter(Payment.settlement_ref.in_(refs), Payment.amount > 0.01).all():
        out[p.settlement_ref].append({"kind": "group", "id": p.group_id, "title": p.group.name, "amount": p.amount,
                                      "set_off": not _same(p.from_member, by_ref[p.settlement_ref].from_member)})
    for l in db.query(Loan).filter(Loan.settlement_ref.in_(refs)).all():
        out[l.settlement_ref].append({"kind": "extra", "id": l.id, "amount": l.principal, "set_off": False})

    rank = {"loan": 0, "bill": 1, "group": 2, "extra": 3}
    for rows in out.values():
        rows.sort(key=lambda r: (rank[r["kind"]], r["kind"] == "loan" and (r["left"] is None or r["left"] >= 1),
                                 r.get("date") or r.get("period") or "", r["id"]))
    return out

"""Loans, borrowings and recurring shared bills.

Kept out of the group ledger on purpose: a loan isn't a group expense and a
subscription isn't a one-off. What people owe through here still reaches
Home's You Owe / Owed to You totals - see GET /loans/, whose `totals` the
frontend adds to the group-derived ones.
"""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from auth import caller_groups, current_user, is_member
from database import get_db
from emailer import send_notice
from loan_calc import emi_plan, outstanding
from models import Group, Loan, LoanPayment, RecurringBill, RecurringCharge, User, pay_charge

router = APIRouter(prefix="/loans", tags=["loans"])


def _known_people(db: Session, caller: User) -> dict[str, str]:
    """lower-name -> display name of everyone who shares a group with the
    caller (and the caller). See _resolve_person for who else is allowed."""
    people = {caller.name.lower(): caller.name}
    for g in caller_groups(db, caller, history=False):
        for m in g.members:
            people.setdefault(m.name.lower(), m.name)
    return people


def _resolve_person(db: Session, people: dict[str, str], raw: str) -> str | None:
    """A name a loan or bill may use, or None if it must be refused.

    Someone the caller shares a group with resolves to their display name.
    A name that isn't an account at all is a new person and is accepted as
    typed - there's no one signed in under it to see the debt. A name that
    IS someone's account but shares no group with the caller is refused:
    otherwise anyone could put a debt in front of a stranger.
    """
    name = (raw or "").strip()
    if not name or len(name) > 100:
        return None
    known = people.get(name.lower())
    if known:
        return known
    if db.query(User).filter(User.name.ilike(name)).first():
        return None
    return name


def _same(a: str, b: str) -> bool:
    return a.strip().lower() == b.strip().lower()


class EmiItem(BaseModel):
    pct: float                 # share of the principal, in percent
    date: str                  # when this instalment is due


class LoanCreate(BaseModel):
    role: str                  # "lent" (caller is the lender) | "borrowed"
    other: str
    amount: float
    start_date: Optional[str] = None      # the date the loan was taken - optional
    due_date: Optional[str] = None        # required unless there's an EMI plan
    interest: bool = False
    note: Optional[str] = None
    emi: Optional[list[EmiItem]] = None   # optional payment plan
    interest_day: Optional[int] = None    # day of month interest is charged on overdue EMIs
    card_ref: Optional[str] = None        # "bill:<id>:<line>" - a credit card transaction passed on

    @field_validator("amount")
    @classmethod
    def positive(cls, v):
        if v <= 0:
            raise ValueError("amount must be positive")
        return round(v, 2)

    @field_validator("role")
    @classmethod
    def role_ok(cls, v):
        if v not in ("lent", "borrowed"):
            raise ValueError("role must be 'lent' or 'borrowed'")
        return v


class RepayIn(BaseModel):
    amount: float
    date: Optional[str] = None

    @field_validator("amount")
    @classmethod
    def positive(cls, v):
        if v <= 0:
            raise ValueError("amount must be positive")
        return round(v, 2)


class BillCreate(BaseModel):
    title: str
    amount: float
    members: list[str]         # the other people sharing it; the caller pays
    day_of_month: int = 1
    due_day: Optional[int] = None

    @field_validator("amount")
    @classmethod
    def positive(cls, v):
        if v <= 0:
            raise ValueError("amount must be positive")
        return round(v, 2)


class BillRepayIn(BaseModel):
    member: str
    amount: float

    @field_validator("amount")
    @classmethod
    def positive(cls, v):
        if v <= 0:
            raise ValueError("amount must be positive")
        return round(v, 2)


class BillDayIn(BaseModel):
    day_of_month: Optional[int] = None
    due_day: Optional[int] = None         # 0 clears it

    @field_validator("day_of_month", "due_day")
    @classmethod
    def in_range(cls, v):
        if v is not None and v != 0 and not 1 <= v <= 28:
            raise ValueError("Day of month must be 1-28")
        return v


def _iso(s: str, what: str) -> str:
    try:
        return date.fromisoformat(s).isoformat()
    except (TypeError, ValueError):
        raise HTTPException(400, f"{what} must be a date (YYYY-MM-DD)")


def _netted(loan: Loan, ref: str | None) -> bool:
    """A repayment that was no cash of the borrower's: a set-off, or a
    dashboard settle-up where the lender was the one paying - the loan then
    went against what the lender owed in groups."""
    if not ref:
        return False
    if ref.startswith("setoff:"):
        return True
    from sqlalchemy.orm import object_session
    from models import Payment
    p = (object_session(loan).query(Payment)
         .filter(Payment.settlement_ref == ref, Payment.settlement_amount != None).first())  # noqa: E711
    return bool(p) and (p.from_member or "").strip().lower() == (loan.lender or "").strip().lower()


def _loan_out(loan: Loan) -> dict:
    from settle_up import loan_effect
    o = outstanding(loan)
    return {
        "id": loan.id, "lender": loan.lender, "borrower": loan.borrower,
        "principal": loan.principal, "has_interest": loan.has_interest,
        "rate_pct": loan.rate_pct, "start_date": loan.start_date,
        "due_date": loan.due_date, "note": loan.note,
        "interest_day": loan.interest_day, "emi": bool(emi_plan(loan)), "card_ref": loan.card_ref, "card_bank": loan.card_bank, "card_last4": loan.card_last4, "also_refs": [r for r in (loan.also_refs or "").split(",") if r],
        "no_setoff": bool(loan.no_setoff), "overpaid": bool(loan.settlement_ref), **o,
        "paid": o["total_due"] <= 0.01,
        "payments": [{"id": p.id, "amount": p.amount, "date": p.date, "ref": p.settlement_ref,
                      "set_off": (p.settlement_ref or "").startswith("setoff:"),
                      "netted": _netted(loan, p.settlement_ref), **loan_effect(loan, [p])} for p in loan.payments],
    }


def _bill_out(bill: RecurringBill) -> dict:
    return {
        "id": bill.id, "title": bill.title, "amount": bill.amount, "payer": bill.payer,
        "members": [m for m in bill.members.split(",") if m],
        "day_of_month": bill.day_of_month, "due_day": bill.due_day, "active": bill.active,
        "charges": [
            {"id": c.id, "period": c.period, "member": c.member, "share": c.share,
             "paid": c.paid, "paid_on": c.paid_on, "due": c.due,
             "paid_so_far": round(c.share - c.due, 2) if not c.paid else c.share,
             # each payment towards it; one ticked paid by hand is a single payment of the share
             "payments": [{"id": f"cp{p.id}", "amount": p.amount, "date": p.date, "ref": p.settlement_ref}
                          for p in c.payments]
             or ([{"id": f"c{c.id}", "amount": c.share, "date": c.paid_on, "ref": c.settlement_ref}] if c.paid else [])}
            for c in sorted(bill.charges, key=lambda c: (c.period, c.member), reverse=True)
        ],
    }


def _set_off(db: Session, me: str, loans: list[Loan]) -> None:
    """Loans running both ways between the caller and one person, cancelled
    out - only when the caller asks (POST /loans/set-off): a new loan from
    someone who owes you is its own loan until then. Mom lent ₹15,000 (₹7,662
    left) and owes ₹7,662 on a purchase passed on to her - set off, nobody
    owes anybody. The smaller side is recorded as repaid on both, oldest
    loans first, each payment tagged with the loan it was set against
    ("setoff:<id>", so deleting that loan takes it back)."""
    today = date.today().isoformat()
    by_person: dict[str, tuple[list, list]] = {}
    for l in loans:
        other = l.lender if _same(l.borrower, me) else l.borrower
        side = by_person.setdefault(other.lower(), ([], []))
        side[0 if _same(l.borrower, me) else 1].append(l)
    changed = False
    for mine, theirs in by_person.values():
        if not (mine and theirs):
            continue
        mine.sort(key=lambda l: (l.start_date or "", l.id))
        theirs.sort(key=lambda l: (l.start_date or "", l.id))
        i = j = 0
        while i < len(mine) and j < len(theirs):
            a, b = outstanding(mine[i])["total_due"], outstanding(theirs[j])["total_due"]
            if a <= 0.01:
                i += 1
                continue
            if b <= 0.01:
                j += 1
                continue
            amt = round(min(a, b), 2)
            db.add(LoanPayment(loan_id=mine[i].id, amount=amt, date=today, settlement_ref=f"setoff:{theirs[j].id}"))
            db.add(LoanPayment(loan_id=theirs[j].id, amount=amt, date=today, settlement_ref=f"setoff:{mine[i].id}"))
            db.flush()
            db.refresh(mine[i])
            db.refresh(theirs[j])
            changed = True
    if changed:
        db.commit()


def _group_side(db: Session, caller: User, loan: Loan) -> tuple[str, str, list[tuple[Group, float]]]:
    """For setting a loan off against groups: (who'd pay in the groups, who'd
    receive, [(group, how much the first owes the second there)]) - the
    groups where the loan's lender owes its borrower, oldest first. Only
    the caller's own loans, and only groups both are in."""
    import settle_up
    from routers.stats import _pairwise_group_debts
    payer, receiver = loan.lender, loan.borrower     # the lender owing in groups pays it back that way
    out = []
    for g in settle_up._shared_groups(db, caller, payer, receiver):
        d = _pairwise_group_debts(g)
        net = sum(v for (a, b), v in d.items() if _same(a, payer) and _same(b, receiver)) \
            - sum(v for (a, b), v in d.items() if _same(a, receiver) and _same(b, payer))
        if net > 0.01:
            out.append((g, round(net, 2)))
    out.sort(key=lambda x: settle_up.started(x[0]))
    return payer, receiver, out


def _group_offer(db: Session, caller: User, loan: Loan, due: float) -> dict | None:
    """How much of this loan the groups could set off, and from where."""
    try:
        _, _, groups = _group_side(db, caller, loan)
    except HTTPException:
        return None
    left, parts = due, []
    for g, net in groups:
        if left <= 0.01:
            break
        amt = round(min(net, left), 2)
        parts.append({"group_id": g.id, "group": g.name, "amount": amt})
        left -= amt
    total = round(sum(x["amount"] for x in parts), 2)
    return {"amount": total, "groups": parts} if total > 0.01 else {"amount": 0, "groups": []}


@router.get("/", response_model=dict)
def list_all(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    sweep_moved(db, caller)
    me = caller.name
    loans = [l for l in db.query(Loan).all() if _same(l.lender, me) or _same(l.borrower, me)]
    # Someone who stopped a bill still sees it - what they owe on it, and
    # once paid, the record that they did.
    bills = [b for b in db.query(RecurringBill).filter(RecurringBill.active == True).all()  # noqa: E712
             if _same(b.payer, me) or any(_same(m, me) for m in b.members.split(","))
             or any(_same(c.member, me) for c in b.charges)]

    owe: dict[str, float] = {}    # what the caller owes, by person
    owed: dict[str, float] = {}   # what the caller is owed, by person
    loan_rows = []
    for l in loans:
        row = _loan_out(l)
        if row["total_due"] > 0.01:
            row["group_set_off"] = _group_offer(db, caller, l, row["total_due"])
        loan_rows.append(row)
        due = row["total_due"]
        if due > 0.01:
            if _same(l.borrower, me):
                owe[l.lender] = owe.get(l.lender, 0) + due
            else:
                owed[l.borrower] = owed.get(l.borrower, 0) + due
    for b in bills:
        for c in b.charges:
            if c.due <= 0.01:
                continue
            if _same(c.member, me):
                owe[b.payer] = owe.get(b.payer, 0) + c.due
            elif _same(b.payer, me):
                owed[c.member] = owed.get(c.member, 0) + c.due

    # loans running both ways with one person: offered as a set-off, never done unasked
    i_owe, they_owe = defaultdict(float), defaultdict(float)
    names: dict[str, str] = {}
    for l, row in zip(loans, loan_rows):
        if row["total_due"] <= 0.01:
            continue
        other = l.lender if _same(l.borrower, me) else l.borrower
        names.setdefault(other.lower(), other)
        (i_owe if _same(l.borrower, me) else they_owe)[other.lower()] += row["total_due"]
    both = [{"person": names[k], "i_owe": round(i_owe[k], 2), "they_owe": round(they_owe[k], 2),
             "set_off": round(min(i_owe[k], they_owe[k]), 2)} for k in i_owe if k in they_owe]

    return {
        "both_ways": both,
        "loans": sorted(loan_rows, key=lambda r: (r["paid"], r["due_date"])),
        "bills": [_bill_out(b) for b in bills],
        "totals": {
            "owe": round(sum(owe.values()), 2), "owed": round(sum(owed.values()), 2),
            "owe_people": sorted(owe), "owed_people": sorted(owed),
        },
    }


class SetOffIn(BaseModel):
    person: str = Field(min_length=1, max_length=100)


@router.post("/set-off", response_model=dict)
def set_off(payload: SetOffIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Cancel out the loans running both ways with one person, as asked."""
    me = caller.name
    loans = [l for l in db.query(Loan).all()
             if (_same(l.lender, me) and _same(l.borrower, payload.person))
             or (_same(l.borrower, me) and _same(l.lender, payload.person))]
    if not loans:
        raise HTTPException(404, "No loans with that person")
    _set_off(db, me, loans)
    return {"ok": True}


@router.post("/", response_model=dict, status_code=201)
def create_loan(payload: LoanCreate, db: Session = Depends(get_db),
                caller: User = Depends(current_user)):
    people = _known_people(db, caller)
    other = _resolve_person(db, people, payload.other)
    if not other or _same(other, caller.name):
        raise HTTPException(400, "Pick someone you share a group with, or type a new name")
    start = _iso(payload.start_date or date.today().isoformat(), "Loan taken date")

    plan_json = None
    if payload.emi:
        plan = []
        for item in payload.emi:
            if item.pct <= 0:
                raise HTTPException(400, "Each EMI share must be above 0%")
            plan.append({"pct": round(item.pct, 4), "date": _iso(item.date, "EMI date")})
        if abs(sum(x["pct"] for x in plan) - 100) > 0.01:
            raise HTTPException(400, "EMI shares must add up to 100% of the principal")
        plan.sort(key=lambda x: x["date"])
        plan_json = json.dumps(plan)
        due = plan[-1]["date"]     # the loan is due when its last EMI is
    elif payload.due_date:
        due = _iso(payload.due_date, "Due date")
    else:
        raise HTTPException(400, "Give a due date, or an EMI plan")

    if payload.interest_day is not None and not 1 <= payload.interest_day <= 28:
        raise HTTPException(400, "Interest charge day must be 1-28")
    lender, borrower = (caller.name, other) if payload.role == "lent" else (other, caller.name)
    card_ref = None
    if payload.card_ref:
        # What's being passed on: a card bill's line ("bill:<id>:<line>") or an
        # expense ("exp:<id>", e.g. in a monthly group) - only ever the caller's own
        import re
        from models import CreditCardStatement, Expense
        ok = False
        if payload.role == "lent":
            if m := re.fullmatch(r"bill:(\d+):(\d+)", payload.card_ref):
                ok = bool(db.query(CreditCardStatement).filter(
                    CreditCardStatement.id == int(m.group(1)), CreditCardStatement.user_id == caller.id).first())
            elif m := re.fullmatch(r"exp:(\d+)", payload.card_ref):
                e = db.get(Expense, int(m.group(1)))
                ok = bool(e and _same(e.paid_by or "", caller.name) and is_member(db.get(Group, e.group_id), caller))
        if not ok:
            raise HTTPException(400, "That isn't yours to pass on")
        card_ref = payload.card_ref
    loan = Loan(lender=lender, borrower=borrower, principal=payload.amount, card_ref=card_ref,
                has_interest=payload.interest, rate_pct=3.6, start_date=start,
                due_date=due, note=payload.note, created_by=caller.name,
                emi_plan=plan_json, interest_day=payload.interest_day if plan_json else None)
    if card_ref:
        # The same spend passed on to them already (from the bill and again
        # from its group, say): that loan stays the one - see loan_dupes
        import loan_dupes
        hit = loan_dupes.find(db, lender, borrower, loan)
        if hit:
            old, why = hit
            if card_ref not in loan_dupes.refs(old):
                loan_dupes.attach(old, card_ref)     # shown as passed on where it was passed on from too
                db.commit()
                db.refresh(old)
            elif abs(old.principal - payload.amount) > 1:
                # more of the same line passed on to them: added to that loan
                old.principal = round(old.principal + payload.amount, 2)
                db.commit()
                db.refresh(old)
                why = f"added to the ₹{old.principal - payload.amount:,.2f} already passed on for it"
            return {**_loan_out(old), "merged": True, "why": why}
    db.add(loan)
    db.commit()
    db.refresh(loan)
    return _loan_out(loan)


class FromExpenseIn(BaseModel):
    expense_id: int
    member: str                 # whose share moves (the payer's other side)
    due_date: str
    amount: Optional[float] = None   # default: all they still owe for it, up to their share
    interest: bool = False
    note: Optional[str] = None


@router.post("/from-expense", response_model=dict, status_code=201)
def loan_from_expense(payload: FromExpenseIn, db: Session = Depends(get_db),
                      caller: User = Depends(current_user)):
    """Move someone's share of a group expense into a loan with a due date:
    a Loan from the payer to them, and in the group a payment of that much
    from them to the payer ("moved to a loan") so it isn't owed twice. Only
    between the caller and the other side. Deleting the loan deletes that
    payment, and the share is owed in the group again (loan.card_ref
    "mv:<expense id>:<payment id>")."""
    from models import Expense, Payment
    from routers.stats import _member_share, _pairwise_group_debts
    e = db.get(Expense, payload.expense_id)
    g = db.get(Group, e.group_id) if e else None
    if not e or not g or not is_member(g, caller):
        raise HTTPException(404, "Expense not found")
    names = {m.name.lower(): m.name for m in g.members}
    payer, debtor = names.get((e.paid_by or "").lower()), names.get(payload.member.strip().lower())
    if not payer or not debtor or payer == debtor:
        raise HTTPException(400, "Pick someone with a share in it other than who paid")
    if not (_same(payer, caller.name) or _same(debtor, caller.name)):
        raise HTTPException(403, "Only a share between you and someone else can become your loan")
    share = _member_share(e, debtor) or 0
    owed = sum(v for (a, b), v in _pairwise_group_debts(g).items() if _same(a, debtor) and _same(b, payer))
    cap = round(min(share, owed), 2)
    if cap <= 0.01:
        raise HTTPException(400, f"{debtor} owes {payer} nothing here to move")
    amount = round(payload.amount, 2) if payload.amount else cap
    if amount <= 0 or amount > cap + 0.01:
        raise HTTPException(400, f"Up to ₹{cap:,.2f} can be moved")
    due = _iso(payload.due_date, "Due date")
    today = date.today().isoformat()
    what = (e.title or e.category or "expense").strip()
    pay = Payment(group_id=g.id, from_member=debtor, to_member=payer, amount=amount, date=today,
                  note=f"Moved to a loan due {due} - {what}")
    db.add(pay)
    db.flush()
    loan = Loan(lender=payer, borrower=debtor, principal=amount, has_interest=payload.interest, rate_pct=3.6,
                start_date=(e.date or today)[:10], due_date=due, created_by=caller.name,
                note=(payload.note or "").strip() or f"{what} · from {g.name}", card_ref=f"mv:{e.id}:{pay.id}")
    db.add(loan)
    from activity import record_activity
    record_activity(db, g, caller.name, "moved a share to a loan",
                    f"{debtor}'s ₹{amount:,.0f} of {what} is now a loan from {payer}, due {due}")
    db.commit()
    db.refresh(loan)
    dropped = _drop_if_moved(db, e, g, payer)
    db.refresh(loan)
    return {**_loan_out(loan), **dropped}


def _drop_if_moved(db: Session, e, g: Group, payer: str) -> dict:
    """Once every other share of an expense is in loans, the expense is moved
    out of the group: removed with its "moved to a loan" payments (the
    payer's own share goes with it), and the group too when that leaves it
    with no expenses and nothing else in it. The loans stay (card_ref
    "mvx:<expense id>" - nothing to put back)."""
    import re
    from models import Discussion, Expense, Payment
    from routers.stats import _expense_participants, _member_share
    loans = db.query(Loan).filter(Loan.card_ref.like(f"mv:{e.id}:%")).all()
    for n in _expense_participants(e, [m.name for m in g.members]):
        share = _member_share(e, n) or 0
        if _same(n, payer) or share < 0.5:
            continue
        moved = sum(l.principal for l in loans if _same(l.lender, payer) and _same(l.borrower, n))
        if moved < share - 0.5:
            return {}
    for l in loans:
        if m := re.fullmatch(r"mv:\d+:(\d+)", l.card_ref or ""):
            db.query(Payment).filter(Payment.id == int(m.group(1))).delete()
        l.card_ref = f"mvx:{e.id}"
    db.delete(e)
    db.flush()
    db.expire(g)
    gone = False
    if (db.query(Expense).filter(Expense.group_id == g.id).count() == 0
            and db.query(Payment).filter(Payment.group_id == g.id).count() == 0
            and db.query(Discussion).filter(Discussion.group_id == g.id).count() == 0):
        db.delete(g)
        gone = True
    db.commit()
    return {"expense_deleted": True, "group_deleted": gone}


def sweep_moved(db: Session, caller: User) -> None:
    """Expenses moved into loans before a move took the expense out of its
    group: the caller's are taken out now (and an emptied group with them)
    - the same as moving them today would. Cheap when there are none."""
    from models import Expense
    import re
    me = caller.name
    for l in db.query(Loan).filter(Loan.card_ref.like("mv:%")).all():
        if not (_same(l.lender, me) or _same(l.borrower, me)):
            continue
        m = re.fullmatch(r"mv:(\d+):\d+", l.card_ref or "")
        e = db.get(Expense, int(m.group(1))) if m else None
        g = db.get(Group, e.group_id) if e else None
        if e and g:
            _drop_if_moved(db, e, g, e.paid_by or "")


def _loan_for(db: Session, loan_id: int, caller: User) -> Loan:
    loan = db.query(Loan).filter(Loan.id == loan_id).first()
    if not loan or not (_same(loan.lender, caller.name) or _same(loan.borrower, caller.name)):
        raise HTTPException(404, "Loan not found")
    return loan


@router.post("/{loan_id}/payments", response_model=dict)
def repay(loan_id: int, payload: RepayIn, db: Session = Depends(get_db),
          caller: User = Depends(current_user)):
    """Either side can record a repayment (whoever noticed it happened) -
    clears the oldest open EMI first, see loan_calc.outstanding. The other
    party is told, the same way a recurring bill's charge tells its
    members - a repayment isn't visible to them otherwise."""
    loan = _loan_for(db, loan_id, caller)
    when = _iso(payload.date or date.today().isoformat(), "Date")
    db.add(LoanPayment(loan_id=loan.id, amount=payload.amount, date=when))
    db.commit()
    db.refresh(loan)
    row = _loan_out(loan)
    other = loan.lender if _same(loan.borrower, caller.name) else loan.borrower
    left = row["total_due"]
    send_notice(
        db, other, f"{caller.name} recorded a ₹{payload.amount:,.2f} repayment",
        [f"{caller.name} marked ₹{payload.amount:,.2f} as repaid on the loan between "
         f"{loan.lender} and {loan.borrower}. "
         + (f"₹{left:,.2f} is still owed." if left > 0.01 else "It's fully paid off.")],
        f"₹{payload.amount:,.2f} repaid — {'fully paid off' if left <= 0.01 else f'₹{left:,.2f} left'}",
    )
    return row


class LoanAmountIn(BaseModel):
    principal: Optional[float] = None
    note: Optional[str] = None        # the description; "" clears it

    @field_validator("principal")
    @classmethod
    def positive(cls, v):
        if v is None:
            return v
        if v <= 0:
            raise ValueError("amount must be positive")
        return round(v, 2)


@router.patch("/{loan_id}", response_model=dict)
def edit_loan_amount(loan_id: int, payload: LoanAmountIn, db: Session = Depends(get_db),
                     caller: User = Depends(current_user)):
    """Change how much the loan is for and/or its description - either side
    can; the other is told of an amount change."""
    loan = _loan_for(db, loan_id, caller)
    if payload.note is not None:
        loan.note = payload.note.strip()[:500] or None
        db.commit()
        db.refresh(loan)
    was = loan.principal or 0
    if payload.principal is None or abs(was - payload.principal) < 0.005:
        return _loan_out(loan)
    loan.principal = payload.principal
    db.commit()
    db.refresh(loan)
    row = _loan_out(loan)
    other = loan.lender if _same(loan.borrower, caller.name) else loan.borrower
    send_notice(
        db, other, f"{caller.name} changed a loan to ₹{payload.principal:,.2f}",
        [f"{caller.name} changed the loan between {loan.lender} and {loan.borrower} "
         f"from ₹{was:,.2f} to ₹{payload.principal:,.2f}."
         + (f" ₹{row['total_due']:,.2f} is owed now." if row["total_due"] > 0.01 else " Nothing is owed on it now.")],
        f"Loan changed: ₹{was:,.0f} → ₹{payload.principal:,.0f}",
    )
    return row


class LoanCardIn(BaseModel):
    bank: str | None = None     # None clears it
    last4: str | None = None


@router.patch("/{loan_id}/card", response_model=dict)
def set_loan_card(loan_id: int, payload: LoanCardIn, db: Session = Depends(get_db),
                  caller: User = Depends(current_user)):
    """The lender: which bank's card this loan's money went out on - shown
    as the bank's logo against it."""
    import re as _re
    loan = _loan_for(db, loan_id, caller)
    if not _same(loan.lender, caller.name):
        raise HTTPException(403, "Only the one who lent it picks the card")
    bank = " ".join((payload.bank or "").split())[:60] or None
    last4 = (payload.last4 or "").strip() or None
    if last4 and not _re.fullmatch(r"\d{4}", last4):
        raise HTTPException(400, "The last 4 digits, please")
    loan.card_bank, loan.card_last4 = bank, (last4 if bank else None)
    db.commit()
    db.refresh(loan)
    return _loan_out(loan)


class LoanSetOffIn(BaseModel):
    no_setoff: bool


@router.patch("/{loan_id}/set-off-choice", response_model=dict)
def set_off_choice(loan_id: int, payload: LoanSetOffIn, db: Session = Depends(get_db),
                   caller: User = Depends(current_user)):
    """Lender or borrower: keep this loan apart from groups (a settle-up
    won't cancel it against what's owed in groups), or let it be again."""
    loan = _loan_for(db, loan_id, caller)
    loan.no_setoff = payload.no_setoff
    db.commit()
    db.refresh(loan)
    return _loan_out(loan)


@router.delete("/{loan_id}", status_code=204)
def delete_loan(loan_id: int, db: Session = Depends(get_db),
                caller: User = Depends(current_user)):
    loan = _loan_for(db, loan_id, caller)
    # what was set off against this loan on the other one is owed again
    db.query(LoanPayment).filter(LoanPayment.settlement_ref == f"setoff:{loan.id}").delete()
    # a share moved here from a group expense is owed in the group again
    import re
    if m := re.fullmatch(r"mv:(\d+):(\d+)", loan.card_ref or ""):
        from models import Payment
        db.query(Payment).filter(Payment.id == int(m.group(2))).delete()
    db.delete(loan)
    db.commit()


@router.post("/bills", response_model=dict, status_code=201)
def create_bill(payload: BillCreate, db: Session = Depends(get_db),
                caller: User = Depends(current_user)):
    """The caller is the one paying the bill; the other members get billed
    their equal share every month."""
    people = _known_people(db, caller)
    members = {caller.name.lower(): caller.name}
    for raw in payload.members:
        n = _resolve_person(db, people, raw)
        if not n:
            raise HTTPException(400, f"{raw} is already an account you don't share a group with")
        members[n.lower()] = n
    if len(members) < 2:
        raise HTTPException(400, "A shared bill needs at least one other person")
    if not 1 <= payload.day_of_month <= 28:
        raise HTTPException(400, "Day of month must be 1-28")
    bill = RecurringBill(title=payload.title.strip(), amount=payload.amount, payer=caller.name,
                         members=",".join(members.values()), day_of_month=payload.day_of_month,
                         due_day=payload.due_day if payload.due_day and 1 <= payload.due_day <= 28 else None)
    db.add(bill)
    db.commit()
    db.refresh(bill)
    return _bill_out(bill)


@router.post("/bills/charges/{charge_id}/paid", response_model=dict)
def mark_charge_paid(charge_id: int, db: Session = Depends(get_db),
                     caller: User = Depends(current_user)):
    """Only whoever paid the bill can say a share of it has been paid back -
    the person owing it can't clear their own debt."""
    c = db.query(RecurringCharge).filter(RecurringCharge.id == charge_id).first()
    if not c or not _same(c.bill.payer, caller.name):
        raise HTTPException(404, "Charge not found")
    c.paid = not c.paid
    c.paid_on = date.today().isoformat() if c.paid else None
    if not c.paid:
        c.payments = []       # unticked: owed in full again, part-payments and all
    db.commit()
    return {"id": c.id, "paid": c.paid, "paid_on": c.paid_on}


@router.post("/bills/{bill_id}/repay", response_model=dict)
def repay_bill(bill_id: int, payload: BillRepayIn, db: Session = Depends(get_db),
               caller: User = Depends(current_user)):
    """A single lump repayment from one debtor - like Loans' "Record
    repayment", clearing their oldest unpaid periods first rather than
    ticking each one by hand. Either the payer (recording someone else's
    payment) or the debtor themselves (clearing their own dues) can do
    this - like a loan, either side of the debt can report it. Every
    member of the bill is then told, not just the two people involved,
    the same way a loan repayment tells the other party."""
    bill = db.query(RecurringBill).filter(RecurringBill.id == bill_id).first()
    if not bill:
        raise HTTPException(404, "Bill not found")
    if not (_same(bill.payer, caller.name) or _same(payload.member, caller.name)):
        raise HTTPException(404, "Bill not found")
    charges = sorted(
        (c for c in bill.charges if _same(c.member, payload.member) and c.due > 0.01),
        key=lambda c: c.period,
    )
    remaining = payload.amount
    today = date.today().isoformat()
    cleared = 0.0
    # Oldest month first; the last one it reaches can be part-paid
    # (₹165 of ₹167 leaves ₹2 due on that month).
    for c in charges:
        if remaining <= 0.01:
            break
        part = pay_charge(c, remaining, today)
        remaining -= part
        cleared += part
    db.commit()
    db.refresh(bill)
    if cleared > 0:
        row = _bill_out(bill)
        for m in [x for x in row["members"] if not _same(x, caller.name)]:
            send_notice(
                db, m, f"{payload.member} paid ₹{cleared:,.2f} on {bill.title}",
                [f"{payload.member} paid back ₹{cleared:,.2f} of {bill.title} "
                 f"(recorded by {caller.name})."],
                f"{payload.member} paid ₹{cleared:,.2f} on {bill.title}",
            )
    return _bill_out(bill)


@router.patch("/bills/{bill_id}", response_model=dict)
def update_bill_day(bill_id: int, payload: BillDayIn, db: Session = Depends(get_db),
                    caller: User = Depends(current_user)):
    """Move a bill's billing day - e.g. to match when the subscription
    actually renews, so run_bills (see loan_jobs.py) fires the monthly
    charge, and the notice email/push that comes with it, on the right
    day instead of whatever day it was first set up on."""
    bill = db.query(RecurringBill).filter(RecurringBill.id == bill_id).first()
    if not bill or not _same(bill.payer, caller.name):
        raise HTTPException(404, "Bill not found")
    if payload.day_of_month:
        bill.day_of_month = payload.day_of_month
    if payload.due_day is not None:
        bill.due_day = payload.due_day or None
    db.commit()
    db.refresh(bill)
    return _bill_out(bill)


class BillMemberStop(BaseModel):
    member: str


@router.post("/bills/{bill_id}/stop-member", response_model=dict)
def stop_bill_member(bill_id: int, payload: BillMemberStop, db: Session = Depends(get_db),
                     caller: User = Depends(current_user)):
    """One person leaves a shared bill: from next month they aren't charged
    and the bill is split between whoever's left. What they already owe
    stays owed - their card stays up until it's paid. The payer can stop
    anyone; anyone can stop their own share."""
    bill = db.query(RecurringBill).filter(RecurringBill.id == bill_id).first()
    if not bill or not (_same(bill.payer, caller.name) or _same(payload.member, caller.name)):
        raise HTTPException(404, "Bill not found")
    if _same(payload.member, bill.payer):
        raise HTTPException(400, "The person paying the bill can't leave it - stop the whole bill instead")
    members = [m for m in bill.members.split(",") if m]
    if not any(_same(m, payload.member) for m in members):
        raise HTTPException(400, f"{payload.member} isn't on {bill.title} any more")
    members = [m for m in members if not _same(m, payload.member)]
    bill.members = ",".join(members)
    db.commit()
    db.refresh(bill)
    share = bill.amount / max(len(members), 1)
    who = payload.member
    still = [m for m in members if not _same(m, bill.payer)]
    lines = [f"{who} has stopped {bill.title} (stopped by {caller.name}). They won't be charged from next month."]
    if still:
        lines.append(f"From next month it's split {len(members)} ways: ₹{share:,.2f} each.")
    for person in {who, bill.payer, *still} - {caller.name}:
        send_notice(db, person, f"{who} stopped {bill.title}", lines, f"{who} stopped {bill.title}")
    return _bill_out(bill)


@router.delete("/bills/{bill_id}", status_code=204)
def stop_bill(bill_id: int, db: Session = Depends(get_db),
              caller: User = Depends(current_user)):
    bill = db.query(RecurringBill).filter(RecurringBill.id == bill_id).first()
    if not bill or not _same(bill.payer, caller.name):
        raise HTTPException(404, "Bill not found")
    bill.active = False
    db.commit()


@router.post("/{loan_id}/set-off-groups", response_model=dict)
def set_off_groups(loan_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Set a loan off against the groups: where the lender owes the borrower
    in groups they share, that much of the loan counts as repaid and the
    groups record the lender paying it - no money moves, and every screen
    shows the same. Oldest group first, never more than the loan has left.
    One settlement_ref ties it all, so deleting the payment (or the loan)
    takes it all back."""
    import uuid
    import settle_up
    from activity import record_activity
    from models import Payment
    loan = db.get(Loan, loan_id)
    if loan is None or not (_same(loan.lender, caller.name) or _same(loan.borrower, caller.name)):
        raise HTTPException(404, "Loan not found")
    due = outstanding(loan)["total_due"]
    if due <= 0.01:
        raise HTTPException(400, "This loan is already repaid")
    payer, receiver, groups = _group_side(db, caller, loan)
    left, pieces = round(due, 2), []
    for g, net in groups:
        if left <= 0.01:
            break
        amt = round(min(net, left), 2)
        pieces.append((g, amt))
        left = round(left - amt, 2)
    total = round(sum(a for _, a in pieces), 2)
    if total <= 0.01:
        raise HTTPException(400, f"{payer} owes {receiver} nothing in your groups - nothing to set off")
    today = date.today().isoformat()
    ref = uuid.uuid4().hex
    what = f"loan of ₹{loan.principal:,.0f}" + (f" from {loan.start_date}" if loan.start_date else "")
    for i, (g, amt) in enumerate(pieces):
        names = {m.name.lower(): m.name for m in g.members}
        db.add(Payment(group_id=g.id, from_member=names[payer.lower()], to_member=names[receiver.lower()],
                       amount=amt, date=today, settlement_ref=ref,
                       settlement_amount=total if i == 0 else None,
                       note=f"Set off against the {what}" if i == 0 else f"Part of setting off the {what}"))
        record_activity(db, g, caller.name, "set off a loan",
                        f"₹{amt:,.0f} {payer} owed {receiver} here, set off against the {what}")
    db.add(LoanPayment(loan_id=loan.id, amount=total, date=today, settlement_ref=ref))
    db.commit()
    return {"ok": True, "amount": total, "groups": [{"group": g.name, "amount": a} for g, a in pieces]}


# ── the same, started from a group: its debt set off against loans ────────

def _group_offers(db: Session, caller: User, g: Group) -> list[dict]:
    """In group g, each person the caller is square-able with through loans:
    what's owed between them here, set against open loans running the other
    way (oldest first). Only the caller's own pairs - their loans are theirs."""
    import settle_up  # noqa: F401
    from routers.stats import _pairwise_group_debts
    me = caller.name
    d = _pairwise_group_debts(g)
    open_loans = [l for l in db.query(Loan).all()
                  if (_same(l.lender, me) or _same(l.borrower, me)) and outstanding(l)["total_due"] > 0.01]
    out = []
    for m in g.members:
        if _same(m.name, me):
            continue
        net = sum(v for (a, b), v in d.items() if _same(a, m.name) and _same(b, me)) \
            - sum(v for (a, b), v in d.items() if _same(a, me) and _same(b, m.name))
        if abs(net) <= 0.01:
            continue
        # they owe me here -> loans where I borrowed from them; I owe here -> loans they took from me
        payer, receiver = (m.name, me) if net > 0 else (me, m.name)
        loans = sorted([l for l in open_loans if _same(l.lender, payer) and _same(l.borrower, receiver)],
                       key=lambda l: (l.start_date or "", l.id))
        if not loans:
            continue
        left, parts = round(abs(net), 2), []
        for l in loans:
            if left <= 0.01:
                break
            amt = round(min(outstanding(l)["total_due"], left), 2)
            parts.append({"loan_id": l.id, "principal": l.principal, "start_date": l.start_date, "amount": amt})
            left = round(left - amt, 2)
        total = round(sum(x["amount"] for x in parts), 2)
        if total > 0.01:
            out.append({"person": m.name, "payer": payer, "receiver": receiver, "group_owed": round(abs(net), 2),
                        "amount": total, "loans": parts})
    return out


def _group_for(db: Session, caller: User, group_id: int) -> Group:
    g = db.get(Group, group_id)
    if g is None or not is_member(g, caller):
        raise HTTPException(404, "Group not found")
    return g


@router.get("/group/{group_id}/set-off", response_model=list)
def group_set_off_offers(group_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    return _group_offers(db, caller, _group_for(db, caller, group_id))


class GroupSetOffIn(BaseModel):
    person: str = Field(min_length=1, max_length=100)


@router.post("/group/{group_id}/set-off", response_model=dict)
def group_set_off(group_id: int, payload: GroupSetOffIn, db: Session = Depends(get_db),
                  caller: User = Depends(current_user)):
    """Settle what's owed with one person in this group against the open
    loans running the other way: the group records the debtor paying, the
    loans count that much repaid - no money moves. One settlement_ref, so
    deleting that payment takes it all back."""
    import uuid
    from activity import record_activity
    from models import Payment
    g = _group_for(db, caller, group_id)
    offer = next((o for o in _group_offers(db, caller, g) if _same(o["person"], payload.person)), None)
    if offer is None:
        raise HTTPException(400, "Nothing to set off with them here")
    today = date.today().isoformat()
    ref = uuid.uuid4().hex
    names = {m.name.lower(): m.name for m in g.members}
    total = offer["amount"]
    loans_txt = ", ".join(f"₹{x['principal']:,.0f}" + (f" from {x['start_date']}" if x["start_date"] else "")
                          for x in offer["loans"])
    db.add(Payment(group_id=g.id, from_member=names[offer["payer"].lower()], to_member=names[offer["receiver"].lower()],
                   amount=total, date=today, settlement_ref=ref, settlement_amount=total,
                   note=f"Set off against the loan{'s' if len(offer['loans']) > 1 else ''} ({loans_txt})"))
    for x in offer["loans"]:
        db.add(LoanPayment(loan_id=x["loan_id"], amount=x["amount"], date=today, settlement_ref=ref))
    record_activity(db, g, caller.name, "set off against a loan",
                    f"₹{total:,.0f} {offer['payer']} owed {offer['receiver']} here, set off against the loan")
    db.commit()
    return {"ok": True, "amount": total}

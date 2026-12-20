from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.orm import Session

import settle_up
from activity import record_activity
from auth import caller_groups, current_user, is_member, member_group
from database import get_db
from emailer import notify_group_activity_bg
from models import Group, Payment, User
from schemas import PaymentAuto, PaymentCreate, PaymentOut

router = APIRouter(prefix="/payments", tags=["payments"])


def _INR(v: float) -> str:
    return f"₹{v:,.0f}"


@router.get("/group/{group_id}", response_model=list[PaymentOut])
def list_payments(group_id: int, db: Session = Depends(get_db),
                  caller: User = Depends(current_user)):
    member_group(group_id, caller, db)
    return (
        db.query(Payment)
        .filter(Payment.group_id == group_id)
        .order_by(Payment.date.desc(), Payment.id.desc())
        .all()
    )


@router.get("/between", response_model=list[dict])
def payments_between(b: str, db: Session = Depends(get_db),
                     caller: User = Depends(current_user)):
    """Payments involving `b`, as seen from the caller's friend page. Newest first.

    Restricting this to transfers between exactly `a` and `b` hid real
    settlements: Shubhi paying Anubhav ₹640 never appeared on Anukul's page for
    Shubhi, even though that payment is what cleared Shubhi's balance in a
    group all three share. So we return every payment where `b` is on either
    side, limited to groups the viewer belongs to — the viewer can only ever
    see money movement inside their own groups.

    Who is looking is taken from the token: when it was a query parameter,
    anyone could read anyone else's settlement history by typing their name.
    """
    bl = b.strip().lower()
    watcher = caller.name.lower()

    # Groups the viewer is actually in — everything else is none of their business
    mine = caller_groups(db, caller, history=False)
    groups = {g.id: g.name for g in mine}
    visible = set(groups)

    # Every payment this friend is party to, inside groups the caller shares —
    # not just the caller's own half of it.
    rows = [
        p for p in db.query(Payment).filter(Payment.group_id.in_(visible)).all()
        if bl in (p.from_member.lower(), p.to_member.lower())
    ]

    # A dashboard settlement is one transfer however many groups it was
    # spread over (settle_up.py): shown once, for what was actually paid,
    # under the piece that stands for it - whose id edits/deletes it whole.
    pieces: dict[str, list[Payment]] = {}
    single = []
    for p in rows:
        (pieces.setdefault(p.settlement_ref, []) if p.settlement_ref else single).append(p)
    out = [{
        "id": p.id,
        "group_id": p.group_id,
        "group_name": groups.get(p.group_id, ""),
        "from_member": p.from_member,
        "to_member": p.to_member,
        "amount": p.amount,
        "date": p.date,
        "note": p.note,
        "recorded_at": p.created_at.isoformat() if p.created_at else None,
        "ref": None, "in_groups": p.amount,
        "paid_for": [{"kind": "group", "id": p.group_id, "title": groups.get(p.group_id, ""),
                      "amount": p.amount, "set_off": False}],
    } for p in single]
    leads = {ref: min((p for p in ps if p.settlement_amount is not None), key=lambda p: p.id, default=None)
             for ref, ps in pieces.items()}
    # What each paid, in full - only the caller's own transfers
    paid_for = settle_up.breakdown(db, [p for p in leads.values()
                                        if p and watcher in (p.from_member.lower(), p.to_member.lower())])
    for ref, ps in pieces.items():
        lead = leads[ref]
        if lead is None:
            continue
        spread = {p.group_id for p in ps if p.amount > 0.01}
        # What the transfer did in groups between its two people, in its own
        # direction - netting pieces the other way count against it. The
        # rest of it went on loans and bill shares (their payments carry the
        # same ref), so a history can add it all up without counting twice.
        pair = {lead.from_member.lower(), lead.to_member.lower()}
        in_groups = sum((p.amount if p.from_member.lower() == lead.from_member.lower() else -p.amount)
                        for p in ps if {p.from_member.lower(), p.to_member.lower()} == pair)
        out.append({
            "id": lead.id,
            "group_id": lead.group_id,
            "group_name": groups.get(lead.group_id, "") if len(spread) <= 1 else f"across {len(spread)} groups",
            "from_member": lead.from_member,
            "to_member": lead.to_member,
            "amount": lead.settlement_amount,
            "date": lead.date,
            "note": lead.note,
            "recorded_at": lead.created_at.isoformat() if lead.created_at else None,
            "ref": ref, "in_groups": round(in_groups, 2), "paid_for": paid_for.get(ref),
        })
    out.sort(key=lambda r: (r["recorded_at"] or "", r["id"]), reverse=True)
    return out


def _lead(db: Session, ref: str) -> Payment:
    """The piece of a settlement that stands for the whole transfer."""
    return (db.query(Payment).filter(Payment.settlement_ref == ref, Payment.settlement_amount.isnot(None))
            .order_by(Payment.id).first())


def _busiest_group(groups: list[Group]) -> Group:
    """Which of these shared groups a payment with no debt to disambiguate
    by should land in - the one with the most recent expense activity
    (falling back to when it was created), same "last activity" notion
    routers/groups.py sorts the group list by."""
    def sort_key(g: Group) -> str:
        dates = [e.date for e in g.expenses if e.date]
        if dates:
            return max(dates)
        return g.created_at.date().isoformat() if g.created_at else "1970-01-01"

    return max(groups, key=sort_key)


def _resolve_group(db: Session, frm: str, to: str, ignore_payment_id: int | None = None) -> Group:
    """The group a transfer between these two should be attached to.

    A payment has to hang off a group — that's what the settlement engine nets
    against — but the user shouldn't have to say which one. We pick the group
    where `frm` owes `to` the most. `ignore_payment_id` exists for edits: the
    payment being changed must not count towards the debt it is itself paying
    down, or a correction would keep chasing its own tail.

    A real transfer can happen with nothing owed at all - paying someone back
    in advance, or overpaying - so having no debt to point at is never a
    reason to refuse the payment; it just means picking the busiest shared
    group instead of the indebted one, and the balance there goes negative
    (shown as "-" / owed the other way) rather than to zero.
    """
    from routers.stats import _pairwise_group_debts

    if frm.lower() == to.lower():
        raise HTTPException(400, "A payment needs two different people")

    excluded = None
    if ignore_payment_id is not None:
        excluded = db.query(Payment).filter(Payment.id == ignore_payment_id).first()
        if excluded is not None:
            saved = excluded.amount
            excluded.amount = 0.0
            db.flush()

    try:
        best: tuple[Group, float] | None = None
        shared: list[Group] = []
        for g in db.query(Group).filter(Group.is_historical == False).all():  # noqa: E712
            names = {m.name.lower() for m in g.members}
            if frm.lower() not in names or to.lower() not in names:
                continue
            shared.append(g)
            for (debtor, creditor), amt in _pairwise_group_debts(g).items():
                if debtor.lower() == frm.lower() and creditor.lower() == to.lower():
                    if best is None or amt > best[1]:
                        best = (g, amt)
    finally:
        if excluded is not None:
            excluded.amount = saved
            db.flush()

    if not shared:
        raise HTTPException(400, f"{frm} and {to} have no active group in common")
    if best is not None:
        return best[0]
    return _busiest_group(shared)


def _settle_and_log(db: Session, caller: User, payload: PaymentAuto, verb: str,
                    before: str | None = None) -> tuple[Payment, Group, str]:
    """settle_up.settle plus its one activity entry - in the group of the
    piece that stands for the transfer."""
    lead = settle_up.settle(db, caller, payload.from_member.strip(), payload.to_member.strip(),
                            payload.amount, payload.date, payload.note)
    group = db.query(Group).filter(Group.id == lead.group_id).first()
    covered = settle_up.describe(db, lead.settlement_ref)
    after = f"{lead.from_member} paid {lead.to_member} {_INR(lead.settlement_amount)}" \
            + (f" - settles {covered}" if covered else "")
    summary = after if not before else f"{before} → {after}"
    record_activity(db, group, caller.name, verb, summary)
    return lead, group, summary


def _not_twice(db: Session, frm: str, to: str, amount: float) -> None:
    """The same payment sent again within a minute - a double tap, or a
    retry after a slow reply - is refused, not recorded twice."""
    from datetime import datetime, timedelta, timezone
    since = datetime.now(timezone.utc) - timedelta(seconds=60)
    for p in (db.query(Payment).filter(Payment.from_member.ilike((frm or "").strip()),
                                       Payment.to_member.ilike((to or "").strip()))
              .order_by(Payment.id.desc()).limit(20)):
        made = p.created_at
        if made is None:
            continue
        if made.tzinfo is None:
            made = made.replace(tzinfo=timezone.utc)
        whole = p.settlement_amount if p.settlement_amount is not None else p.amount
        if made >= since and abs((whole or 0) - float(amount)) < 0.005:
            raise HTTPException(409, "This payment was just recorded - it isn't saved twice")


@router.post("/auto", response_model=PaymentOut, status_code=201)
def create_payment_auto(payload: PaymentAuto, background_tasks: BackgroundTasks,
                        db: Session = Depends(get_db),
                        caller: User = Depends(current_user)):
    """Record a transfer without naming a group - the dashboard's "Record a
    payment". It pays down whatever is owed between the two wherever it
    sits: each group, loan and bill share, so every screen shows the same
    settled state as the dashboard (settle_up.py)."""
    _not_twice(db, payload.from_member, payload.to_member, payload.amount)
    lead, group, summary = _settle_and_log(db, caller, payload, "recorded a payment")
    db.commit()
    db.refresh(lead)
    background_tasks.add_task(notify_group_activity_bg, group.id, caller.name, "recorded a payment", summary)
    return lead


@router.put("/{payment_id}", response_model=PaymentOut)
def update_payment(payment_id: int, payload: PaymentAuto, background_tasks: BackgroundTasks,
                   db: Session = Depends(get_db),
                   caller: User = Depends(current_user)):
    """Correct a payment that was entered wrong.

    Balances are derived from payments rather than stored, so amending the row
    is all it takes — every group total, friend balance and settlement figure
    recomputes from it on the next read. If the two people change, the payment
    is re-homed to whichever group now carries their debt.
    """
    payment = db.query(Payment).filter(Payment.id == payment_id).first()
    if not payment:
        raise HTTPException(404, "Payment not found")
    member_group(payment.group_id, caller, db)   # must be in the group it belongs to

    if payment.settlement_ref:
        # A dashboard settlement: taken back whole and spread again from
        # the corrected figures.
        lead0 = _lead(db, payment.settlement_ref)
        before = f"{lead0.from_member} paid {lead0.to_member} {_INR(lead0.settlement_amount)}"
        settle_up.undo(db, payment.settlement_ref)
        lead, group, summary = _settle_and_log(db, caller, payload, "edited a payment", before)
        db.commit()
        db.refresh(lead)
        background_tasks.add_task(notify_group_activity_bg, group.id, caller.name, "edited a payment", summary)
        return lead

    frm, to = payload.from_member.strip(), payload.to_member.strip()
    pair_changed = (
        frm.lower() != payment.from_member.lower()
        or to.lower() != payment.to_member.lower()
    )

    if pair_changed:
        group = _resolve_group(db, frm, to, ignore_payment_id=payment.id)
        # Re-homing must not move the payment into a group you can't see
        if not is_member(group, caller):
            raise HTTPException(403, f"You're not in {group.name}")
    else:
        group = db.query(Group).filter(Group.id == payment.group_id).first()
        if not group:
            raise HTTPException(404, "Group not found")

    names = {m.name.lower(): m.name for m in group.members}
    if frm.lower() not in names or to.lower() not in names:
        raise HTTPException(400, f"{frm} and {to} are not both in {group.name}")

    before = f"{payment.from_member} paid {payment.to_member} {_INR(payment.amount)}"
    payment.group_id = group.id
    payment.from_member = names[frm.lower()]
    payment.to_member = names[to.lower()]
    payment.amount = round(payload.amount, 2)
    payment.date = payload.date
    payment.note = payload.note

    after = f"{payment.from_member} paid {payment.to_member} {_INR(payment.amount)}"
    editor = caller.name
    summary = after if before == after else f"{before} → {after}"
    record_activity(db, group, editor, "edited a payment", summary)

    db.commit()
    db.refresh(payment)

    # Editing a payment used to write the activity row and nothing else - no
    # email, no push - so someone whose balance just changed heard nothing.
    background_tasks.add_task(notify_group_activity_bg, group.id, editor, "edited a payment", summary)
    return payment


@router.post("/", response_model=PaymentOut, status_code=201)
def create_payment(payload: PaymentCreate, background_tasks: BackgroundTasks,
                   db: Session = Depends(get_db),
                   caller: User = Depends(current_user)):
    group = member_group(payload.group_id, caller, db)

    member_names = {m.name.lower(): m.name for m in group.members}
    frm = payload.from_member.strip()
    to = payload.to_member.strip()

    if frm.lower() not in member_names:
        raise HTTPException(400, f"{frm} is not a member of this group")
    if to.lower() not in member_names:
        raise HTTPException(400, f"{to} is not a member of this group")
    if frm.lower() == to.lower():
        raise HTTPException(400, "A payment needs two different people")

    payment = Payment(
        group_id=group.id,
        # store the canonical member spelling so balances always match up
        from_member=member_names[frm.lower()],
        to_member=member_names[to.lower()],
        amount=payload.amount,
        date=payload.date,
        note=payload.note,
    )
    db.add(payment)

    # The actor is whoever entered it; the summary says whose debt it settles.
    # Those differ whenever one member records a payment on another's behalf.
    recorder = caller.name
    summary = f"{payment.from_member} paid {payment.to_member} {_INR(payment.amount)}"
    record_activity(db, group, recorder, "recorded a payment", summary)

    db.commit()
    db.refresh(payment)

    background_tasks.add_task(notify_group_activity_bg, group.id, recorder, "recorded a payment", summary)

    return payment


@router.delete("/{payment_id}", status_code=204)
def delete_payment(payment_id: int, background_tasks: BackgroundTasks,
                   db: Session = Depends(get_db),
                   caller: User = Depends(current_user)):
    payment = db.query(Payment).filter(Payment.id == payment_id).first()
    if not payment:
        raise HTTPException(404, "Payment not found")

    group = member_group(payment.group_id, caller, db)
    if payment.settlement_ref:
        # Every piece of a dashboard settlement goes, and what it paid off
        # - loan repayments, bill shares - is open again.
        lead = _lead(db, payment.settlement_ref)
        summary = f"{lead.from_member} → {lead.to_member} {_INR(lead.settlement_amount)}"
        record_activity(db, group, caller.name, "deleted a payment", summary)
        settle_up.undo(db, payment.settlement_ref)
        db.commit()
        background_tasks.add_task(notify_group_activity_bg, group.id, caller.name, "deleted a payment", summary)
        return
    summary = f"{payment.from_member} → {payment.to_member} {_INR(payment.amount)}"
    # Whoever is logged in did this, not necessarily the person who paid
    record_activity(db, group, caller.name, "deleted a payment", summary)

    db.delete(payment)
    db.commit()

    background_tasks.add_task(notify_group_activity_bg, group.id, caller.name, "deleted a payment", summary)

import json
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.orm import Session
from auth import caller_groups, current_user, expense_totals, is_member, member_group
from database import get_db
from models import Group, Member, Expense, User
from schemas import GroupCreate, GroupOut, GroupSummary, GroupUpdate
from activity import record_activity
from emailer import notify_added_to_group_bg, notify_group_activity_bg

router = APIRouter(prefix="/groups", tags=["groups"])


def _settle_all_expenses(group: Group, db: Session):
    """Mark every expense in a group as fully settled by all non-payer participants."""
    member_names = [m.name for m in group.members]
    for expense in group.expenses:
        payer = (expense.paid_by or "").lower()

        # Determine non-payer participants
        if expense.split_json:
            try:
                splits = json.loads(expense.split_json)
                participants = [k for k in splits.keys() if k.lower() != payer]
            except Exception:
                participants = [m for m in member_names if m.lower() != payer]
        elif expense.participants:
            parts = [p.strip() for p in expense.participants.split(",")]
            participants = [p for p in parts if p.lower() != payer]
        else:
            participants = [m for m in member_names if m.lower() != payer]

        settled: list[str] = []
        if expense.settled_by:
            try:
                settled = json.loads(expense.settled_by)
            except Exception:
                settled = []

        settled_lower = {s.lower() for s in settled}
        for p in participants:
            if p.lower() not in settled_lower:
                settled.append(p)
                settled_lower.add(p.lower())

        expense.settled_by = json.dumps(settled)


@router.get("/", response_model=list[GroupSummary])
def list_groups(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Only the caller's own groups — the client used to receive all of them
    and filter in React, which meant the data had already left the server."""
    from routers.loans import sweep_moved
    sweep_moved(db, caller)       # expenses moved into loans leave their groups
    groups = caller_groups(db, caller, history=False)
    totals = expense_totals(db, [g.id for g in groups])
    rows = []
    for g in groups:
        count, total, latest = totals.get(g.id, (0, 0.0, None))
        # Sort key: latest expense date if available, else group creation date
        sort_key = latest or (g.created_at.date().isoformat() if g.created_at else "1970-01-01")
        rows.append((sort_key, GroupSummary(
            id=g.id,
            name=g.name,
            emoji=g.emoji,
            is_historical=g.is_historical,
            category=g.category,
            member_count=len(g.members),
            expense_count=count,
            total_amount=round(total, 2),
            member_names=[m.name for m in g.members],
            created_at=g.created_at,
            last_activity=sort_key,
        )))
    rows.sort(key=lambda x: x[0], reverse=True)
    return [s for _, s in rows]


@router.post("/", response_model=GroupOut, status_code=201)
def create_group(payload: GroupCreate, background_tasks: BackgroundTasks,
                 db: Session = Depends(get_db),
                 caller: User = Depends(current_user)):
    group = Group(
        name=payload.name,
        description=payload.description,
        emoji=payload.emoji,
        is_historical=payload.is_historical,
        category=payload.category,
    )
    db.add(group)
    db.flush()

    for name in payload.members:
        db.add(Member(group_id=group.id, name=name.strip()))

    # The monthly flow creates groups named "MONTHLY EXPENSES <MON> <YEAR>";
    # it reuses the "personal" category, so the name is what identifies it.
    kind = "monthly group" if group.name.upper().startswith("MONTHLY EXPENSES") else "group"
    record_activity(
        # Actor comes from the token, never the payload — a client shouldn't
        # be able to attribute its own action to someone else.
        db, group, caller.name, f"created a new {kind}",
        f"{group.name} · {len(payload.members)} member{'s' if len(payload.members) != 1 else ''}",
    )

    db.commit()
    db.refresh(group)

    background_tasks.add_task(notify_added_to_group_bg, group.id, caller.name, list(payload.members))

    return group


@router.get("/{group_id}", response_model=GroupOut)
def get_group(group_id: int, db: Session = Depends(get_db),
              caller: User = Depends(current_user)):
    return member_group(group_id, caller, db)


@router.patch("/{group_id}", response_model=GroupOut)
def update_group(group_id: int, payload: GroupUpdate, background_tasks: BackgroundTasks,
                 db: Session = Depends(get_db),
                 caller: User = Depends(current_user)):
    group = member_group(group_id, caller, db)

    if payload.name is not None:
        group.name = payload.name
    if payload.description is not None:
        group.description = payload.description
    if payload.emoji is not None:
        group.emoji = payload.emoji
    if payload.is_historical is not None:
        becoming_historical = payload.is_historical and not group.is_historical
        group.is_historical = payload.is_historical
        if becoming_historical:
            _settle_all_expenses(group, db)
    if payload.category is not None:
        group.category = payload.category

    # Remove members by ID
    for mid in payload.members_remove:
        m = db.query(Member).filter(Member.id == mid, Member.group_id == group_id).first()
        if m:
            db.delete(m)

    # Add new members (skip duplicates case-insensitively)
    db.flush()
    existing_names = {m.name.lower() for m in db.query(Member).filter(Member.group_id == group_id).all()}
    newly_added = []
    for name in payload.members_add:
        stripped = name.strip()
        if stripped and stripped.lower() not in existing_names:
            db.add(Member(group_id=group_id, name=stripped))
            existing_names.add(stripped.lower())
            newly_added.append(stripped)

    record_activity(db, group, caller.name, "updated the group", group.name)

    db.commit()
    db.refresh(group)

    # A newly-added member gets the specific "you're in" email; everyone
    # already in the group gets the generic "updated" one instead, so a
    # brand-new member doesn't also read "the group was updated" about a
    # group they didn't know existed a moment ago.
    if newly_added:
        background_tasks.add_task(notify_added_to_group_bg, group.id, caller.name, newly_added)
    background_tasks.add_task(
        notify_group_activity_bg, group.id, caller.name, "updated the group", group.name,
        newly_added,
    )

    return group


@router.delete("/{group_id}", status_code=204)
def delete_group(group_id: int, force: bool = False, db: Session = Depends(get_db),
                 caller: User = Depends(current_user)):
    group = member_group(group_id, caller, db)
    # A discussion lives in its group and goes with it - its messages,
    # quotes and trip plans too, for good. Said first, and only done when
    # asked again knowing that (force).
    from models import Discussion
    talks = db.query(Discussion).filter(Discussion.group_id == group.id).all()
    if talks and not force:
        names = ", ".join(f'"{d.title}"' for d in talks)
        raise HTTPException(409, f"This group holds the discussion {names} - deleting the group deletes "
                                 "the discussion too, with its messages, quotes and trip plans, and it can't be brought back.")
    db.delete(group)
    db.commit()

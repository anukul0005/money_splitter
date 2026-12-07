from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import or_
from sqlalchemy.orm import Session

from auth import current_user
from database import get_db
from models import Activity, ActivitySeen, Group, Member, Notice, User
from schemas import ActivityOut

router = APIRouter(prefix="/activity", tags=["activity"])


def _visible_group_ids(name: str, db: Session) -> list[int]:
    """Groups the named user is a member of — the only feed rows they may see."""
    rows = (
        db.query(Member.group_id)
        .filter(Member.name.ilike(name.strip()))
        .distinct()
        .all()
    )
    return [r[0] for r in rows]


# Discussions' milestones (routers/discussions._feed, "💬 <title>") stay in
# the group's record - a discussion's Activity tab shows them - but not in this
# feed or its badge: each discussion has its own notifications and activity.
_NOT_DISCUSSIONS = or_(Activity.summary.is_(None), ~Activity.summary.like("💬 %"))


def _last_seen(name: str, db: Session):
    row = db.query(ActivitySeen).filter(ActivitySeen.user_name.ilike(name.strip())).first()
    return row.last_seen_at if row else None


def _is_unread(created_at, last_seen) -> bool:
    if created_at is None:
        return False
    if last_seen is None:
        return True
    a, b = created_at, last_seen
    # Rows can come back naive (SQLite) or aware (Postgres); compare like for like
    if (a.tzinfo is None) != (b.tzinfo is None):
        a = a.replace(tzinfo=None)
        b = b.replace(tzinfo=None)
    return a > b


def _notices(name: str, db: Session):
    return db.query(Notice).filter(Notice.user_name.ilike(name.strip()))


def _when(r):
    t = r.created_at
    return t.replace(tzinfo=None) if t is not None and t.tzinfo is not None else (t or datetime.min)


@router.get("/", response_model=list[ActivityOut])
def list_activity(limit: int = 40, db: Session = Depends(get_db),
                  caller: User = Depends(current_user)):
    """The caller's feed, newest first: activity in their groups only, and
    the notices sent to them alone (a loan repaid, a payment to confirm).

    Whose feed this is comes from the token. While it was a query parameter
    the group filtering below was real but pointless — anyone could ask for
    anyone else's feed by typing their name.
    """
    name = caller.name
    limit = max(1, min(limit, 100))
    group_ids = _visible_group_ids(name, db)
    last_seen = _last_seen(name, db)

    out: list[ActivityOut] = []
    if group_ids:
        for r in (db.query(Activity)
                  .filter(Activity.group_id.in_(group_ids), _NOT_DISCUSSIONS)
                  .order_by(Activity.created_at.desc(), Activity.id.desc())
                  .limit(limit).all()):
            item = ActivityOut.model_validate(r)
            item.unread = _is_unread(r.created_at, last_seen)
            out.append(item)
    for n in _notices(name, db).order_by(Notice.created_at.desc(), Notice.id.desc()).limit(limit).all():
        out.append(ActivityOut(id=n.id, kind="notice", url=n.url, verb=n.title, summary=n.body,
                               created_at=n.created_at, unread=_is_unread(n.created_at, last_seen)))
    out.sort(key=lambda a: _when(a), reverse=True)
    return out[:limit]


@router.get("/unread-count", response_model=dict)
def unread_count(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    name = caller.name
    group_ids = _visible_group_ids(name, db)
    last_seen = _last_seen(name, db)
    count = 0
    if group_ids:
        q = db.query(Activity).filter(Activity.group_id.in_(group_ids), _NOT_DISCUSSIONS)
        if last_seen is not None:
            q = q.filter(Activity.created_at > last_seen)
        count += q.count()
    q = _notices(name, db)
    if last_seen is not None:
        q = q.filter(Notice.created_at > last_seen)
    return {"count": count + q.count()}


@router.post("/seen", response_model=dict)
def mark_seen(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Move the caller's high-water mark to now, clearing the unread badge."""
    clean = caller.name.strip()
    row = db.query(ActivitySeen).filter(ActivitySeen.user_name.ilike(clean)).first()
    now = datetime.now(timezone.utc)
    if row:
        row.last_seen_at = now
    else:
        db.add(ActivitySeen(user_name=clean, last_seen_at=now))
    db.commit()
    return {"ok": True}

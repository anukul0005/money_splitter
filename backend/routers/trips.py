"""/trips - "Plan a trip" from Home: the AI trip planner (trip_planner.py)
on its own, not in a discussion. Each person sees only their own plans; a
trip someone asked for lately is answered from the plan already made
(trip_planner._reusable), so the same search isn't run twice."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth import current_user
from database import get_db
from models import PersonalTripPlan, User

router = APIRouter(prefix="/trips", tags=["trips"])


class TripIn(BaseModel):
    prompt: str
    parent_id: int | None = None


def _own(db: Session, plan_id: int, caller: User) -> PersonalTripPlan:
    p = db.get(PersonalTripPlan, plan_id)
    if not p or p.user_id != caller.id:
        raise HTTPException(404, "No such plan")
    return p


@router.get("", response_model=dict)
def list_trips(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    import trip_planner
    from database import get_settings
    from routers.discussions import _trip_out
    rows = (db.query(PersonalTripPlan).filter(PersonalTripPlan.user_id == caller.id)
            .order_by(PersonalTripPlan.id.desc()).limit(50).all())
    for p in rows:
        trip_planner.mark_stale(db, p)
    return {"plans": [_trip_out(p, False) for p in rows], "web_search": bool(get_settings().tavily_api_key)}


@router.post("", response_model=dict)
def create_trip(payload: TripIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    import trip_planner
    from routers.discussions import _trip_out
    prompt = payload.prompt.strip()
    if len(prompt) < 8:
        raise HTTPException(400, "Describe the trip - where, when, how many people, the budget")
    running = db.query(PersonalTripPlan).filter(PersonalTripPlan.user_id == caller.id,
                                                PersonalTripPlan.status == "running").all()
    for p in running:
        trip_planner.mark_stale(db, p)
    if any(p.status == "running" for p in running):
        raise HTTPException(409, "A plan is already being made - wait for it to finish")
    if payload.parent_id:
        _own(db, payload.parent_id, caller)
    p = PersonalTripPlan(user_id=caller.id, parent_id=payload.parent_id, created_by=caller.name,
                         prompt=prompt[:2000], status="running", steps_json="[]")
    db.add(p)
    db.commit()
    db.refresh(p)
    trip_planner.start(p.id, personal=True)
    return _trip_out(p, True)


@router.get("/{plan_id}", response_model=dict)
def get_trip(plan_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    import trip_planner
    from routers.discussions import _trip_out
    p = _own(db, plan_id, caller)
    trip_planner.mark_stale(db, p)
    return _trip_out(p, True)


@router.delete("/{plan_id}", response_model=dict)
def delete_trip(plan_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    p = _own(db, plan_id, caller)
    if p.status == "running":
        raise HTTPException(409, "Wait for it to finish first")
    db.query(PersonalTripPlan).filter(PersonalTripPlan.parent_id == p.id).update({PersonalTripPlan.parent_id: None})
    db.delete(p)
    db.commit()
    return {"deleted": plan_id}

"""/outings - the AI outing planner (outing_planner.py): eating out, drinks
or a place to visit, and what it will cost. Each person's plans are their own."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth import current_user
from database import get_db
from models import OutingPlan, User

router = APIRouter(prefix="/outings", tags=["outings"])
STALE_AFTER = timedelta(minutes=6)


class OutingIn(BaseModel):
    prompt: str
    parent_id: int | None = None


def _loads(s, default):
    try:
        return json.loads(s) if s else default
    except ValueError:
        return default


def _stale(db: Session, p: OutingPlan) -> None:
    """A plan cut off by a restart never finishes - say so instead of spinning."""
    if p.status == "running" and p.created_at:
        at = p.created_at if p.created_at.tzinfo else p.created_at.replace(tzinfo=timezone.utc)
        if datetime.now(timezone.utc) - at > STALE_AFTER:
            p.status, p.error = "failed", "This plan was interrupted - run it again."
            db.commit()


def _out(p: OutingPlan, full: bool) -> dict:
    plan = _loads(p.plan_json, None)
    money = _loads(p.budget_json, None) or {}
    spec = _loads(p.spec_json, None) or {}
    first = (money.get("options") or [{}])[0]
    out = {"id": p.id, "parent_id": p.parent_id, "prompt": p.prompt, "status": p.status, "error": p.error,
           "created_at": p.created_at, "title": plan["title"] if plan else None,
           "people": money.get("people") or spec.get("people"), "area": spec.get("area") or spec.get("city"),
           "when": spec.get("when"), "kind": spec.get("kind"),
           "options": len(plan["options"]) if plan else 0,
           # the card shows the cheapest option's cost ("from")
           "per_person": min((o["per_person"] for o in money.get("options", [])), default=first.get("per_person")),
           "group_total": min((o["group_total"] for o in money.get("options", [])), default=first.get("group_total")),
           "budget_per_person": money.get("budget_per_person")}
    if full:
        research = _loads(p.research_json, {}) or {}
        out.update(steps=_loads(p.steps_json, []), spec=spec or None, plan=plan, budget=money,
                   legs=research.get("legs", []),
                   sources=[{k: s.get(k) for k in ("id", "kind", "title", "url", "checked")}
                            for s in research.get("sources", [])])
    return out


def _own(db: Session, plan_id: int, caller: User) -> OutingPlan:
    p = db.get(OutingPlan, plan_id)
    if not p or p.user_id != caller.id:
        raise HTTPException(404, "No such plan")
    return p


@router.get("", response_model=dict)
def list_outings(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    from database import get_settings
    rows = db.query(OutingPlan).filter(OutingPlan.user_id == caller.id).order_by(OutingPlan.id.desc()).limit(50).all()
    for p in rows:
        _stale(db, p)
    return {"plans": [_out(p, False) for p in rows], "web_search": bool(get_settings().tavily_api_key)}


@router.post("", response_model=dict)
def create_outing(payload: OutingIn, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    import outing_planner
    prompt = " ".join(payload.prompt.split())
    if len(prompt) < 6:
        raise HTTPException(400, "Say where you're going or what you'd like to do, and for how many")
    running = db.query(OutingPlan).filter(OutingPlan.user_id == caller.id, OutingPlan.status == "running").all()
    for p in running:
        _stale(db, p)
    if any(p.status == "running" for p in running):
        raise HTTPException(409, "A plan is already being made - wait for it to finish")
    if payload.parent_id:
        _own(db, payload.parent_id, caller)
    p = OutingPlan(user_id=caller.id, parent_id=payload.parent_id, prompt=prompt[:1000], status="running", steps_json="[]")
    db.add(p)
    db.commit()
    db.refresh(p)
    outing_planner.start(p.id)
    return _out(p, True)


@router.get("/{plan_id}", response_model=dict)
def get_outing(plan_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    p = _own(db, plan_id, caller)
    _stale(db, p)
    return _out(p, True)


@router.delete("/{plan_id}", response_model=dict)
def delete_outing(plan_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    p = _own(db, plan_id, caller)
    if p.status == "running":
        raise HTTPException(409, "Wait for it to finish first")
    db.query(OutingPlan).filter(OutingPlan.parent_id == p.id).update({OutingPlan.parent_id: None})
    db.delete(p)
    db.commit()
    return {"deleted": plan_id}

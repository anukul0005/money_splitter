"""Merchants - every shop, service and business you've paid that isn't food
or drink (that side is "Places I've eaten at", routers/food.py /my-places).

A payment's merchant is the statement's payee (Expense.merchant) when it is
a business - by the business words in its name, a known brand, or a label
someone taught for it (MerchantLabel) - never a friend paid by UPI. A
payment typed by hand joins a merchant when its description is that
merchant's name, or names a known brand ("Uber", "Blinkit"). Amounts are
your own share, as the group's stats count it.
"""
from __future__ import annotations

import re
from collections import Counter, defaultdict

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from auth import caller_groups, current_user
from database import get_db
from merchant_memory import is_food, key
from models import Expense, MerchantLabel, User
from routers.stats import _member_share
from spend_categories import _BUSINESS, _rule

router = APIRouter(prefix="/merchants", tags=["merchants"])

HIDDEN_PERSON = "Hidden person"
# Not spending at a merchant: money moved between people, F&B (its own page)
_SKIP_CATS = re.compile(r"alcohol|transfer|loan|settle|income|salary|refund|one-off|investment|repay", re.I)
_SUFFIX = re.compile(r"\b(private|pvt|limited|ltd|llp|india|co|inc)\b\.?", re.I)


def _nice(name: str) -> str:
    """ "BLINK COMMERCE PRIVATE LIMITED" -> "Blink Commerce"."""
    s = _SUFFIX.sub(" ", name or "")
    s = re.sub(r"[\s.,\-]+$", "", " ".join(s.split())) or " ".join((name or "").split())
    return s.title() if s.isupper() else s


def _short(title: str | None) -> bool:
    t = " ".join((title or "").split())
    return 2 <= len(t) <= 30 and len(t.split()) <= 3 and sum(c.isdigit() for c in t) <= 2


def _rows(db: Session, caller: User):
    """(expense, merchant key, display name, my share) for each payment at a merchant."""
    gids = [g.id for g in caller_groups(db, caller, history=False)]
    if not gids:
        return []
    es = db.query(Expense).filter(Expense.group_id.in_(gids)).all()
    taught = {lab.merchant_key for lab in db.query(MerchantLabel)
              .filter(MerchantLabel.owner.in_(["", caller.name])).all()}

    def countable(e) -> bool:
        if is_food(e.category, e.subcategory) or e.category == "Food & Dining":
            return False
        return not _SKIP_CATS.search(f"{e.category or ''} {e.subcategory or ''}")

    names: dict[str, Counter] = defaultdict(Counter)
    picked = []
    for e in es:
        if not countable(e):
            continue
        m = (e.merchant or "").strip()
        k = key(m)
        if m and m != HIDDEN_PERSON and k and (k in taught or _rule(m) or _BUSINESS.search(m)):
            names[k][_nice(m)] += 1
            picked.append((e, k))
        else:
            picked.append((e, None))
    out = []
    for e, k in picked:
        if k is None:
            # typed by hand: the description is a merchant's name, or a known brand
            if not _short(e.title):
                continue
            tk = key(e.title)
            if tk in names or _rule(e.title):
                k = tk
                names[k][_nice(e.title)] += 0      # a name to show if it's the only one
            else:
                continue
        share = _member_share(e, caller.name)
        if share is None or share <= 0:
            continue
        out.append((e, k, share))
    shown = {k: (c.most_common(1)[0][0] if c else k) for k, c in names.items()}
    return [(e, k, shown.get(k, k), s) for e, k, s in out]


@router.get("/mine")
def my_merchants(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Each merchant: payments, your total and average, the last date and
    what it mostly is."""
    by: dict[str, dict] = {}
    for e, k, name, share in _rows(db, caller):
        m = by.setdefault(k, {"key": k, "name": name, "payments": 0, "spent": 0.0,
                              "last": None, "first": None, "cats": Counter()})
        m["payments"] += 1
        m["spent"] += share
        d = (e.date or "")[:10] or None
        if d and (not m["last"] or d > m["last"]):
            m["last"] = d
        if d and (not m["first"] or d < m["first"]):
            m["first"] = d
        if e.category:
            m["cats"][e.subcategory or e.category] += 1
    out = []
    for m in by.values():
        cats = m.pop("cats")
        out.append({**m, "spent": round(m["spent"]), "avg": round(m["spent"] / m["payments"]),
                    "category": cats.most_common(1)[0][0] if cats else None})
    out.sort(key=lambda m: (-m["spent"], m["name"]))
    return out


@router.get("/mine/{mkey}")
def my_merchant(mkey: str, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """One merchant's payments, newest first, with totals by month."""
    from models import Group
    hits = [r for r in _rows(db, caller) if r[1] == mkey]
    rows = [(e, s) for e, _, _, s in hits]
    name = hits[0][2] if hits else mkey
    rows.sort(key=lambda r: r[0].date or "", reverse=True)
    groups = {g.id: g.name for g in db.query(Group).filter(Group.id.in_({e.group_id for e, _ in rows})).all()} if rows else {}
    months: Counter = Counter()
    for e, s in rows:
        if e.date:
            months[e.date[:7]] += s
    return {
        "key": mkey, "name": name,
        "spent": round(sum(s for _, s in rows)), "payments": len(rows),
        "months": [{"month": m, "spent": round(v)} for m, v in sorted(months.items())],
        "list": [{"id": e.id, "date": (e.date or "")[:10] or None, "title": e.title, "amount": e.amount,
                  "share": round(s, 2), "category": e.subcategory or e.category,
                  "group": groups.get(e.group_id, ""), "group_id": e.group_id} for e, s in rows],
    }

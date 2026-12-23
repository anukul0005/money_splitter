"""Merchants - every shop, service and business you've paid that isn't food
or drink (that side is "Places I've eaten at", routers/food.py /my-places).

A payment's merchant is the statement's payee (Expense.merchant) when it is
a business - by the business words in its name, a known brand, or a label
someone taught for it (MerchantLabel) - never a friend paid by UPI. A
payment typed by hand joins a merchant when its description is that
merchant's name, or names a known brand ("Uber", "Blinkit"). Amounts are
your own share, as the group's stats count it.

Credit card bills count too: every spend line on your saved bills, under
the name the card page shows it by - less what of it was passed on as a
loan, and skipped when it's in a group already (tied to the line, or the
same amount entered within 2 days), so nothing counts twice.
"""
from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from datetime import date as _date
from types import SimpleNamespace

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from auth import caller_groups, current_user
from database import get_db
from merchant_memory import is_food, key
from models import CreditCard, CreditCardStatement, Expense, Loan, MerchantLabel, User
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


# The company behind a brand, as statements and card bills name it -> the brand
_ALIASES = [
    (r"blink\s*commerce|grofers", "Blinkit"), (r"ani\s*technolog|olacabs|\bola\b", "Ola"), (r"\buber\b", "Uber"),
    (r"roppen|rapido", "Rapido"), (r"bigtree|bookmyshow", "BookMyShow"), (r"amazon|amzn", "Amazon"),
    (r"flipkart", "Flipkart"), (r"myntra", "Myntra"), (r"kiranakart|zepto", "Zepto"),
    (r"supermarket\s*grocery|innovative\s*retail|bigbasket|bbnow", "BigBasket"), (r"one\s*97|paytm", "Paytm"),
    (r"bharti\s*airtel|\bairtel\b", "Airtel"), (r"reliance\s*jio|\bjio\b", "Jio"), (r"apple\s*(media|services)|itunes", "Apple"),
    (r"netflix", "Netflix"), (r"spotify", "Spotify"), (r"urban\s*clap|urban\s*company", "Urban Company"),
    (r"fsn\s*e\s*commerce|nykaa", "Nykaa"), (r"interglobe|indigo", "IndiGo"), (r"\birctc\b", "IRCTC"),
    (r"avenue\s*supermarts|\bd\s*mart\b", "DMart"), (r"dreamplug|\bcred\b", "CRED"), (r"make\s*my\s*trip", "MakeMyTrip"),
    (r"clear\s*trip", "Cleartrip"), (r"lenskart", "Lenskart"), (r"decathlon", "Decathlon"), (r"brainbees|firstcry", "FirstCry"),
    (r"\b1\s*mg\b|tata\s*1mg", "Tata 1mg"), (r"pharmeasy", "PharmEasy"), (r"google\s*play", "Google Play"),
    (r"youtube", "YouTube"), (r"swiggy\s*instamart|instamart", "Instamart"), (r"ajio", "AJIO"), (r"meesho", "Meesho"),
]
_ALIAS_RX = [(re.compile(rx, re.I), name) for rx, name in _ALIASES]
# Words that say nothing about which merchant it is
_FILLER = set("""india pvt private ltd limited llp inc co company corp corporation the and of systems system
technologies technology tech services service solutions payments payment pay online retail retails internet digital
ventures venture enterprises enterprise store stores ecommerce commerce e com www in upi rzp razorpay payu cashfree
billdesk ccavenue pos ecom pte sa ind international global mumbai delhi newdelhi new gurgaon gurugram bangalore
bengaluru noida hyderabad chennai pune kolkata ncr""".split())


def _core(name: str) -> tuple[str, ...]:
    toks = re.sub(r"[^a-z0-9]+", " ", (name or "").lower()).split()
    return tuple(t for t in toks if t not in _FILLER and not any(c.isdigit() for c in t) and len(t) > 1)


def _collate(names: dict[str, Counter]) -> dict[str, tuple[str, str]]:
    """merchant key -> (the merchant it's one with, its name): a brand's
    company names under the brand ("Blink Commerce" is Blinkit); names that
    differ only by words like India, Systems or Pvt Ltd as one ("UBER INDIA
    SYSTEMS" is Uber); and a short name under the one longer name that starts
    with it, when there's just the one ("Amazon" with "Amazon Pay India")."""
    out: dict[str, tuple[str, str]] = {}
    cores: dict[str, tuple] = {}
    for k, c in names.items():
        label = " ".join(c) if c else k
        hit = next((n for rx, n in _ALIAS_RX if rx.search(label) or rx.search(k)), None)
        if hit:
            out[k] = (key(hit), hit)
        else:
            cores[k] = _core(label) or (k,)
    # one key per core
    by_core: dict[tuple, list[str]] = defaultdict(list)
    for k, cr in cores.items():
        by_core[cr].append(k)
    # a short core joins the only longer core that starts with it
    joined: dict[tuple, tuple] = {}
    for cr in by_core:
        longer = {o for o in by_core if len(o) > len(cr) and o[:len(cr)] == cr}
        if longer and len("".join(cr)) >= 4:
            roots = {o for o in longer if not any(len(p) < len(o) and o[:len(p)] == p for p in longer)}
            if len(roots) == 1:
                joined[cr] = roots.pop()
    def root(cr):
        seen = set()
        while cr in joined and cr not in seen:
            seen.add(cr); cr = joined[cr]
        return cr
    groups: dict[tuple, list[str]] = defaultdict(list)
    for cr, ks in by_core.items():
        groups[root(cr)].extend(ks)
    for cr, ks in groups.items():
        tally: Counter = Counter()
        for k in ks:
            tally.update(names[k])
        # the name used most; on a tie the shorter
        name = min(tally.items(), key=lambda kv: (-kv[1], len(kv[0])))[0] if tally else ks[0]
        ck = key(" ".join(cr)) or ks[0]
        for k in ks:
            out[k] = (ck, name)
    return out


def _short(title: str | None) -> bool:
    t = " ".join((title or "").split())
    return 2 <= len(t) <= 30 and len(t.split()) <= 3 and sum(c.isdigit() for c in t) <= 2


def _rows(db: Session, caller: User):
    """(expense, merchant key, display name, my share) for each payment at a merchant."""
    gids = [g.id for g in caller_groups(db, caller, history=False)]
    es = db.query(Expense).filter(Expense.group_id.in_(gids)).all() if gids else []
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
    for x, k, name in _card_rows(db, caller, es):
        names[k][name] += 1
        out.append((x, k, x.amount - x.passed))
    for _, k, _ in out:
        names.setdefault(k, Counter())
    one = _collate(names)
    return [(e, *one.get(k, (k, k)), s) for e, k, s in out if s > 0.5]


def _card_rows(db: Session, caller: User, es: list):
    """(line, merchant key, name) for each spend on the caller's card bills
    that isn't food or drink and isn't counted as an expense already."""
    import card_bills
    import card_details
    from routers.credit_cards import _cycle
    rows = (db.query(CreditCardStatement, CreditCard)
            .join(CreditCard, CreditCard.id == CreditCardStatement.card_id)
            .filter(CreditCardStatement.user_id == caller.id, CreditCardStatement.details_json.isnot(None)).all())
    if not rows:
        return []
    tied = {e.card_ref for e in es if e.card_ref}
    mine = [e for e in es if (e.paid_by or "").strip().lower() == caller.name.lower() and not e.card_ref]
    by_amt: dict[int, list] = defaultdict(list)
    for e in mine:
        by_amt[round(e.amount or 0)].append(e)
    used: set[int] = set()

    def entered(t) -> bool:
        # the same spend typed in by hand: same amount (within a rupee), within 2 days
        try:
            day = _date.fromisoformat((t.get("date") or "")[:10])
        except ValueError:
            return False
        a = float(t["amount"])
        for k in (round(a) - 1, round(a), round(a) + 1):
            for e in by_amt.get(k, []):
                if e.id in used or abs((e.amount or 0) - a) > 1:
                    continue
                try:
                    if abs((_date.fromisoformat((e.date or "")[:10]) - day).days) <= 2:
                        used.add(e.id)
                        return True
                except ValueError:
                    pass
        return False

    passed: dict[str, float] = defaultdict(float)
    for ln in db.query(Loan).filter(Loan.lender.ilike(caller.name), Loan.card_ref.like("bill:%")):
        for r in [ln.card_ref, *(ln.also_refs or "").split(",")]:
            if r:
                passed[r] += ln.principal or 0
    out = []
    for bill, card in rows:
        saved = json.loads(bill.details_json)
        ts = saved.get("transactions") or []
        for i, t in enumerate(ts):
            t["_ref"] = f"bill:{bill.id}:{i}"
        card_details.rerule(ts)
        card_details.apply_known(ts, card_details.known_categories(db, ts, caller.name))
        try:
            card_details.assemble(saved.get("summary") or {}, ts, saved.get("read_at"), _cycle(bill))
        except Exception:
            pass
        cname = card_bills.card_name(card)
        for t in ts:
            if t.get("excluded") or t.get("type") != "debit" or t.get("category") == "Card fees & interest":
                continue
            cat, sub = t.get("category"), t.get("subcategory")
            if is_food(cat, sub) or cat == "Food & Dining" or _SKIP_CATS.search(f"{cat or ''} {sub or ''}"):
                continue
            amount = float(t.get("amount") or 0) - float(t.get("on_emi") or 0)
            ref = t.get("_ref")
            if amount <= 0.5 or ref in tied or entered(t):
                continue
            name = card_details.shown_name(t)
            k = key(name)
            if not k:
                continue
            out.append((SimpleNamespace(id=f"c{ref}", date=(t.get("date") or "")[:10], title=name, amount=round(amount, 2),
                                        category=cat, subcategory=sub, group_id=None, card=cname,
                                        passed=min(passed.get(ref, 0.0), amount)), k, _nice(name)))
    return out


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
    gids = {e.group_id for e, _ in rows if e.group_id}
    groups = {g.id: g.name for g in db.query(Group).filter(Group.id.in_(gids)).all()} if gids else {}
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
                  "group": groups.get(e.group_id, "") if e.group_id else getattr(e, "card", ""), "group_id": e.group_id,
                  "card": getattr(e, "card", None)} for e, s in rows],
    }

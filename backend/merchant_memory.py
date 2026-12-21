"""What statement payees are, learnt from people describing payments by hand.

A statement line names its payee the way the bank does - "SRI SAI FILLING
STN PVT", "BHARAT ENT 22" - and those names defeat the keyword rules and
the LLM alike. But when the person writes their own description on one of
those payments ("Petrol"), either by editing the imported row or because
it was merged with an expense they had already entered, the categoriser
works out a category from that text. That category is what the payee is.

learn() stores it as a MerchantLabel, and every statement import after that
- by anyone on the app - files that payee's payments under it
(routers/expenses.py), with no LLM call. Earlier imports of the payee that
nobody has touched are re-filed at the same moment.

Places to eat are learnt by name too. Writing "Lunch at McDonald's" on a
"CONNAUGHT PLAZA REST" payment makes McDonald's the venue of every payment
to that payee - the untouched imports (whose title becomes the name), the
ones people described without naming the place ("lunch"), and every later
import - so the knowledge base counts them as visits to one place.

A payee that is only a person's name ("NEERAJ KUMAR", Khao Pio (Snacks)'s
UPI) is learnt for everyone too, at any amount. A masked number or phone UPI
id, which says nothing about who was paid, is never learnt.
"""
from __future__ import annotations

import re

from sqlalchemy import func, or_

from spend_categories import _ANONYMOUS, _BUSINESS, _rule, tea_stall_overpaid

# Categories that say nothing about a payee - not worth remembering.
_UNINFORMATIVE = {"Other", "Small vendors", "One-off payments"}
# Rows a label may re-file: imported and never described by a person.
_REFILEABLE = ("import", "merchant")
EVERYONE = ""


def fits(lab, amount) -> bool:
    """lab applies to a payment of this amount (see MerchantLabel.max_amount)."""
    return lab is not None and (lab.max_amount is None or (amount or 0) <= lab.max_amount + 0.01)


def _person(merchant: str, venue: str | None = None) -> bool:
    return not (_rule(merchant) or _BUSINESS.search(merchant or ""))


# Payees the app knows for a fact, for everyone: (payee, category,
# subcategory, place). NEERAJ KUMAR is the UPI of Khao Pio's snacks counter;
# the liquor shop, paid as KHAO PIO itself, is another place - Khao Pio (FL).
FIXED = [("NEERAJ KUMAR", "Food & Dining", "Street food & snacks", "Khao Pio (Snacks)")]
KHAO_SNACKS, KHAO_FL = "Khao Pio (Snacks)", "Khao Pio (FL)"
KHAO_SNACKS_MAX = 300


# What a Khao Pio bill says it was for. Drinks: a kind of drink, a brand
# sold at the liquor shop, or a bottle size. Snacks: the counter's own word.
_KHAO_DRINK = re.compile(
    r"\b(beer|whisk(?:e)?y|vodka|rum|gin|wine|brandy|liquor|daru|theka|kingfisher|smirnoff|bacardi|budweiser|"
    r"tuborg|heineken|carlsberg|bira|old\s*monk|magic\s*moments|black\s*&\s*white|blenders|royal\s*stag|"
    r"mcdowell|8\s*pm|imperial\s*blue|signature|antiquity|teachers?|jameson|absolut|breezer|\d{2,4}\s*ml)\b", re.I)
_KHAO_SNACK = re.compile(r"\b(snacks?|namkeen|chips|kurkure|maggi|samosa|chaat|patties|sandwich)\b", re.I)


def _khao(e) -> bool:
    from places import place_key
    return key(e.merchant) == "neerajkumar" or any(
        place_key(n).startswith(("khaopio", "khaopiyo")) for n in (e.venue, e.title, e.merchant) if n)


def split_place(e) -> bool:
    """Khao Pio is two places - the liquor shop, Khao Pio (FL), and the
    snacks counter next to it, Khao Pio (Snacks) - and "Khao Pio" alone,
    the name the AI usually reads, can be either. Decided on what the bill
    says, in this order:
      1. paid to the snacks counter's UPI (NEERAJ KUMAR)       -> Snacks
      2. a drink named (beer, Smirnoff, 650ML ...)             -> FL
      3. snacks named ("KHAO PIO (Snacks)")                    -> Snacks
      4. filed as Alcohol, or over KHAO_SNACKS_MAX             -> FL
      5. anything else - a small bill, nothing named           -> Snacks
    So a ₹55 snacks bill can't land at the liquor shop because the AI read
    "Khao Pio", and a ₹210 Kingfisher can't pass as food. Run on every
    expense as it's categorised (expense_classifier._guard); a category a
    person chose by hand is never touched (the caller filters on source).
    True when it changed e."""
    if not _khao(e):
        return False
    text = " ".join(x for x in (e.title, e.notes) if x)
    if key(e.merchant) == "neerajkumar":
        fl = False
    elif _KHAO_DRINK.search(text):
        fl = True
    elif _KHAO_SNACK.search(text):
        fl = False
    else:
        fl = e.category == "Alcohol" or (e.amount or 0) > KHAO_SNACKS_MAX
    if fl:
        want = (KHAO_FL, "Alcohol", "Liquor store")
    else:                        # snacks: keeping a finer food subcategory the AI gave (a cold drink, say)
        want = (KHAO_SNACKS, "Food & Dining",
                e.subcategory if e.category == "Food & Dining" and e.subcategory else "Street food & snacks")
    if (e.venue, e.category, e.subcategory) == want:
        return False
    e.venue, e.category, e.subcategory = want
    if e.category_source in ("import", "merchant", "llm", None):
        e.category_source = "rules"
    return True


def _khao_pio(db) -> None:
    """Split the one "Khao Piyo" place into its two: the liquor bought there
    is Khao Pio (FL), the rest Khao Pio (Snacks); "Khao Pio" said alone from
    now on is the liquor shop."""
    from models import Expense, PlaceAlias
    from places import merge, place_key
    keys = {"khaopiyo", "khaopio"}
    for e in db.query(Expense).filter(Expense.venue.isnot(None)).all():
        if place_key(e.venue) in keys and e.category == "Alcohol":
            e.venue = KHAO_FL
            _touched(db, [e.id])
    for e in db.query(Expense).filter(Expense.venue.is_(None), Expense.category == "Alcohol").all():
        if place_key(e.title).startswith("khaopio"):
            e.venue = KHAO_FL
            _touched(db, [e.id])
    # A big bill there that isn't the snacks counter's UPI is the liquor shop's
    # (₹1,914 for a group) - Khao Pio (Snacks) is ₹10-200 a visit
    for e in db.query(Expense).filter(Expense.category_source.in_(("import", "merchant", "llm", "rules"))).all():
        if split_place(e):
            _touched(db, [e.id])
    db.flush()
    merge(db, ["Khao Piyo", "KHAO PIO - Snacks"], KHAO_SNACKS, by="#system")
    db.flush()
    row = db.query(PlaceAlias).filter(PlaceAlias.alias_key == "khaopio").first()
    if row:
        row.name = KHAO_FL
    else:
        db.add(PlaceAlias(alias_key="khaopio", name=KHAO_FL, created_by="#system"))
    for payee, cat, sub, venue in FIXED:
        learn(db, payee, cat, sub, "#system", venue)


def key(merchant: str | None) -> str:
    """Case, spaces and punctuation dropped - the import's own payee key
    (routers/expenses._norm)."""
    return "".join(ch for ch in (merchant or "").lower() if ch.isalnum())


def _scope(merchant: str, teacher: str, venue: str | None = None) -> str | None:
    """Who a label for this payee applies to: EVERYONE for a business, the
    teacher alone for a person's name, None for an anonymous payee.

    A person's name that turned out to be a place to eat ("Mr Akhilesh
    Rajak" is Patiala Seekh Kabab) is that shop's UPI account, not a friend
    - so it's shared like any business: whoever pays it next is eating there."""
    m = (merchant or "").strip()
    if len(key(m)) < 4 or "*" in m or _ANONYMOUS.search(m) or sum(c.isdigit() for c in m) >= 6:
        return None
    return EVERYONE      # a person's name too - capped, see learn()


def _described(e) -> bool:
    """The person put their own words on it - a title that isn't just the
    payee name copied in, or notes ("KHAO PIO (Snacks)" under a title left
    as "NEERAJ KUMAR"). An import's own merge note ("PhonePe: X") isn't."""
    def own(s: str | None) -> bool:
        k = key(s)
        return bool(k) and k != key(e.merchant)
    return own(e.title) or own(_MERGE_NOTE.sub("", e.notes or ""))


def is_food(category: str | None, subcategory: str | None) -> bool:
    """A category whose venue is a place to eat - as knowledge.index_expense
    decides it."""
    return category == "Food & Dining" or (category == "Alcohol" and subcategory == "Bar")


def _touched(db, ids) -> None:
    """Rows changed behind their own request's back - collected on the
    session so the caller can re-index them in the knowledge base."""
    db.info.setdefault("merchant_touched", set()).update(ids)


def touched(db) -> list[int]:
    """Ids of rows learn()/fill_venue() changed on this session, cleared."""
    return sorted(db.info.pop("merchant_touched", set()))


def recognise_place(db, e) -> bool:
    """A statement payment described by a person whose words name a place
    to eat already on file - "Mr Akhilesh Rajak - patiyala seekh kabab" -
    gets that place and its usual category, whatever the AI made of it
    (it said "Small vendors", no venue). Call before learn_from, which then
    teaches the payee. True when it changed e."""
    from places import known_place_in
    if not (e.merchant and not e.venue and _described(e)) or e.parts:
        return False
    hit = known_place_in(db, f"{e.title or ''} {e.notes or ''}")
    if not hit:
        return False
    e.venue = hit[0]
    if not is_food(e.category, e.subcategory):
        e.category, e.subcategory = hit[1], hit[2]
    if e.id:
        _touched(db, [e.id])
    return True


def name_known_place(db, e) -> str | None:
    """Give e the place on file its own words name, when e is a meal or a
    bar visit that names none - typed by hand or not. Returns the venue
    set, else None. The caller commits."""
    from places import known_place_in
    if e.venue or e.parts or not is_food(e.category, e.subcategory):
        return None
    hit = known_place_in(db, f"{e.title or ''} {e.notes or ''}")
    if not hit:
        return None
    e.venue = hit[0]
    if e.id:
        _touched(db, [e.id])
    return hit[0]


_PLACES_MARK = "#places-in-descriptions-v1"


def place_visits_once() -> int:
    """Once: every meal or bar visit with no venue whose description names
    a place on file gets it, and is re-indexed - so it shows on that place's
    page. Returns how many changed."""
    from database import get_session_factory
    from models import Expense, MerchantLabel

    db = get_session_factory()()
    try:
        if db.query(MerchantLabel.id).filter(MerchantLabel.merchant_key == _PLACES_MARK).first():
            return 0
        rows = (db.query(Expense)
                .filter(Expense.venue.is_(None),
                        or_(Expense.category == "Food & Dining",
                            (Expense.category == "Alcohol") & (Expense.subcategory == "Bar")))
                .all())
        for e in rows:
            name_known_place(db, e)
        db.add(MerchantLabel(merchant_key=_PLACES_MARK, owner="#system", merchant="-",
                             category="-", taught_by="#system"))
        changed = touched(db)
        db.commit()
        print(f"[places] named the place on {len(changed)} visit(s) from their descriptions")
    finally:
        db.close()
    if changed:
        from routers.expenses import _index_many_bg
        _index_many_bg(changed)
    return len(changed)


def learn_from(db, e) -> None:
    """Remember what e's payee is, when e is a statement payment a person
    described and that description has been categorised. Call after the
    category is set; the caller commits. A category picked by hand
    teaches even with the payee name left as the title."""
    if not (e.merchant and e.category and not e.parts):
        return
    if tea_stall_overpaid(e.amount, e.title, e.merchant, e.venue):
        return          # not what this payee is - see spend_categories.TEA_STALL_MAX
    if not (_described(e) or e.category_source == "user"):
        return
    if e.category_source not in ("llm", "user", "rules") or e.category in _UNINFORMATIVE:
        return
    # A payee the rules already know ("APPLE MEDIA SERVICES" is a
    # subscription) described as something else is almost always a payment
    # an import paired with the wrong entry on amount and date - not what the
    # payee is. Only a category picked by hand overrides the rules.
    hit = _rule(e.merchant)
    if hit and hit[0] != e.category and e.category_source != "user":
        return
    venue = e.venue if is_food(e.category, e.subcategory) else None
    learn(db, e.merchant, e.category, e.subcategory, e.paid_by, venue)


def learn(db, merchant: str, category: str, subcategory: str | None, teacher: str,
          venue: str | None = None, shared: bool = False) -> None:
    """shared: the payee is known to be a business (a card statement's
    merchant - a card swipe never pays a person), so the label is everyone's
    even when its name reads like a person's ("SRI RAM AND SON")."""
    from models import Expense, MerchantLabel

    owner = _scope(merchant, teacher, venue if is_food(category, subcategory) else None)
    if owner is None:
        return
    if shared:
        owner = EVERYONE
    k = key(merchant)
    if owner != EVERYONE and db.query(MerchantLabel.id).filter(
            MerchantLabel.merchant_key == k, MerchantLabel.owner == EVERYONE).first():
        owner = EVERYONE     # already known to everyone as a place: "lunch" there updates that
    lab = (db.query(MerchantLabel)
           .filter(MerchantLabel.merchant_key == k, MerchantLabel.owner == owner).first())
    old_venue = lab.venue if lab else None
    # A description that doesn't name the place ("lunch") leaves the name
    # someone gave before; one that moves the payee off food drops it.
    if not venue and is_food(category, subcategory):
        venue = old_venue
    if not is_food(category, subcategory):
        venue = None
    db.flush()
    cap = None
    if lab is None:
        lab = MerchantLabel(merchant_key=k, owner=owner, merchant=merchant.strip()[:200],
                            category=category, subcategory=subcategory, venue=venue, taught_by=teacher,
                            max_amount=cap)
        db.add(lab)
    elif (lab.category, lab.subcategory, lab.venue, lab.taught_by, lab.max_amount) != (category, subcategory, venue, teacher, cap):
        lab.category, lab.subcategory, lab.venue, lab.taught_by, lab.max_amount = category, subcategory, venue, teacher, cap
    else:
        return
    apply(db, lab, old_venue)


def _refileable(row) -> bool:
    """Imported and never described by a person - including imports from
    before category_source was kept, whose title is still the payee name."""
    return row.category_source in _REFILEABLE or (
        row.category_source is None and key(row.title) == key(row.merchant))


def apply(db, lab, old_venue: str | None = None) -> None:
    """Bring every payment to lab's payee in line with it: the ones nobody
    described take the whole answer; the ones people did keep their own
    category, and take the place's name when theirs is food and names no
    place of its own - none, the payee's bank name, or the name this payee
    had before (old_venue)."""
    from models import Expense

    # The app's sessions don't autoflush: payee names just recorded on rows
    # (an import's merge, the backfill) must reach the database before the
    # match below can see them.
    db.flush()
    squashed = func.lower(func.regexp_replace(Expense.merchant, "[^a-zA-Z0-9]", "", "g"))
    q = db.query(Expense).filter(Expense.merchant.isnot(None), squashed == lab.merchant_key)
    if lab.owner != EVERYONE:
        q = q.filter(func.lower(Expense.paid_by) == lab.owner.lower())
    cat, sub, venue = lab.category, lab.subcategory, lab.venue
    changed = []
    for row in q.all():
        if tea_stall_overpaid(row.amount, row.title, row.merchant):
            continue        # stays unclassified, whatever the payee usually is
        if not fits(lab, row.amount):
            continue        # too big to be this shop - a person's name paid a person
        if _refileable(row):
            title = venue or row.merchant
            if (row.category, row.subcategory, row.venue, row.title, row.category_source) \
                    != (cat, sub, venue, title, "merchant"):
                row.category, row.subcategory, row.category_source = cat, sub, "merchant"
                row.venue, row.title = venue, title
                changed.append(row.id)
        elif venue and row.venue != venue and is_food(row.category, row.subcategory) and (
                row.venue in (None, old_venue) or key(row.venue) == key(row.merchant)):
            row.venue = venue
            changed.append(row.id)
    _touched(db, changed)
    db.flush()


def fill_venue(db, e) -> None:
    """Name e's place from its payee's label when e is food at a payee
    someone named but e itself names no place ("lunch" on a CONNAUGHT
    PLAZA REST payment -> McDonald's). The caller commits."""
    if not (e.merchant and not e.venue and is_food(e.category, e.subcategory)):
        return
    if tea_stall_overpaid(e.amount, e.title, e.merchant):
        return
    lab = labels_for(db, {key(e.merchant)}, e.paid_by).get(key(e.merchant))
    if fits(lab, e.amount) and lab.venue:
        e.venue = lab.venue
        if e.id:
            _touched(db, [e.id])


# What a statement import appends to the notes of an expense it merged with
# ("... · PhonePe: SHREE KRISHNA ENTERPRISES") - routers/expenses.run_import.
_MERGE_NOTE = re.compile(r"(?:^|·\s*)(?:PhonePe|Google Pay|GPay|Paytm|BHIM|Amazon Pay|CRED): (.+?)\s*$")


# Marks the backfill as done. Not a payee key - those are letters and digits
# only - so no import ever matches it. Bump the version to run it again
# after learning something new (v2: places to eat; v3: imports from before
# category_source was kept; v4: descriptions naming a known place the AI
# didn't read as one; v5: person-named payees that are places to eat
# shared with everyone; v6: notes count as a description, and near
# spellings of short place names match).
# v7: person-named payees shared with everyone. v8: no amount limit on
# them, and Khao Pio's two places (_khao_pio). v9: big Khao Pio bills are FL's.
# v10: any spelling of it (split_place).
_BACKFILL_MARK = "#backfill-v10"


def share_places(db) -> int:
    """Labels kept for their teacher alone because the payee is a person's
    name, but which name a place to eat: shared with everyone (_scope).
    Returns how many."""
    from models import MerchantLabel
    n = 0
    for lab in db.query(MerchantLabel).filter(MerchantLabel.owner.notin_([EVERYONE, "#system"])).all():
        shared = (db.query(MerchantLabel)
                  .filter(MerchantLabel.merchant_key == lab.merchant_key, MerchantLabel.owner == EVERYONE).first())
        if shared:
            db.delete(lab)            # the shared one already says what this payee is
            target = shared
        else:
            lab.owner = EVERYONE
            target = lab
        db.flush()
        apply(db, target)
        n += 1
    return n


def backfill() -> int:
    """Once per _BACKFILL_MARK: record the payee of every statement payment
    that lacks one - from the merge note on an entry an import merged with,
    else, on an import nobody touched, its title - then learn from every
    one people described (oldest first, so the latest answer wins) and
    bring every payment in line with every label. Returns the label count."""
    from database import get_session_factory
    from models import Expense, MerchantLabel

    db = get_session_factory()()
    try:
        if db.query(MerchantLabel.id).filter(MerchantLabel.merchant_key == _BACKFILL_MARK).first():
            return 0
        rows = (db.query(Expense)
                .filter(or_(Expense.merchant.isnot(None), Expense.txn_ref.isnot(None),
                            Expense.notes.like("%: %")))
                .order_by(Expense.date, Expense.id).all())
        for e in rows:
            if e.merchant:
                continue
            m = _MERGE_NOTE.search(e.notes or "")
            if m:
                e.merchant = m.group(1)[:200]
            elif e.txn_ref and e.category_source in (None, "import") and e.title:
                e.merchant = e.title[:200]
        for e in rows:
            recognise_place(db, e)
            learn_from(db, e)
        share_places(db)
        db.query(MerchantLabel).filter(MerchantLabel.max_amount.isnot(None)).update({MerchantLabel.max_amount: None})
        _khao_pio(db)
        for lab in db.query(MerchantLabel).filter(MerchantLabel.owner != "#system").all():
            apply(db, lab)
        for e in rows:      # "lunch" there before anyone named the place
            fill_venue(db, e)
        db.query(MerchantLabel).filter(MerchantLabel.owner == "#system").delete()
        db.add(MerchantLabel(merchant_key=_BACKFILL_MARK, owner="#system", merchant="-",
                             category="-", taught_by="#system"))
        changed = touched(db)
        db.commit()
        made = db.query(MerchantLabel).filter(MerchantLabel.owner != "#system").count()
        print(f"[merchant-memory] backfill: {made} payee label(s), {len(changed)} expense(s) updated")
    finally:
        db.close()
    if changed:
        from routers.expenses import _index_many_bg
        _index_many_bg(changed)
    return made


_AUTOPAY_MARK = "#repair-autopay-v2"   # v2: entries filed under Entertainment too; shared-group ones moved to the month


def _monthly_group(db, person: str | None, day: str | None):
    """person's "MONTHLY EXPENSES <MON> <YEAR>" group for day's month - made
    if missing, as a statement import would. None when day can't be read."""
    from models import Group, Member
    months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
    try:
        name = f"MONTHLY EXPENSES {months[int(day[5:7]) - 1]} {day[:4]}"
    except (TypeError, ValueError, IndexError):
        return None
    if not person:
        return None
    for g in db.query(Group).filter(func.upper(Group.name) == name).all():
        if len(g.members) == 1 and (g.members[0].name or "").lower() == person.lower():
            return g
    g = Group(name=name, description="", emoji="💰", category="personal")
    db.add(g)
    db.flush()
    db.add(Member(group_id=g.id, name=person))
    db.flush()
    db.refresh(g)
    return g


def repair_autopay() -> dict:
    """Once: undo what wrong amount-and-date pairings taught about autopay
    payees. A ₹119 Apple Music renewal was merged into a ₹119 "Laxman Jhula"
    entry of the same day; the entry's description then taught that APPLE
    MEDIA SERVICES is Laxman Jhula, and every Apple payment was re-filed so.

      1. a label saying a subscription payee (spend_categories' rule) is
         something else is dropped, and the payments it re-filed go back to
         the rule's category;
      2. an entry described by a person that took such a payee's payment but
         doesn't name it gives the payment back: the entry loses the payee
         and transaction id, and the payment becomes its own expense in the
         same monthly group (in a shared group it is only unlinked - the
         next statement import adds it to the month).
    Returns counts; prints what it changed."""
    from database import get_session_factory
    from models import Expense, Group, MerchantLabel
    from spend_categories import _rule

    autopay = ("Entertainment", "Subscriptions")
    db = get_session_factory()()
    out = {"labels": 0, "refiled": 0, "split": 0, "unlinked": 0}
    try:
        if db.query(MerchantLabel.id).filter(MerchantLabel.merchant_key == _AUTOPAY_MARK).first():
            return out
        bad_keys = set()
        for lab in db.query(MerchantLabel).filter(MerchantLabel.owner != "#system").all():
            if _rule(lab.merchant) == autopay and lab.category != autopay[0]:
                print(f"[repair-autopay] label {lab.merchant!r} -> {lab.category}/{lab.venue} dropped")
                bad_keys.add(lab.merchant_key)
                db.delete(lab)
                out["labels"] += 1
        db.flush()
        rows = db.query(Expense).filter(Expense.merchant.isnot(None)).all()
        for e in rows:
            if _rule(e.merchant) != autopay or (e.category, e.subcategory) == autopay:
                continue
            if e.category_source == "merchant" or (e.category_source == "import" and key(e.merchant) in bad_keys):
                e.category, e.subcategory = autopay
                e.venue, e.title, e.category_source = None, e.merchant, "import"
                _touched(db, [e.id])
                out["refiled"] += 1
                continue
            if e.category_source in ("import", "merchant") or not e.txn_ref or e.parts:
                continue
            words = key(f"{e.title or ''} {_MERGE_NOTE.sub('', e.notes or '')} {e.venue or ''}")
            if key(e.merchant)[:5] in words:
                continue                 # the entry says it was this payee
            group = db.get(Group, e.group_id)
            monthly = group if (group and group.name.upper().startswith("MONTHLY EXPENSES")
                                and len(group.members) == 1) else _monthly_group(db, e.paid_by, e.date)
            print(f"[repair-autopay] {e.date} Rs {e.amount} {e.title!r} gives back {e.merchant!r}"
                  f" ({'to ' + monthly.name if monthly else 'unlinked'})")
            if monthly:
                db.add(Expense(group_id=monthly.id, date=e.date, category=autopay[0], subcategory=autopay[1],
                               category_source="import", title=e.merchant, merchant=e.merchant, amount=e.amount,
                               paid_by=e.paid_by, participants=None, divider=1, individual_amount=e.amount,
                               payment_mode="upi", notes=None, txn_time=e.txn_time, time_bucket=e.time_bucket,
                               txn_ref=e.txn_ref))
                out["split"] += 1
            else:
                out["unlinked"] += 1
            e.notes = _MERGE_NOTE.sub("", e.notes or "").strip(" ·") or None
            e.merchant, e.txn_ref = None, None
            _touched(db, [e.id])
        db.add(MerchantLabel(merchant_key=_AUTOPAY_MARK, owner="#system", merchant="-",
                             category="-", taught_by="#system"))
        changed = touched(db)
        db.commit()
        print(f"[repair-autopay] {out}")
    finally:
        db.close()
    if changed:
        from routers.expenses import _index_many_bg
        _index_many_bg(changed)
    return out


def labels_for(db, keys, user_name: str) -> dict:
    """{payee key: MerchantLabel} for the given keys as user_name sees them:
    their own label for a payee first, else the one everyone shares."""
    from models import MerchantLabel

    keys = {k for k in keys if k}
    if not keys:
        return {}
    rows = (db.query(MerchantLabel)
            .filter(MerchantLabel.merchant_key.in_(keys),
                    or_(MerchantLabel.owner == EVERYONE,
                        func.lower(MerchantLabel.owner) == (user_name or "").lower()))
            .all())
    out: dict = {}
    for lab in sorted(rows, key=lambda r: r.owner != EVERYONE):   # shared first, own overwrites
        out[lab.merchant_key] = lab
    return out

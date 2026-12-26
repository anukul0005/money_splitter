from sqlalchemy import (
    Column, Integer, String, Float, Boolean, Text, ForeignKey, DateTime, Date, UniqueConstraint, LargeBinary,
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False, unique=True)
    password_hash = Column(String(128), nullable=False)
    salt = Column(String(64), nullable=False)
    is_admin = Column(Boolean, default=False)
    # Self-serve password reset: the answer is hashed with its own salt, exactly
    # like the password, so a database leak doesn't hand over the recovery route.
    recovery_question = Column(String(200), nullable=True)
    recovery_answer_hash = Column(String(128), nullable=True)
    recovery_salt = Column(String(64), nullable=True)
    # A 6-digit key is only a million combinations, so reset attempts are
    # counted and locked out rather than left open to a scripted guess.
    reset_fail_count = Column(Integer, default=0)
    reset_locked_until = Column(DateTime(timezone=True), nullable=True)
    # One-time code an admin mints for this user, letting them set a new
    # password and their own security question. Hashed like everything else,
    # and cleared the moment it is redeemed.
    otc_hash = Column(String(128), nullable=True)
    otc_salt = Column(String(64), nullable=True)
    otc_expires_at = Column(DateTime(timezone=True), nullable=True)
    # An alternative way in, alongside the password above - never a
    # replacement for it. Nullable because most accounts won't have one set
    # right away, and a login with no email on file just isn't offered as an
    # option for that account. Uniqueness is enforced case-insensitively by
    # a partial index (see create_tables) rather than a plain UNIQUE
    # constraint, so two NULLs don't collide.
    email = Column(String(200), nullable=True)
    # A one-time login code, same shape and same lockout counter
    # (reset_fail_count / reset_locked_until above) as the admin-issued
    # password-reset code - it is a different secret for a different purpose,
    # so it gets its own hash rather than overloading otc_hash.
    login_code_hash = Column(String(128), nullable=True)
    login_code_salt = Column(String(64), nullable=True)
    login_code_expires_at = Column(DateTime(timezone=True), nullable=True)
    # "MM-DD" only - no year. A birthday email only ever needs to know
    # whether today is the day, and asking for a year that then sits next
    # to nothing that uses it invites a birth year nobody meant to publish
    # to be entered anyway.
    birthday = Column(String(5), nullable=True)
    # Separate and optional, unlike `birthday` above: only present once
    # something actually wants it (the "you turn X today" line in the
    # birthday email), never required to set a birthday at all.
    birth_year = Column(Integer, nullable=True)
    # The last date (ISO, "YYYY-MM-DD") a birthday email actually went out
    # for this account - not the birthday itself, which repeats every year,
    # but the year it was last sent. Guards against the daily cron endpoint
    # being hit twice in one day (a retry, an overlapping ping) and mailing
    # the same "happy birthday" twice.
    last_birthday_wish_sent = Column(String(10), nullable=True)
    # Same idempotency pattern, for the monthly debt-reminder email (see
    # routers/cron.py) - the ISO date it last actually went out, not the
    # 1st-of-the-month trigger itself, which recurs every month.
    last_debt_reminder_sent = Column(String(10), nullable=True)
    # Opt-in nightly email/push of yesterday's spending (see daily_summary.py),
    # and the date it last went out - same idempotency as above.
    daily_summary = Column(Boolean, nullable=False, default=False, server_default="false")
    # Sports news pushes, by sport (tennis_news.py) - on unless turned off in Account
    news_tennis = Column(Boolean, nullable=False, default=True, server_default="true")
    news_football = Column(Boolean, nullable=False, default=True, server_default="true")
    news_badminton = Column(Boolean, nullable=False, default=True, server_default="true")     # for everyone
    news_hockey = Column(Boolean, nullable=False, default=True, server_default="true")        # for everyone
    news_telecom = Column(Boolean, nullable=False, default=True, server_default="true")       # telecom sector, for everyone
    news_politics = Column(Boolean, nullable=False, default=False, server_default="false")   # politics: a busy desk - alerts off until switched on
    # An admin's own switch for the Drinks section of Recommend (Account page)
    show_drinks = Column(Boolean, nullable=False, default=True, server_default="true")
    # Take-home pay and when it lands - for the spending analysis ("does
    # spending rise after payday?"). salary_day is "1".."31", "last" (the
    # month's last day) or "last_working" (its last weekday).
    monthly_salary = Column(Float, nullable=True)
    salary_day = Column(String(15), nullable=True)
    # The last spending forecast (ml_predict.predict_cached) and how many
    # personal expenses existed when it was made: shown as-is until that
    # count has moved by REFRESH_AFTER, so opening the page doesn't retrain.
    forecast_json = Column(Text, nullable=True)
    forecast_basis = Column(Integer, nullable=True)
    # The same for the ML analysis patterns (ml_analysis.run_cached), counted
    # over personal and shared expenses alike.
    analysis_json = Column(Text, nullable=True)
    analysis_basis = Column(Integer, nullable=True)
    # Savings recommendations (ml_recommend.cached), and the plan the user
    # started from them: {started, baseline: {area: monthly}, targets: {...}}.
    recs_json = Column(Text, nullable=True)
    recs_basis = Column(Integer, nullable=True)
    savings_plan_json = Column(Text, nullable=True)
    last_daily_summary_sent = Column(String(10), nullable=True)
    # JSON list of payee names whose statement debits are never monthly
    # spending for this user - friends paid back or lent to, where no
    # settle-up was recorded. Exact names, not first names: "Ajay Singh"
    # is a friend, "Ajay kiryana store" is groceries. An entry "txn:<id>"
    # excludes that one payment instead of the payee. See import_statement.
    excluded_payees = Column(Text, nullable=True)
    # "Full access": the drinks side of the app (the drinks recommender, the
    # party forecast, drink price editing). Off for everyone by default - a
    # new account never sees it, or any mention of it - and switched on by
    # redeeming a one-time code an admin issues (users.py). Admins always
    # have it; see has_full_access.
    full_access = Column(Boolean, nullable=False, default=False, server_default="false")
    # What the person is called, as they'd write it ("Ajay Kumar Singh") -
    # shown on their own home page. Optional; `name` stays the login and the
    # name every group, expense and balance is keyed on.
    full_name = Column(String(100), nullable=True)
    # My bets (real bookmaker bets, routers/bets.py) - off for everyone until
    # an admin switches it on (users.py /admin/bet-access); the rest of Sports,
    # mock picks and their P&L included, is everyone's. Admins always have it.
    bet_access = Column(Boolean, nullable=False, default=False, server_default="false")
    # Water & alcohol (routers/wellness.py) - off until an admin switches it on
    # (users.py /admin/health-access). Admins always have it.
    health_access = Column(Boolean, nullable=False, default=False, server_default="false")
    access_code_hash = Column(String(128), nullable=True)
    access_code_salt = Column(String(64), nullable=True)
    access_code_expires_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    @property
    def has_full_access(self) -> bool:
        return bool(self.full_access or self.is_admin)

    @property
    def has_health_access(self) -> bool:
        return bool(self.health_access or self.is_admin or (self.name or "").lower() in ("anukul", "anubhav"))

    @property
    def has_bet_access(self) -> bool:
        return bool(self.bet_access or self.is_admin or (self.name or "").lower() in ("anukul", "anubhav"))


class Group(Base):
    __tablename__ = "groups"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    emoji = Column(String(10), default="💰")
    is_historical = Column(Boolean, default=False)
    category = Column(String(50), nullable=True)   # trip / outing / festival / personal / other
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    # ISO date this group last got an "on this day last year" memory email -
    # not the memory's own date, which is always exactly a year before
    # today, but the day the reminder itself went out. Same idempotency
    # pattern as User.last_birthday_wish_sent: guards against the daily cron
    # endpoint firing twice in one day and mailing the group twice.
    last_memory_sent = Column(String(10), nullable=True)

    members = relationship("Member", back_populates="group", cascade="all, delete-orphan", lazy="selectin")
    expenses = relationship("Expense", back_populates="group", cascade="all, delete-orphan", lazy="selectin")
    payments = relationship("Payment", back_populates="group", cascade="all, delete-orphan", lazy="selectin")


class Member(Base):
    __tablename__ = "members"

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(100), nullable=False)

    group = relationship("Group", back_populates="members")


class Expense(Base):
    __tablename__ = "expenses"

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="CASCADE"), nullable=False)
    date = Column(String(20), nullable=True)
    category = Column(String(100), nullable=True)
    # Within `category`, from spend_categories.TAXONOMY ("Food & Dining" ->
    # "Restaurants"). Optional; older expenses have none.
    subcategory = Column(String(100), nullable=True)
    # The restaurant / cafe / bar named in the title or notes, as the AI
    # categoriser read it ("Lunch at seth sethani" -> "Seth Sethani") - what
    # makes it one of the user's places in the knowledge base.
    venue = Column(String(120), nullable=True)
    # Where category/subcategory came from: "llm" (expense_classifier, from
    # the description and notes), "pending" (queued for it), "rules" (the
    # keyword fallback), "import" (a statement import), "merchant" (an import
    # placed by MerchantLabel), "user", or NULL for rows from before this
    # was tracked.
    category_source = Column(String(20), nullable=True)
    title = Column(String(200), nullable=True)
    amount = Column(Float, nullable=False)
    paid_by = Column(String(100), nullable=False)
    # comma-separated names of who participates; if null → all group members
    participants = Column(Text, nullable=True)
    divider = Column(Integer, nullable=False, default=2)
    individual_amount = Column(Float, nullable=True)
    split_json = Column(Text, nullable=True)   # JSON: {memberName: amount} for custom splits
    # People there who aren't in the group - JSON [{"name", "charge", "amount", "loan_id"}].
    # Just a note unless charged: then their share comes off what the members
    # split and is a Loan from the payer to them (expense_guests).
    guests = Column(Text, nullable=True)
    payment_mode = Column(String(50), nullable=True)  # cash / upi / credit_card / debit_card
    # A card bill's line this expense was put in a group from (routers/
    # credit_cards.py to-group): "bill:<statement id>:<line>"
    card_ref = Column(String(40), nullable=True, index=True)
    notes = Column(Text, nullable=True)
    settled_by = Column(Text, nullable=True)   # JSON array of member names who settled their share
    # "HH:MM" the money actually moved, optional - and its coarse label,
    # derived from it (see routers/expenses.time_bucket) and stored beside
    # it so analysis can group on a clean categorical column instead of
    # re-deriving one from free-form times every time.
    txn_time = Column(String(5), nullable=True)
    time_bucket = Column(String(20), nullable=True)
    # Early (1-11am) / Day (11am-6pm) / Night (6pm-1am) when only that much is known (a
    # shared expense entered by hand, placed by the user afterwards). An
    # expense with a txn_time is placed from the time itself instead.
    time_period = Column(String(10), nullable=True)
    # A bank/UPI transaction id when this row came from (or was merged
    # with) an imported statement line - what stops re-uploading the same
    # statement from creating everything twice.
    txn_ref = Column(String(100), nullable=True, index=True)
    # The payee exactly as the statement named it ("SRI SAI FILLING STN"),
    # for a row that came from or was merged with a statement line. Kept
    # apart from title, which the person may rewrite ("Petrol") - and that
    # rewrite is what teaches MerchantLabel what this payee is.
    merchant = Column(String(200), nullable=True)
    # What a receipt scan read, when the expense was entered from one:
    # JSON {merchant, items: [{label, amount}], subtotal, tax, total,
    # provider, method}. Shown with the expense; kept as data for analysis.
    receipt_json = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    group = relationship("Group", back_populates="expenses")
    # Set only for an expense covering several kinds of spending at once (a
    # whole day out: "bf+lunch+movie+beer..."). The expense stays one entry
    # in the app; analysis counts these parts under their own categories
    # instead of the whole amount under expense.category.
    parts = relationship("ExpensePart", cascade="all, delete-orphan", lazy="selectin",
                         order_by="ExpensePart.amount.desc()")


class ExpensePart(Base):
    """One estimated slice of a multi-item expense - see Expense.parts.
    The slices of an expense add up to its amount."""
    __tablename__ = "expense_parts"

    id = Column(Integer, primary_key=True, index=True)
    expense_id = Column(Integer, ForeignKey("expenses.id", ondelete="CASCADE"), nullable=False, index=True)
    label = Column(String(200), nullable=True)        # the item(s) from the description
    category = Column(String(100), nullable=False)
    subcategory = Column(String(100), nullable=True)
    amount = Column(Float, nullable=False)
    # How the amount was set: "avg" (the user's average for that
    # subcategory), "remainder" (what was left after the averages).
    basis = Column(String(20), nullable=True)


class Payment(Base):
    """A real transfer of money between two members of a group.

    Recording one reduces what `from_member` owes `to_member` by `amount`;
    enough of them and the pair is settled. This replaces the old per-expense
    "mark as settled" flag as the user-facing way to clear a debt.
    """

    __tablename__ = "payments"

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="CASCADE"), nullable=False)
    from_member = Column(String(100), nullable=False)
    to_member = Column(String(100), nullable=False)
    amount = Column(Float, nullable=False)
    date = Column(String(20), nullable=True)
    note = Column(Text, nullable=True)
    # One transfer recorded from the dashboard is spread over every group,
    # loan and bill the two people have between them (settle_up.py); all
    # its pieces share this ref, so editing or deleting it moves them all.
    settlement_ref = Column(String(32), nullable=True, index=True)
    # On the pieces paid by the settlement's payer: the whole transfer as
    # recorded. NULL on a piece netting a debt the other way.
    settlement_amount = Column(Float, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    group = relationship("Group", back_populates="payments")


class Activity(Base):
    """One entry in the in-app notification feed.

    Always scoped to a group: only that group's members ever see it, which is
    what keeps a change invisible to users who aren't affected by it.
    """

    __tablename__ = "activities"

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="CASCADE"), nullable=False, index=True)
    group_name = Column(String(200), nullable=True)   # denormalised so deleted groups still read well
    actor = Column(String(100), nullable=True)
    verb = Column(String(100), nullable=False)        # "added an expense", "recorded a payment", …
    summary = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)


class Notice(Base):
    """One personal notification for one person - a loan repayment, a "they
    say they paid you", a bill reminder: what send_notice emails and pushes,
    kept so the in-app Notifications page shows it too (the group feed,
    Activity, only ever holds things that happened inside a group)."""

    __tablename__ = "notices"

    id = Column(Integer, primary_key=True, index=True)
    user_name = Column(String(100), nullable=False, index=True)
    title = Column(String(300), nullable=False)
    body = Column(Text, nullable=True)
    url = Column(String(300), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)


class ActivitySeen(Base):
    """Per-user high-water mark for the notification bell's unread count."""

    __tablename__ = "activity_seen"

    user_name = Column(String(100), primary_key=True)
    last_seen_at = Column(DateTime(timezone=True), server_default=func.now())


class PushSubscription(Base):
    """One browser/device's Web Push registration for one user - see push.py
    for what actually gets sent to it.

    `endpoint` is globally unique by the Push API's own design (it IS the
    address a push service delivers to, one per browser installation), so
    re-subscribing the same browser updates its existing row rather than
    piling up a duplicate. A user can hold several rows at once - one per
    device/browser they've enabled notifications on.
    """

    __tablename__ = "push_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    endpoint = Column(Text, nullable=False, unique=True)
    p256dh = Column(String(255), nullable=False)
    auth = Column(String(255), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class PriceOverride(Base):
    """A price somebody corrected by hand, layered over the published tables.

    The state lists are exact but they are also a snapshot: an excise year
    turns over, a shop charges above the minimum, a brand is renamed. Somebody
    standing in the shop knows better than a PDF from April, so they can say
    so, and the correction wins from then on.

    Corrections are shared rather than private. In a group that drinks
    together the useful thing is that everyone sees the real price, and
    `set_by` keeps it attributable so a wrong one can be traced and undone.

    One row per brand, state and size - `_key` in the router normalises the
    brand so "Vat 69" and "VAT 69 " do not become two different corrections.
    """

    __tablename__ = "price_overrides"

    id = Column(Integer, primary_key=True, index=True)
    brand = Column(String(200), nullable=False)
    brand_key = Column(String(200), nullable=False, index=True)  # normalised
    kind = Column(String(20), nullable=False)      # whisky, rum, beer, …
    state = Column(String(100), nullable=False, index=True)
    size_ml = Column(Integer, nullable=False)
    price = Column(Float, nullable=False)
    # Percent alcohol by volume, as printed on the bottle. Optional: plenty of
    # people know the price without knowing the strength, and a made-up number
    # here would be shown as fact next to published ones.
    abv = Column(Float, nullable=True)
    note = Column(Text, nullable=True)
    set_by = Column(String(100), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(),
                        onupdate=func.now())


class PlaceOverride(Base):
    """A restaurant somebody added or corrected by hand.

    The food table is a snapshot of published listings, and restaurants move
    faster than anything else in this app: a place raises its prices, opens a
    second branch, or simply is not in any listing we could source. Somebody
    who ate there last week knows better than a blog post, so they can add it
    and it is recommended from then on.

    The point of this is that the app gets better the more it is used. A
    correction here is worth more than the published row it replaces, because
    it came from someone who actually paid the bill.

    Shared, like the drink corrections, and attributed by `set_by` so a wrong
    one can be traced. `cuisines` is a comma-separated list against the
    controlled vocabulary in food_prices, so a hand-added place is filterable
    exactly like a published one.
    """

    __tablename__ = "place_overrides"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(200), nullable=False)
    name_key = Column(String(200), nullable=False, index=True)   # normalised
    area = Column(String(200), nullable=True)
    city = Column(String(100), nullable=False, index=True)
    cuisines = Column(String(300), nullable=True)   # comma-separated
    for_two = Column(Float, nullable=False)
    kind = Column(String(30), nullable=False, default="dine-in")
    veg_only = Column(Boolean, default=False)
    note = Column(Text, nullable=True)
    set_by = Column(String(100), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(),
                        onupdate=func.now())


class KnowledgeItem(Base):
    """One food or drink expense, embedded and searchable.

    The recommender's price tables are static and public; this is the half
    that is yours. Every expense mentioning food or drink lands here as a
    vector, so "what do we actually drink" is answered by retrieval rather
    than by a regex somebody has to keep patching.

    `embedding` is a pgvector column and is deliberately absent from this
    class: SQLAlchemy has no native type for it and the pgvector package is
    one dependency more than this needs. It is added by create_tables() and
    written with a cast in knowledge.py, which is the whole of the raw SQL in
    this codebase.

    `matched_brand` is the catalogue entry the text was linked to, if any, and
    `match_score` is how confident that link is - kept so a bad link can be
    found and the threshold argued about with evidence.
    """

    __tablename__ = "knowledge_items"

    id = Column(Integer, primary_key=True, index=True)
    # One row per expense: re-indexing updates rather than piling up.
    expense_id = Column(Integer, ForeignKey("expenses.id", ondelete="CASCADE"),
                        nullable=False, unique=True, index=True)
    # Denormalised so search can be scoped to the caller's groups without a
    # join, which is what keeps one person's spending out of another's results.
    group_id = Column(Integer, nullable=False, index=True)
    kind = Column(String(10), nullable=False, index=True)   # drink | food
    title = Column(Text, nullable=True)          # the text that was embedded
    label = Column(String(200), nullable=True)   # canonical name, or the phrase
    matched_brand = Column(String(200), nullable=True)
    match_score = Column(Float, nullable=True)
    venue = Column(String(200), nullable=True)   # the expense's venue - a place even when not in any list
    amount = Column(Float, nullable=True)
    per_head = Column(Float, nullable=True)
    occurred_on = Column(String(20), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class Product(Base):
    """One alcohol product's taste and rating profile - a fact about the
    bottle itself, never about where it's sold.

    This is Stage 1 of the alcohol knowledge base: what used to live only in
    a spreadsheet (Alcohol_Prices_Final_Rated.xlsx) as the "Product Master"
    sheet, now queryable. Price is deliberately not here - see
    ProductPrice - because a bottle's taste profile doesn't change crossing
    a state line, while its price, tax-inclusive, absolutely does.

    `rating` is always on a 0-5 scale regardless of `rating_type`: a real
    external score is rescaled onto it, an estimate is computed directly on
    it (see backfill_products.py for the exact formula). `rating_type` is
    what actually matters when this feeds a recommendation - "Verified
    (external)" and "Estimated (heuristic)" are not the same kind of fact,
    and a scoring engine that treats them identically would be more
    confident than the data supports. `rating_basis` is the one-line why:
    which source, or which formula and which inputs.
    """

    __tablename__ = "products"

    id = Column(Integer, primary_key=True, index=True)
    # The exact brand string this row was built from - see backfill_products
    # for why this is the join key rather than a further-normalised name:
    # the enrichment data (taste profile, rating) was researched and written
    # at this same granularity, one row per distinct published brand string,
    # not per semantically-merged product family.
    canonical_name = Column(String(300), nullable=False, unique=True, index=True)
    brand = Column(String(300), nullable=False)
    category = Column(String(30), nullable=True)     # whisky, rum, vodka, beer, wine, ...
    style = Column(String(80), nullable=True)         # "Blended Scotch Whisky", ...
    body = Column(String(20), nullable=True)          # light | medium | full
    abv = Column(Float, nullable=True)
    tasting_notes = Column(Text, nullable=True)

    rating = Column(Float, nullable=True)             # always 0-5
    rating_type = Column(String(40), nullable=True)   # Verified (external) | Estimated (heuristic) | ...
    rating_basis = Column(Text, nullable=True)         # why: source, or formula + inputs
    rating_source = Column(String(80), nullable=True)
    rating_url = Column(Text, nullable=True)

    # A real person's own opinion, separate from the columns above on
    # purpose - see ProductReview. Never blended into `rating`/`rating_type`,
    # which stay exactly what the enrichment pipeline produced: a citation
    # or a formula's estimate, neither of which is the same kind of fact as
    # "three people in this app have actually tried it and scored it 4.2".
    # Recomputed after every review write (see recommend.py's review
    # endpoints) rather than joined live, since it is read far more often
    # than it changes.
    community_rating = Column(Float, nullable=True)
    community_review_count = Column(Integer, nullable=False, default=0)

    # Taste-profile dimensions, each 1-5 (0 where genuinely absent, e.g. a
    # gin's smokiness). Descriptive, not evaluative - see rating above for
    # the one number that says "how good", not "what does it taste like".
    sweetness = Column(Float, nullable=True)
    smokiness = Column(Float, nullable=True)
    smoothness = Column(Float, nullable=True)
    spice = Column(Float, nullable=True)
    fruit_citrus = Column(Float, nullable=True)
    oak = Column(Float, nullable=True)
    intensity = Column(Float, nullable=True)
    beginner_friendly = Column(Float, nullable=True)
    sipping_score = Column(Float, nullable=True)
    mixer_score = Column(Float, nullable=True)

    recommendation_tags = Column(String(300), nullable=True)   # comma-separated
    # The text actually embedded for retrieval - one flattened summary of
    # everything above, written once at backfill time rather than assembled
    # from twelve columns on every search.
    rag_text = Column(Text, nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(),
                        onupdate=func.now())

    prices = relationship("ProductPrice", back_populates="product",
                          cascade="all, delete-orphan", lazy="selectin")


class ProductPrice(Base):
    """What one product costs, in one state, at one size - the half of the
    catalogue that genuinely is state-specific, kept apart from Product on
    purpose (see its docstring).

    One row per (product, state, size) - the same shape liquor_prices.py's
    Bottle already has, just persisted rather than rebuilt from a Python
    module and an Excel file on every request.
    """

    __tablename__ = "product_prices"
    # A re-run of the backfill (a refreshed price sheet, say) should update
    # this state-and-size's price, not pile up a second row beside it.
    __table_args__ = (UniqueConstraint("product_id", "state", "size_ml",
                                       name="ux_product_prices_product_state_size"),)

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"),
                        nullable=False, index=True)
    state = Column(String(100), nullable=False, index=True)
    size_ml = Column(Integer, nullable=False)
    price = Column(Float, nullable=False)
    price_max = Column(Float, nullable=True)   # set only where the source gave a range
    source = Column(String(80), nullable=True)
    source_url = Column(Text, nullable=True)
    checked_on = Column(String(20), nullable=True)   # ISO date, as published sources use elsewhere

    created_at = Column(DateTime(timezone=True), server_default=func.now())

    product = relationship("Product", back_populates="prices")


class ProductReview(Base):
    """One real person's own opinion of a bottle - a score, a written note,
    and optionally their own take on its taste profile.

    One row per (product, reviewer): submitting again updates that same
    person's review rather than adding a second one, so the average this
    feeds (see Product.community_rating) reflects distinct people's
    opinions, not however many times one person has resubmitted theirs.

    The taste-profile fields here are deliberately separate from Product's
    own sweetness/smokiness/etc. columns, which mostly came from a
    category-level guess during enrichment (see Product's docstring) - a
    real person's actual perception of a bottle they have had is better
    data than that guess, so once reviews exist their average is written
    onto Product's columns, replacing the guess rather than sitting beside
    it unused. Style, body and tasting_notes are text, not numbers, so
    there is nothing to average there - the most recently updated
    reviewer's version is what gets shown, the same "latest correction
    wins" rule PriceOverride already uses for a single shared fact.
    """

    __tablename__ = "product_reviews"
    __table_args__ = (UniqueConstraint("product_id", "reviewer",
                                       name="ux_product_reviews_product_reviewer"),)

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"),
                        nullable=False, index=True)
    reviewer = Column(String(100), nullable=False)
    score = Column(Float, nullable=False)   # 0-5, required - a review with no score isn't one
    review_text = Column(Text, nullable=True)

    style = Column(String(80), nullable=True)
    body = Column(String(20), nullable=True)
    tasting_notes = Column(Text, nullable=True)
    sweetness = Column(Float, nullable=True)
    smokiness = Column(Float, nullable=True)
    smoothness = Column(Float, nullable=True)
    spice = Column(Float, nullable=True)
    fruit_citrus = Column(Float, nullable=True)
    oak = Column(Float, nullable=True)
    intensity = Column(Float, nullable=True)
    beginner_friendly = Column(Float, nullable=True)
    sipping_score = Column(Float, nullable=True)
    mixer_score = Column(Float, nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(),
                        onupdate=func.now())


class RecommendationEvent(Base):
    """One bottle shown to one person by /recommend or /recommend/ask, and
    whether it later turned into a real drink.

    "Later" is judged the same way the purchase profile already reads
    history (see recommend.py's _history/_catalog_short_names): a brand
    name found in a new expense's own text within CONVERSION_WINDOW_DAYS
    of when this row was shown, for that same person, converts the oldest
    still-unconverted row for that (user, brand) pair - not a click, an
    opt-in survey, or anything the person has to remember to do, because
    that would just be a second hand-authored signal layered on top of the
    one thing this whole engine already promised not to need: someone
    deciding what they like instead of buying it. This is Stage 5's only
    reason to exist - stages 1-4 rank bottles well today; this is what
    would eventually let the ranking notice which of its own suggestions
    people actually acted on, versus scrolled past.

    Scoped to one group only when the recommendation itself was
    group-scoped (a `names=` query) - group_id is nullable and null for a
    solo query, matching how _user_profile's own `groups` argument works.
    """

    __tablename__ = "recommendation_events"

    id = Column(Integer, primary_key=True, index=True)
    user_name = Column(String(100), nullable=False, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="SET NULL"), nullable=True)
    brand = Column(String(200), nullable=False)
    kind = Column(String(50), nullable=True)
    position = Column(Integer, nullable=True)     # 0-based rank in the returned list
    match_score = Column(Integer, nullable=True)  # Stage 3's score, at the moment this was shown
    source = Column(String(20), nullable=False, default="recommend")  # "recommend" or "ask"
    query = Column(Text, nullable=True)           # the free-text /ask query, if that's where this came from
    shown_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)

    converted = Column(Boolean, nullable=False, default=False, index=True)
    converted_at = Column(DateTime(timezone=True), nullable=True)
    expense_id = Column(Integer, ForeignKey("expenses.id", ondelete="SET NULL"), nullable=True)


class Loan(Base):
    """Money one person lent another outside any group's expenses.

    Names, not user ids, for lender/borrower - the same convention every
    group member and payment here uses. Interest is optional and only ever
    charged once the loan is overdue: see loan_calc.outstanding, which
    derives what's owed from these rows plus LoanPayment rows on demand
    rather than storing a balance that could drift from them.
    """

    __tablename__ = "loans"

    id = Column(Integer, primary_key=True, index=True)
    lender = Column(String(100), nullable=False, index=True)
    borrower = Column(String(100), nullable=False, index=True)
    principal = Column(Float, nullable=False)
    has_interest = Column(Boolean, nullable=False, default=False)
    rate_pct = Column(Float, nullable=False, default=3.6)   # per month, compounding, once overdue
    start_date = Column(String(10), nullable=False)          # ISO
    due_date = Column(String(10), nullable=False)            # ISO
    note = Column(Text, nullable=True)
    created_by = Column(String(100), nullable=True)
    # ISO date the last reminder email/push went out - guards a retried or
    # doubled cron ping from reminding the borrower twice in one day.
    last_reminded = Column(String(10), nullable=True)
    # Optional EMI plan: JSON [{"pct": <% of principal>, "date": "YYYY-MM-DD"}, ...]
    # and, for an interest-bearing one, the day of each month overdue
    # instalments are charged interest - see loan_calc._outstanding_emi.
    emi_plan = Column(Text, nullable=True)
    interest_day = Column(Integer, nullable=True)
    # A card transaction this loan passes on to someone ("bill:<statement id>:<line>"):
    # the card bill shows who it went to, and it's never passed on twice by mistake
    card_ref = Column(String(60), nullable=True, index=True)
    # The card the lender paid it with, picked by hand ("SBI Card", "1581") -
    # shown as the bank's logo; a bill line's loan names its card in the note
    card_bank = Column(String(60), nullable=True)
    card_last4 = Column(String(4), nullable=True)
    # More of what it passes on, comma-separated: the same spend passed on again
    # from somewhere else (its bill line, say, when it came from a group) - kept
    # as this one loan (loan_dupes), and shown as passed on there too
    also_refs = Column(Text, nullable=True)
    # Kept apart from groups: a settle-up never cancels it against what the
    # other side owes in groups (settle_up.settle). Either side can set it.
    no_setoff = Column(Boolean, nullable=True, default=False)
    # Made by a settle-up that was more than everything owed - the extra,
    # owed back as a loan. undo() of that settlement deletes it.
    settlement_ref = Column(String(64), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    payments = relationship("LoanPayment", back_populates="loan",
                            cascade="all, delete-orphan", lazy="selectin")


class LoanPayment(Base):
    """One repayment against a Loan."""

    __tablename__ = "loan_payments"

    id = Column(Integer, primary_key=True, index=True)
    loan_id = Column(Integer, ForeignKey("loans.id", ondelete="CASCADE"), nullable=False, index=True)
    amount = Column(Float, nullable=False)
    date = Column(String(10), nullable=False)   # ISO
    settlement_ref = Column(String(32), nullable=True, index=True)   # see Payment.settlement_ref
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    loan = relationship("Loan", back_populates="payments")


class RecurringBill(Base):
    """A shared subscription (Netflix, rent...) one person pays and bills
    the others for, on the same day every month, on its own.

    Lives only in the loans/bills section - the monthly charges are
    RecurringCharge rows, not group expenses. `members` is a comma list
    that includes the payer, so the split is amount / len(members).
    """

    __tablename__ = "recurring_bills"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(200), nullable=False)
    amount = Column(Float, nullable=False)
    payer = Column(String(100), nullable=False, index=True)
    members = Column(Text, nullable=False)          # comma-separated names, payer included
    day_of_month = Column(Integer, nullable=False, default=1)
    # Day of the month each share is due by (Netflix: billed on the 6th, due
    # by the 23rd) - the next month's when it's before the billing day
    due_day = Column(Integer, nullable=True)
    active = Column(Boolean, nullable=False, default=True)
    # "YYYY-MM" of the last month billed - the guard that makes a repeated
    # cron ping harmless, and what lets a missed day be caught up later.
    last_billed = Column(String(7), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    charges = relationship("RecurringCharge", back_populates="bill",
                           cascade="all, delete-orphan", lazy="selectin")


class RecurringCharge(Base):
    """One member's share of one month of a RecurringBill."""

    __tablename__ = "recurring_charges"

    id = Column(Integer, primary_key=True, index=True)
    bill_id = Column(Integer, ForeignKey("recurring_bills.id", ondelete="CASCADE"), nullable=False, index=True)
    period = Column(String(7), nullable=False)      # "YYYY-MM"
    member = Column(String(100), nullable=False, index=True)
    share = Column(Float, nullable=False)
    paid = Column(Boolean, nullable=False, default=False)
    paid_on = Column(String(10), nullable=True)
    settlement_ref = Column(String(32), nullable=True, index=True)   # paid by a dashboard settlement
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    bill = relationship("RecurringBill", back_populates="charges")
    # Part-payments of this share (₹165 of a ₹167 month): `paid` turns true
    # once they reach the share. A share ticked paid by hand has none.
    payments = relationship("ChargePayment", back_populates="charge", cascade="all, delete-orphan",
                            lazy="selectin", order_by="ChargePayment.id")

    @property
    def due(self) -> float:
        """What's still owed on this share."""
        if self.paid:
            return 0.0
        return round(max(self.share - sum(p.amount for p in self.payments), 0.0), 2)


class ChargePayment(Base):
    """Money paid towards one RecurringCharge - part of a month's share, or
    all of it. `settlement_ref` when a dashboard settlement paid it, so
    taking that settlement back takes this back too (settle_up.undo)."""

    __tablename__ = "charge_payments"

    id = Column(Integer, primary_key=True, index=True)
    charge_id = Column(Integer, ForeignKey("recurring_charges.id", ondelete="CASCADE"), nullable=False, index=True)
    amount = Column(Float, nullable=False)
    date = Column(String(10), nullable=True)
    settlement_ref = Column(String(32), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    charge = relationship("RecurringCharge", back_populates="payments")


def pay_charge(charge: "RecurringCharge", amount: float, when: str | None, ref: str | None = None) -> float:
    """Put up to `amount` towards this share; returns how much it took.
    Marks it paid once fully covered."""
    part = round(min(amount, charge.due), 2)
    if part <= 0.005:
        return 0.0
    charge.payments.append(ChargePayment(amount=part, date=when, settlement_ref=ref))
    if charge.due <= 0.01:
        charge.paid, charge.paid_on = True, when
    return part


def recheck_charge(charge: "RecurringCharge") -> None:
    """After part-payments were taken away: paid only if what's left covers it."""
    covered = sum(p.amount for p in charge.payments) >= charge.share - 0.01
    charge.paid = covered
    if not covered:
        charge.paid_on = None


class GmailConnection(Base):
    """One user's consent to let this app read their inbox, read-only.

    The refresh token is the only long-lived secret here - it is what lets
    the server mint a fresh access token whenever it next needs to search
    the inbox, without the person re-approving every time. Encrypted at
    rest (see secret_box.py); revoking access on Google's own account
    settings page invalidates it server-side too, so deleting this row is a
    courtesy, not the only way to cut access off.
    """

    __tablename__ = "gmail_connections"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"),
                     nullable=False, unique=True, index=True)
    gmail_address = Column(String(200), nullable=False)
    refresh_token_encrypted = Column(Text, nullable=False)
    connected_at = Column(DateTime(timezone=True), server_default=func.now())
    last_synced_at = Column(DateTime(timezone=True), nullable=True)
    # The monthly expenses' statement sync (routers/expenses.py), kept apart
    # from the card statements' last_synced_at above.
    mail_synced_at = Column(DateTime(timezone=True), nullable=True)


class BettingGmailConnection(Base):
    """A second Gmail inbox, read-only, for My bets (bet_history.py): the
    one a bookmaker (1xbet) sends betting-history exports to, which needn't
    be the inbox connected for Credit Cards (GmailConnection). Same OAuth
    flow (routers/gmail_auth.py, state marked "bet"), its own token."""

    __tablename__ = "betting_gmail_connections"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"),
                     nullable=False, unique=True, index=True)
    gmail_address = Column(String(200), nullable=False)
    refresh_token_encrypted = Column(Text, nullable=False)
    connected_at = Column(DateTime(timezone=True), server_default=func.now())
    last_synced_at = Column(DateTime(timezone=True), nullable=True)


class BetImport(Base):
    """One betting-history email read: which file, how many bets came out of
    it. `sample` keeps the start of the HTML when nothing could be read from
    it, so the parser can be taught that layout."""

    __tablename__ = "bet_imports"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    gmail_message_id = Column(String(64), nullable=False)
    subject = Column(String(300), nullable=True)
    received_at = Column(DateTime(timezone=True), nullable=True)
    files = Column(Text, nullable=True)            # names inside the zip
    bets_found = Column(Integer, default=0)
    bets_new = Column(Integer, default=0)
    columns = Column(Text, nullable=True)          # the table headers seen (JSON)
    error = Column(String(300), nullable=True)
    sample = Column(Text, nullable=True)
    imported_at = Column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("user_id", "gmail_message_id", name="uq_bet_import_msg"),)


class Bet(Base):
    """One bet from a bookmaker's history export (bet_history.py). bet_key
    is the bookmaker's bet / coupon number, or a hash of the row when there
    is none, so re-reading an overlapping export adds nothing twice."""

    __tablename__ = "bets"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    bookmaker = Column(String(40), nullable=False, default="1xbet")
    bet_key = Column(String(120), nullable=False)
    placed_at = Column(String(32), nullable=True)   # ISO date-time as far as the export gives it
    settled_at = Column(String(32), nullable=True)
    sport = Column(String(80), nullable=True)
    event = Column(Text, nullable=True)
    market = Column(Text, nullable=True)            # outcome / selection
    bet_type = Column(String(60), nullable=True)    # single, accumulator, system...
    legs = Column(Integer, default=1)
    odds = Column(Float, nullable=True)
    stake = Column(Float, nullable=True)
    payout = Column(Float, nullable=True)
    status = Column(String(16), nullable=True)      # won / lost / returned / open / cashout
    currency = Column(String(8), nullable=True)
    raw = Column(Text, nullable=True)               # the row as read (JSON)
    gmail_message_id = Column(String(64), nullable=True)

    __table_args__ = (UniqueConstraint("user_id", "bookmaker", "bet_key", name="uq_bet_key"),)


class FridayPromo(Base):
    """1xbet's Friday no-risk bet, as the person reports it (the app asks
    each Friday): the stake (up to ₹27,000) and whether it won. A win pays
    100% of the stake as profit; a loss costs nothing. Added to My bets'
    profit for that day (routers/bets.py) - not to the money staked, since
    none of it was at risk."""

    __tablename__ = "friday_promos"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    day = Column(String(10), nullable=False)        # the Friday, YYYY-MM-DD
    stake = Column(Float, nullable=False, default=0)
    result = Column(String(10), nullable=False)     # won / lost / skipped
    profit = Column(Float, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("user_id", "day", name="uq_friday_promo_day"),)


class BankPassword(Base):
    """The PDF-opening password for one bank's statements, for one user.

    Entered once - most Indian banks use a fixed formula (DOB, PAN, card
    last-4...) that never changes month to month - and reused for every
    statement PDF that bank sends after this. Encrypted at rest for the
    same reason a bank password is never worth storing in the clear.
    """

    __tablename__ = "bank_passwords"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"),
                     nullable=False, index=True)
    bank = Column(String(100), nullable=False)
    password_encrypted = Column(Text, nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (UniqueConstraint("user_id", "bank", name="uq_bank_password_user_bank"),)


class MailStatement(Base):
    """A payment-app statement email the mail sync has dealt with, so the
    next sync doesn't download and read it again. Not kept for one still
    locked (it's tried again once a password is given)."""

    __tablename__ = "mail_statements"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    gmail_message_id = Column(String(64), nullable=False)
    status = Column(String(20), nullable=False)       # imported | unreadable
    source = Column(String(40), nullable=True)        # PhonePe / Paytm / Google Pay
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("user_id", "gmail_message_id", name="uq_mail_statement_user_msg"),)


class UpiId(Base):
    """A UPI ID (VPA) this user can be paid at. Not a secret - a UPI ID is
    exactly the thing you hand out so someone can pay you, so unlike
    BankPassword/GmailConnection above this is stored in plain text and is
    readable by anyone who knows the person's username (see GET
    /users/{name}/upi), not just the owner. Someone can have more than one
    (different banks, different apps), so this is its own table rather than
    a single column on User."""

    __tablename__ = "upi_ids"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"),
                     nullable=False, index=True)
    upi_id = Column(String(100), nullable=False)
    label = Column(String(50), nullable=True)   # e.g. "PhonePe", "SBI"
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("user_id", "upi_id", name="uq_upi_user_upi"),)


class JobRun(Base):
    """When a scheduled job last completed, by name ("daily") - so the
    catch-up in routers/cron.py runs today's daily jobs once, whether the
    external pinger got through or not."""

    __tablename__ = "job_runs"

    name = Column(String(50), primary_key=True)
    last_date = Column(String(10), nullable=True)      # IST date, YYYY-MM-DD
    source = Column(String(20), nullable=True)         # "cron" | "catch-up"
    result = Column(Text, nullable=True)               # the run's summary, JSON
    ran_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class Nudge(Base):
    """One "settle up" reminder sent from the Balances page bell: who sent
    it, to whom, which way the money is owed and how much, at that moment.
    Kept so each card can say when its person was last reminded, and so
    the same person can't be pinged over and over (see routers/nudges.py)."""

    __tablename__ = "nudges"

    id = Column(Integer, primary_key=True, index=True)
    sender = Column(String(100), nullable=False, index=True)
    recipient = Column(String(100), nullable=False)
    they_owe = Column(Boolean, nullable=False)     # True: recipient owes sender
    amount = Column(Float, nullable=False)
    channels = Column(String(50), nullable=True)    # "email,push"
    sent_at = Column(DateTime(timezone=True), server_default=func.now())


class PayeeLabel(Base):
    """What one person's payments to one payee are - decided once, then
    reused by every statement import.

    `decision` is "spending" (imported, under category/subcategory) or a
    reason it isn't spending - "p2p", "gambling", "investment",
    "repayment", "self_transfer" - in which case imports skip it. Labels
    come from the person's own answers (source "user") or the LLM
    classifier (source "llm", see payee_classifier.py); a user label is
    never overwritten by the LLM. `payee_key` is the payee name normalised
    the way the import compares names (routers/expenses._norm).
    """

    __tablename__ = "payee_labels"
    __table_args__ = (UniqueConstraint("user_name", "payee_key", name="uq_payee_labels_user_payee"),)

    id = Column(Integer, primary_key=True, index=True)
    user_name = Column(String(100), nullable=False, index=True)
    payee_key = Column(String(200), nullable=False)
    payee = Column(String(200), nullable=False)
    decision = Column(String(20), nullable=False)
    category = Column(String(100), nullable=True)
    subcategory = Column(String(100), nullable=True)
    source = Column(String(10), nullable=False)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class MerchantLabel(Base):
    """What a statement payee is, learnt from a person describing a payment
    to it by hand - shared by everyone on the app.

    PhonePe names like "SRI SAI FILLING STN PVT" or "BHARAT ENT 22" defeat
    the keyword rules and the LLM alike; a person who writes "Petrol" on one
    of those payments knows. The category that description was given is
    stored here under the payee, and every import of that payee - anyone's -
    takes it (merchant_memory.py). The latest person's answer wins.

    `owner` is "" for a label everyone's imports use. A payee that is just a
    person's name ("RAHUL SHARMA") is labelled for its teacher alone: many
    people share a name, and someone else's Rahul is likely a friend they
    send money to, not the shop this one was.
    """

    __tablename__ = "merchant_labels"
    __table_args__ = (UniqueConstraint("merchant_key", "owner", name="uq_merchant_labels_key_owner"),)

    id = Column(Integer, primary_key=True, index=True)
    merchant_key = Column(String(200), nullable=False, index=True)
    owner = Column(String(100), nullable=False, default="")
    merchant = Column(String(200), nullable=False)
    category = Column(String(100), nullable=False)
    subcategory = Column(String(100), nullable=True)
    # The place to eat the person named in that description ("Lunch at
    # McDonald's" on a "CONNAUGHT PLAZA REST" payment -> "McDonald's"):
    # every payment to the payee is then that place, under that name.
    venue = Column(String(120), nullable=True)
    taught_by = Column(String(100), nullable=False)
    # Payments above this aren't this label's. None (always, for now): any amount.
    max_amount = Column(Float, nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TennisNews(Base):
    """A tennis headline from a publisher's RSS feed - see tennis_news.py.
    `story` points at the item it's the same story as (another desk's
    telling), which is then shown under that one rather than on its own."""

    __tablename__ = "tennis_news"

    id = Column(Integer, primary_key=True, index=True)
    link = Column(String(500), nullable=False, unique=True)
    title = Column(String(300), nullable=False)
    sport = Column(String(20), nullable=False, default="tennis", server_default="tennis", index=True)
    source = Column(String(40), nullable=False, index=True)
    published = Column(DateTime(timezone=True), nullable=False, index=True)
    summary = Column(Text, nullable=True)
    image = Column(String(500), nullable=True)
    story = Column(Integer, nullable=True, index=True)
    notified = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class BadmintonTournament(Base):
    """A BWF tournament - Olympics / World Championships, World Tour Finals,
    Super 1000 to Super 100 - from 2018, as bwfbadminton.com lists it (see
    badminton.py). `synced` once every day of it has been read after it ended."""

    __tablename__ = "badminton_tournaments"

    id = Column(Integer, primary_key=True, autoincrement=False)      # BWF's id
    code = Column(String(40), nullable=False, unique=True)
    name = Column(String(200), nullable=False)
    category = Column(String(80), nullable=True)
    level = Column(Integer, nullable=False, default=9, index=True)    # 0 Olympics/Worlds, 1 Tour Finals, 2-6 Super 1000..100
    start_date = Column(Date, nullable=False, index=True)
    end_date = Column(Date, nullable=False)
    location = Column(String(120), nullable=True)
    country = Column(String(60), nullable=True)
    logo = Column(String(300), nullable=True)
    synced = Column(Boolean, nullable=False, default=False, server_default="false")
    synced_at = Column(DateTime(timezone=True), nullable=True)


class BadmintonPlayer(Base):
    """A player seen in a BWF match (badminton.py)."""

    __tablename__ = "badminton_players"

    id = Column(Integer, primary_key=True, autoincrement=False)      # BWF's id
    name = Column(String(120), nullable=False, index=True)
    country = Column(String(3), nullable=True)
    slug = Column(String(120), nullable=True)
    avatar = Column(String(300), nullable=True)


class BadmintonResult(Base):
    """One BWF match, singles or doubles (badminton.py). The score is from
    side 1's view - "21-8 19-21 26-28"; winner 1 or 2, 0 while not decided."""

    __tablename__ = "badminton_results"

    id = Column(Integer, primary_key=True, autoincrement=False)      # BWF's match id
    tournament_id = Column(Integer, nullable=False, index=True)
    code = Column(String(20), nullable=False)                        # the match's code within the tournament
    event = Column(String(4), nullable=False, index=True)            # MS WS MD WD XD
    round = Column(String(20), nullable=True)
    day = Column(Date, nullable=True, index=True)                    # local date it was (to be) played
    time_utc = Column(DateTime, nullable=True)
    status = Column(String(2), nullable=True)                        # N not started, F finished, else live
    winner = Column(Integer, nullable=False, default=0)
    score_status = Column(Integer, nullable=False, default=0)        # 0 normal, 1 walkover, 2 retired, 3 disqualified
    p1a = Column(Integer, nullable=True, index=True)
    p1b = Column(Integer, nullable=True, index=True)
    p2a = Column(Integer, nullable=True, index=True)
    p2b = Column(Integer, nullable=True, index=True)
    c1 = Column(String(3), nullable=True)
    c2 = Column(String(3), nullable=True)
    seed1 = Column(String(6), nullable=True)
    seed2 = Column(String(6), nullable=True)
    score = Column(String(40), nullable=True)
    minutes = Column(Integer, nullable=True)
    court = Column(String(40), nullable=True)


class BookOdds(Base):
    """A bookmaker's prices for a badminton / hockey match, typed in by hand
    (routers/picks.py) - no feed covers these sports. Kept to settle picks at
    and to compare with our own odds once the match is played."""

    __tablename__ = "book_odds"
    __table_args__ = (UniqueConstraint("sport", "match_key", "voter_id", name="uq_book_odds"),)

    id = Column(Integer, primary_key=True)
    sport = Column(String(12), nullable=False)
    match_key = Column(String(40), nullable=False)
    voter_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    book = Column(String(30), nullable=True)
    odds1 = Column(Float, nullable=False)
    odds2 = Column(Float, nullable=False)
    odds_draw = Column(Float, nullable=True)     # hockey: the draw, normal time (then odds1/odds2 are normal-time wins)
    names = Column(Text, nullable=True)          # JSON [side 1, side 2]
    label = Column(String(200), nullable=True)
    start = Column(DateTime(timezone=True), nullable=True, index=True)
    ref = Column(Text, nullable=True)            # JSON, as SportPick.ref
    entered_at = Column(DateTime(timezone=True), nullable=False)


class HockeyMatch(Base):
    """A senior outdoor international field-hockey match from FIH (hockey.sync_history),
    kept for the odds model. Goals in regulation time; `so` the shoot-out, if one."""

    __tablename__ = "hockey_matches"

    id = Column(Integer, primary_key=True, autoincrement=False)      # FIH's game id
    series_id = Column(Integer, nullable=False, index=True)
    series = Column(String(200), nullable=True)
    gender = Column(String(1), nullable=True, index=True)            # M / F
    day = Column(Date, nullable=True, index=True)
    start = Column(DateTime(timezone=True), nullable=True)
    round = Column(String(80), nullable=True)
    home_id = Column(Integer, nullable=True, index=True)
    home = Column(String(80), nullable=True)
    away_id = Column(Integer, nullable=True, index=True)
    away = Column(String(80), nullable=True)
    home_goals = Column(Integer, nullable=True)
    away_goals = Column(Integer, nullable=True)
    home_so = Column(Integer, nullable=True)
    away_so = Column(Integer, nullable=True)
    venue = Column(String(120), nullable=True)
    country = Column(String(60), nullable=True)                       # where it was played, if FIH says


class CricketMatch(Base):
    """A match from Cricsheet (cricsheet.py): every Test, ODI and T20I, and the
    big T20 leagues. format: Test / ODI / T20I (internationals) / T20 (leagues)."""

    __tablename__ = "cricket_matches"

    id = Column(Integer, primary_key=True, autoincrement=False)      # Cricsheet's match id (its file name)
    day = Column(Date, nullable=True, index=True)
    format = Column(String(5), nullable=False, index=True)
    gender = Column(String(1), nullable=False, index=True)            # M / F
    league = Column(String(8), nullable=True, index=True)             # the Cricsheet dataset (ipl, bbl...), none for internationals
    competition = Column(String(160), nullable=True)
    season = Column(String(12), nullable=True)
    team1 = Column(String(80), nullable=False, index=True)
    team2 = Column(String(80), nullable=False, index=True)
    winner = Column(String(80), nullable=True)
    result = Column(String(80), nullable=True)                        # "by 7 wickets", "draw", "tie", "no result"
    venue = Column(String(160), nullable=True)
    toss_winner = Column(String(80), nullable=True)
    toss_decision = Column(String(8), nullable=True)
    player_of_match = Column(String(160), nullable=True)
    scores = Column(String(160), nullable=True)                       # "India 320/4 (50) · Sri Lanka 280 (47.3)"


class CricketPlayerMatch(Base):
    """One player's whole match (both innings in a Test added up): batting,
    bowling (best innings kept) and fielding."""

    __tablename__ = "cricket_player_matches"

    id = Column(Integer, primary_key=True, autoincrement=True)
    match_id = Column(Integer, nullable=False, index=True)
    person = Column(String(8), nullable=False, index=True)            # Cricsheet's person id
    name = Column(String(80), nullable=False)
    team = Column(String(80), nullable=False)
    opp = Column(String(80), nullable=False)
    day = Column(Date, nullable=True, index=True)
    format = Column(String(5), nullable=False)
    gender = Column(String(1), nullable=False)
    league = Column(String(8), nullable=True)
    bat_inns = Column(Integer, nullable=False, default=0)
    runs = Column(Integer, nullable=False, default=0)
    balls = Column(Integer, nullable=False, default=0)
    fours = Column(Integer, nullable=False, default=0)
    sixes = Column(Integer, nullable=False, default=0)
    outs = Column(Integer, nullable=False, default=0)
    hs = Column(Integer, nullable=True)                               # highest innings in the match
    hs_out = Column(Boolean, nullable=False, default=True)
    fifties = Column(Integer, nullable=False, default=0)
    hundreds = Column(Integer, nullable=False, default=0)
    ducks = Column(Integer, nullable=False, default=0)
    bowl_balls = Column(Integer, nullable=False, default=0)
    conceded = Column(Integer, nullable=False, default=0)
    wickets = Column(Integer, nullable=False, default=0)
    maidens = Column(Integer, nullable=False, default=0)
    best_w = Column(Integer, nullable=True)                            # best bowling innings: wickets, runs
    best_r = Column(Integer, nullable=True)
    five_w = Column(Integer, nullable=False, default=0)
    catches = Column(Integer, nullable=False, default=0)
    stumpings = Column(Integer, nullable=False, default=0)


class CricketPerson(Base):
    """Cricsheet's people register: its id, the name, and ESPNcricinfo's ids
    (the ones ESPN's live pages use) to join the two."""

    __tablename__ = "cricket_people"

    id = Column(String(8), primary_key=True)
    name = Column(String(120), nullable=False)
    unique_name = Column(String(120), nullable=True)
    cricinfo = Column(String(12), nullable=True, index=True)
    cricinfo2 = Column(String(12), nullable=True, index=True)


class CricketDataset(Base):
    """A Cricsheet download read whole (cricsheet.sync); afterwards only the
    recently-added file is read."""

    __tablename__ = "cricket_datasets"

    name = Column(String(20), primary_key=True)
    matches = Column(Integer, nullable=False, default=0)
    read_at = Column(DateTime(timezone=True), nullable=False)


class HockeySeries(Base):
    """A tournament hockey.sync_history has read whole (finished, so not again)."""

    __tablename__ = "hockey_series"

    id = Column(Integer, primary_key=True, autoincrement=False)
    name = Column(String(200), nullable=True)
    gender = Column(String(1), nullable=True)
    start = Column(Date, nullable=True)
    matches = Column(Integer, nullable=False, default=0)
    read_at = Column(DateTime(timezone=True), nullable=False)


class FootballMatch(Base):
    """A played football match, for the odds model (football.sync_history):
    the top five leagues from football-data.co.uk (with the bookmakers'
    closing odds), the Champions League from football-data.org, and national
    teams from the public international results set. Team names as the
    source writes them - club names as football-data.co.uk does."""

    __tablename__ = "football_matches"
    __table_args__ = (UniqueConstraint("comp", "day", "home", "away", name="ux_football_matches_game"),)

    id = Column(Integer, primary_key=True)
    comp = Column(String(8), nullable=False, index=True)       # E0 SP1 I1 D1 F1 / CL / INTL
    season = Column(String(4), nullable=True)                   # "2627" (clubs)
    tournament = Column(String(80), nullable=True)              # internationals: "Friendly", "FIFA World Cup"...
    day = Column(Date, nullable=False, index=True)
    home = Column(String(80), nullable=False)
    away = Column(String(80), nullable=False)
    home_goals = Column(Integer, nullable=False)
    away_goals = Column(Integer, nullable=False)
    neutral = Column(Boolean, nullable=False, default=False)
    # closing odds, home / draw / away: Pinnacle, and the market average
    pin_h = Column(Float, nullable=True)
    pin_d = Column(Float, nullable=True)
    pin_a = Column(Float, nullable=True)
    avg_h = Column(Float, nullable=True)
    avg_d = Column(Float, nullable=True)
    avg_a = Column(Float, nullable=True)
    # shots and shots on target (top five leagues, football-data.co.uk) - the model's shot-share feature
    home_shots = Column(Integer, nullable=True)
    away_shots = Column(Integer, nullable=True)
    home_sot = Column(Integer, nullable=True)
    away_sot = Column(Integer, nullable=True)


class FootballLineup(Base):
    """One side's starting XI in a top-five league match, from ESPN's match
    summary (football_lineups.py) - 2016/17 on, for the model's rotation
    feature: how many of a side's regulars (started 3+ of its last five
    league games) are missing. Team names as football_matches has them."""

    __tablename__ = "football_lineups"
    __table_args__ = (UniqueConstraint("event", "espn_team", name="ux_football_lineups_side"),)

    id = Column(Integer, primary_key=True)
    event = Column(String(16), nullable=False, index=True)      # ESPN event id
    comp = Column(String(8), nullable=False)                     # E0 SP1 I1 D1 F1
    season = Column(String(4), nullable=False)
    day = Column(Date, nullable=False, index=True)
    espn_team = Column(String(12), nullable=False)
    espn_name = Column(String(80), nullable=False)
    team = Column(String(80), nullable=True, index=True)         # ours; None if the name didn't match
    opp = Column(String(80), nullable=True)
    home = Column(Boolean, nullable=False)
    formation = Column(String(16), nullable=True)
    starters = Column(Text, nullable=False)                      # JSON [{"id", "name", "pos"}] x 11


class FootballNews(Base):
    """One ESPN news article about a club in the five leagues, with its
    football word-list sentiment (football_news.py) - for the 14-day team
    sentiment on the match centre and, once a season is saved, the model."""

    __tablename__ = "football_news"
    __table_args__ = (UniqueConstraint("espn_team", "article", name="ux_football_news"),)

    id = Column(Integer, primary_key=True)
    comp = Column(String(8), nullable=False)
    team = Column(String(80), nullable=True, index=True)        # as football_matches names it
    espn_team = Column(String(12), nullable=False)
    article = Column(String(20), nullable=False)
    headline = Column(String(300), nullable=False)
    description = Column(Text, nullable=True)
    link = Column(String(400), nullable=True)
    published = Column(DateTime(timezone=True), nullable=False, index=True)
    score = Column(Float, nullable=False)                         # -1..1
    flags = Column(String(120), nullable=True)                    # injury,manager,suspension,dressing room


class FootballModelPick(Base):
    """A bet the football model flags, recorded live (football_ml_picks.py):
    a favourite whose model chance x price beats 1, kept up to date until
    kick-off, then frozen and settled at Rs 100 - the model's real test."""

    __tablename__ = "football_model_picks"
    __table_args__ = (UniqueConstraint("comp", "day", "home", "away", "side", name="ux_football_model_picks"),)

    id = Column(Integer, primary_key=True)
    comp = Column(String(8), nullable=False)                     # E0 SP1 I1 D1 F1
    day = Column(Date, nullable=False, index=True)
    kickoff = Column(DateTime(timezone=True), nullable=False)
    home = Column(String(80), nullable=False)
    away = Column(String(80), nullable=False)
    side = Column(String(4), nullable=False)                     # home / away
    team = Column(String(80), nullable=False)
    odds = Column(Float, nullable=False)                         # the price it was picked at
    price_src = Column(String(40), nullable=True)
    p_model = Column(Float, nullable=False)
    p_market = Column(Float, nullable=False)
    ev = Column(Float, nullable=False)
    model = Column(String(24), nullable=True)                    # before line-ups / with line-ups
    flagged_at = Column(DateTime(timezone=True), nullable=False)
    decided = Column(Boolean, nullable=False, default=False)     # frozen at kick-off
    result = Column(String(1), nullable=True)                    # W D L
    score = Column(String(8), nullable=True)
    close_odds = Column(Float, nullable=True)                    # the closing average, when the weekly file has it
    pl = Column(Float, nullable=True)                            # at Rs 100


class FootballGrade(Base):
    """My own grade for a club, 0-5 stars, beside the model's (Team grades page)."""

    __tablename__ = "football_grades"
    __table_args__ = (UniqueConstraint("user_id", "comp", "team", name="ux_football_grades"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    comp = Column(String(8), nullable=False)
    team = Column(String(80), nullable=False)
    stars = Column(Integer, nullable=False)


class FootballWatch(Base):
    """A team someone follows for betting (the P/L dashboard's football
    questionnaire): a club in one of the five leagues, as football-data.co.uk
    names it, or a national team (comp "INTL")."""

    __tablename__ = "football_watch"
    __table_args__ = (UniqueConstraint("user_id", "comp", "team", name="ux_football_watch"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    comp = Column(String(8), nullable=False)
    team = Column(String(80), nullable=False)
    mode = Column(String(8), nullable=False, default="track")     # track (results only) / bet (in the P/L)


class BadmintonRanking(Base):
    """BWF world ranking, week by week (badminton.sync_rankings): the top
    RANK_DEPTH of each event. A pair is player1 + player2."""

    __tablename__ = "badminton_rankings"
    __table_args__ = (UniqueConstraint("week", "event", "player1", "player2", name="uq_badminton_ranking"),)

    id = Column(Integer, primary_key=True)
    week = Column(Date, nullable=False, index=True)
    event = Column(String(2), nullable=False)
    rank = Column(Integer, nullable=False)
    player1 = Column(Integer, nullable=False, index=True)
    player2 = Column(Integer, nullable=True)
    points = Column(Float, nullable=True)
    tournaments = Column(Integer, nullable=True)


class DrinkBottle(Base):
    """A bottle (or can) one expense bought, as read from its description,
    notes and receipt (bottles.py): "Old Monk", half (375 ml), 1, Rs 640.
    `price_each` is null when the expense doesn't say what this bottle cost
    (several bottles, one total). Feeds "Bottles I've had"."""

    __tablename__ = "drink_bottles"

    id = Column(Integer, primary_key=True, index=True)
    expense_id = Column(Integer, ForeignKey("expenses.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    size = Column(String(30), nullable=True)        # "quarter", "half", "full", "can", "pint"...
    size_ml = Column(Integer, nullable=True)
    qty = Column(Integer, nullable=False, default=1)
    price_each = Column(Float, nullable=True)


class DrinkScan(Base):
    """That an expense's text has been read for bottles (bottles.py), and
    what the text was - an edit changes the hash, so it's read again."""

    __tablename__ = "drink_scans"

    expense_id = Column(Integer, ForeignKey("expenses.id", ondelete="CASCADE"), primary_key=True)
    text_hash = Column(String(64), nullable=False)
    scanned_at = Column(DateTime(timezone=True), server_default=func.now())


class PlaceAlias(Base):
    """Another name for a place to eat, and the name it goes by: "Zafar Egg
    Corner" -> "Zafar Omelet Corner". For merges no spelling rule could make
    - see places.py. `alias_key` is places.place_key of the other name."""

    __tablename__ = "place_aliases"

    id = Column(Integer, primary_key=True, index=True)
    alias_key = Column(String(200), nullable=False, unique=True, index=True)
    name = Column(String(120), nullable=False)
    created_by = Column(String(100), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class StatementSkip(Base):
    """A statement payment the import deliberately didn't add as spending
    but that is still worth seeing in its month: an investment, or money
    sent to a person (p2p, an excluded friend, a settle-up or loan).
    Shown on the monthly group's Investments / To people tabs. Other
    skips - self transfers, card repayments, gambling - aren't kept.
    """

    __tablename__ = "statement_skips"

    id = Column(Integer, primary_key=True, index=True)
    user_name = Column(String(100), nullable=False, index=True)
    kind = Column(String(20), nullable=False)          # "investment" | "people"
    date = Column(String(10), nullable=False, index=True)   # YYYY-MM-DD
    time = Column(String(5), nullable=True)
    merchant = Column(String(200), nullable=False)
    amount = Column(Float, nullable=False)
    txn_id = Column(String(100), nullable=True)
    reason = Column(Text, nullable=True)
    source = Column(String(30), nullable=True)         # "Google Pay", "PhonePe"
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class Discussion(Base):
    """A group's planning thread (routers/discussions.py): members talk,
    direct enquiries at each other ("call these 3 banquets"), and note the
    quotes they get against the fields set here (`params_json`: [{key, label,
    unit}] - "Price per plate", "Capacity"...), so they line up side by side."""

    __tablename__ = "discussions"

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    params_json = Column(Text, nullable=True)
    created_by = Column(String(100), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now())   # last activity
    # The AI's summary of it all (routers/discussions.py summarise) and the
    # updated_at it was made from - newer activity makes it stale.
    summary_json = Column(Text, nullable=True)
    summary_basis = Column(DateTime(timezone=True), nullable=True)
    summary_at = Column(DateTime(timezone=True), nullable=True)


class DiscussionMessage(Base):
    """One message. Directed at members (`assignees_json`, names) it is an
    enquiry - each of them gets a DiscussionTask; `invites_json` lists people
    asked by email who aren't on the app yet. `original_text` keeps what was
    typed when the AI's rewrite was sent instead."""

    __tablename__ = "discussion_messages"

    id = Column(Integer, primary_key=True, index=True)
    discussion_id = Column(Integer, ForeignKey("discussions.id", ondelete="CASCADE"), nullable=False, index=True)
    author = Column(String(100), nullable=False)
    text = Column(Text, nullable=False)
    original_text = Column(Text, nullable=True)
    assignees_json = Column(Text, nullable=True)
    invites_json = Column(Text, nullable=True)
    edited_at = Column(DateTime(timezone=True), nullable=True)      # its author changed the text
    # A photo / PDF shared here, as the AI read it - {name, kind, summary,
    # vendor, values, read_by, pages}. The file itself is never stored.
    attachment_json = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class DiscussionTask(Base):
    """One member's part of an enquiry: open until they mark it done (or add
    a quote against it)."""

    __tablename__ = "discussion_tasks"

    id = Column(Integer, primary_key=True, index=True)
    discussion_id = Column(Integer, ForeignKey("discussions.id", ondelete="CASCADE"), nullable=False, index=True)
    message_id = Column(Integer, ForeignKey("discussion_messages.id", ondelete="CASCADE"), nullable=False, index=True)
    assignee = Column(String(100), nullable=False, index=True)
    status = Column(String(10), nullable=False, default="open")     # open | done
    done_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class DiscussionQuote(Base):
    """A quote someone got: who from (`vendor`), the discussion's fields
    filled in (`values_json` {param key: value}), and the enquiry it answers."""

    __tablename__ = "discussion_quotes"

    id = Column(Integer, primary_key=True, index=True)
    discussion_id = Column(Integer, ForeignKey("discussions.id", ondelete="CASCADE"), nullable=False, index=True)
    task_id = Column(Integer, ForeignKey("discussion_tasks.id", ondelete="SET NULL"), nullable=True)
    entered_by = Column(String(100), nullable=False)
    vendor = Column(String(200), nullable=False)
    price = Column(String(100), nullable=True)            # the headline price, as written ("Rs 1,350 per plate")
    values_json = Column(Text, nullable=True)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class DiscussionQuoteNote(Base):
    """One member's opinion on one quote ("food is great, parking is small") -
    one each, which they can edit; shown in the quote's Notes."""

    __tablename__ = "discussion_quote_notes"
    __table_args__ = (UniqueConstraint("quote_id", "author", name="ux_discussion_quote_note"),)

    id = Column(Integer, primary_key=True, index=True)
    quote_id = Column(Integer, ForeignKey("discussion_quotes.id", ondelete="CASCADE"), nullable=False, index=True)
    author = Column(String(100), nullable=False)
    text = Column(Text, nullable=False)
    polished = Column(Boolean, nullable=False, default=False)
    edited_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class DiscussionReaction(Base):
    """One member's reaction - like, dislike or neutral - to a quote or to
    someone's opinion on one (`target` "quote" / "opinion", `target_id` its
    id). One each per thing; tapping another replaces it."""

    __tablename__ = "discussion_reactions"
    __table_args__ = (UniqueConstraint("target", "target_id", "user_name", name="ux_discussion_reaction"),)

    id = Column(Integer, primary_key=True, index=True)
    discussion_id = Column(Integer, ForeignKey("discussions.id", ondelete="CASCADE"), nullable=False, index=True)
    target = Column(String(10), nullable=False)
    target_id = Column(Integer, nullable=False, index=True)
    user_name = Column(String(100), nullable=False)
    kind = Column(String(10), nullable=False)          # like | dislike | neutral
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class DiscussionInvite(Base):
    """An email invite to someone not on the app: opening its link once
    signed in puts them in the discussion's group."""

    __tablename__ = "discussion_invites"

    id = Column(Integer, primary_key=True, index=True)
    discussion_id = Column(Integer, ForeignKey("discussions.id", ondelete="CASCADE"), nullable=False, index=True)
    email = Column(String(200), nullable=False)
    token = Column(String(64), nullable=False, unique=True, index=True)
    invited_by = Column(String(100), nullable=False)
    accepted_by = Column(String(100), nullable=True)
    accepted_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class DiscussionPref(Base):
    """One member's notification choice for one discussion: "all" (the
    default - every message, poll and quote), "mine" (only enquiries
    directed at them) or "off"."""

    __tablename__ = "discussion_prefs"
    __table_args__ = (UniqueConstraint("discussion_id", "user_name", name="ux_discussion_pref"),)

    id = Column(Integer, primary_key=True, index=True)
    discussion_id = Column(Integer, ForeignKey("discussions.id", ondelete="CASCADE"), nullable=False, index=True)
    user_name = Column(String(100), nullable=False)
    notify = Column(String(10), nullable=False, default="all")


class DiscussionPoll(Base):
    """A question put to the whole group, with options to pick from
    (`options_json`: [text]); `multi` lets a voter pick more than one."""

    __tablename__ = "discussion_polls"

    id = Column(Integer, primary_key=True, index=True)
    discussion_id = Column(Integer, ForeignKey("discussions.id", ondelete="CASCADE"), nullable=False, index=True)
    author = Column(String(100), nullable=False)
    question = Column(String(300), nullable=False)
    options_json = Column(Text, nullable=False)
    multi = Column(Boolean, nullable=False, default=False)
    closed = Column(Boolean, nullable=False, default=False)
    # Everyone but the asker answers it before they can use the chat
    mandatory = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class DiscussionVote(Base):
    """One voter's pick on a poll - one row per option picked."""

    __tablename__ = "discussion_votes"
    __table_args__ = (UniqueConstraint("poll_id", "voter", "option_index", name="ux_discussion_vote"),)

    id = Column(Integer, primary_key=True, index=True)
    poll_id = Column(Integer, ForeignKey("discussion_polls.id", ondelete="CASCADE"), nullable=False, index=True)
    voter = Column(String(100), nullable=False)
    option_index = Column(Integer, nullable=False)
    # What the voter wrote with their pick ("Udaipur - cheaper flights"), seen by everyone
    note = Column(String(300), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TripPlan(Base):
    """An AI trip plan in a discussion (trip_planner.py): what was asked, the
    steps as they ran, the trip as understood (`spec_json`), what was found
    (`research_json`: sources, weather, road legs), the day-wise plan
    (`plan_json`) and its budget, worked out in code (`budget_json`).
    `parent_id`: the plan this one revises ("make day 2 cheaper")."""

    __tablename__ = "trip_plans"

    id = Column(Integer, primary_key=True, index=True)
    discussion_id = Column(Integer, ForeignKey("discussions.id", ondelete="CASCADE"), nullable=False, index=True)
    parent_id = Column(Integer, ForeignKey("trip_plans.id", ondelete="SET NULL"), nullable=True)
    created_by = Column(String(100), nullable=False)
    prompt = Column(Text, nullable=False)
    status = Column(String(10), nullable=False, default="running")      # running | done | failed
    steps_json = Column(Text, nullable=True)
    spec_json = Column(Text, nullable=True)
    research_json = Column(Text, nullable=True)
    plan_json = Column(Text, nullable=True)
    budget_json = Column(Text, nullable=True)
    error = Column(String(500), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    finished_at = Column(DateTime(timezone=True), nullable=True)


class SalaryCardSkip(Base):
    """A credit card spend the caller marked as already counted elsewhere (put
    into a group by hand, say) - the salary dashboard leaves it out of what the
    cards cost. `line_key` names the line: "<bill id>:<date>:<amount>:<description>",
    or "<bill id>:bill" for a bill with no breakup."""

    __tablename__ = "salary_card_skips"
    __table_args__ = (UniqueConstraint("user_id", "line_key", name="ux_salary_card_skip"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    line_key = Column(String(300), nullable=False)
    # What the caller said the line is (routers/salary.py CHECKS): "mine"
    # (counts), "group" (already in a group), "not_mine" (someone else's, a
    # refund...). NULL is a row from before the check - "group".
    status = Column(String(20), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class ManualInvestment(Base):
    """An investment the statements don't show - a SIP straight from the
    bank account, EPF/PPF, an FD, a policy premium - entered by hand for the
    salary dashboard (routers/salary.py). `recurring` repeats it every month
    from `month` to `end_month` (open-ended while that is empty)."""

    __tablename__ = "manual_investments"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    month = Column(String(7), nullable=False)              # "YYYY-MM" - the first month it counts in
    end_month = Column(String(7), nullable=True)           # recurring: the last month, or open-ended
    recurring = Column(Boolean, nullable=False, default=False)
    amount = Column(Float, nullable=False)
    kind = Column(String(40), nullable=False)              # see salary.KINDS
    note = Column(String(200), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class LedgerHint(Base):
    """What a person has taught the notebook-page reader (ledger_reader.py),
    fed back into its prompt next time:
      kind "column": in group `group_id`, column heading `key` is member `value`
                     ("R" -> "Reetu");
      kind "word":   the model read `key` where `value` was written
                     ("Ring" -> "साड़ी"), for any of this person's pages.
    """

    __tablename__ = "ledger_hints"
    __table_args__ = (UniqueConstraint("user_id", "group_id", "kind", "key", name="uq_ledger_hint"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="CASCADE"), nullable=True)
    kind = Column(String(10), nullable=False)
    key = Column(String(200), nullable=False)
    value = Column(String(200), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class PaymentClaim(Base):
    """A payer saying "I've paid you" - not a payment yet.

    A UPI deep link never reports back whether the transfer went through, so
    the payer's word alone isn't enough to move a balance. The claim sits
    here, pending, until the payee confirms (which records the real payment
    against the loan / bill / group balance it names) or rejects it (which
    records nothing).
    """

    __tablename__ = "payment_claims"

    id = Column(Integer, primary_key=True, index=True)
    payer = Column(String(100), nullable=False, index=True)
    payee = Column(String(100), nullable=False, index=True)
    amount = Column(Float, nullable=False)
    kind = Column(String(20), nullable=False)       # "loan" | "bill" | "balance"
    ref_id = Column(Integer, nullable=True)         # loan id / bill id; null for "balance"
    note = Column(String(200), nullable=True)
    status = Column(String(20), nullable=False, default="pending", index=True)  # pending | confirmed | rejected | cancelled
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    resolved_at = Column(DateTime(timezone=True), nullable=True)


class CreditCard(Base):
    """One credit card the user has, and the day of the month its bill is
    generated - which is what makes finding the bill reliable: the Gmail
    search is narrowed to that bank's emails from that day to a week after
    (see card_bills.py), instead of every PDF that says "statement"."""

    __tablename__ = "credit_cards"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    bank = Column(String(100), nullable=False)          # a card_bills.BANKS key
    label = Column(String(60), nullable=True)           # e.g. "Amazon Pay"
    last4 = Column(String(4), nullable=True)
    bill_day = Column(Integer, nullable=False)          # 1-31; past a short month's end = its last day
    # This card's statement PDF password, encrypted (secret_box) - tried
    # first on its PDFs, before the older per-bank BankPassword entries.
    pdf_password_encrypted = Column(Text, nullable=True)
    # Passing a spend on as an EMI (card_emi.py): each instalment is due this
    # many days before the card's own payment due date
    pass_on_gap = Column(Integer, nullable=False, default=2, server_default="2")
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class CardEmiBooking(Base):
    """A card purchase the bank turned into an EMI, read from its booking
    email (SBI: "Details of Merchant EMI booked on your SBI Credit Card") and
    the repayment schedule attached to it - see card_emi.py. Matched to the
    bill line it came from, so passing that line on carries the bank's EMIs,
    interest and taxes instead of the bare purchase amount."""

    __tablename__ = "card_emi_bookings"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    gmail_message_id = Column(String(100), nullable=False, unique=True, index=True)
    bank = Column(String(100), nullable=True)
    amount = Column(Float, nullable=False)                # what went on EMI (the booking amount)
    txn_amount = Column(Float, nullable=True)             # the purchase it came from (may be more: part converted)
    txn_date = Column(String(10), nullable=True)          # YYYY-MM-DD of the purchase
    rate_pct = Column(Float, nullable=True)               # per year
    tenure = Column(Integer, nullable=True)               # months
    processing_fee = Column(Float, nullable=True)         # before tax
    emi_amount = Column(Float, nullable=True)
    first_emi_date = Column(String(10), nullable=True)
    # [{"n", "date" (the statement it's billed on), "emi", "interest", "principal", "tax"}]
    schedule_json = Column(Text, nullable=True)
    source = Column(String(10), nullable=True)            # "schedule" (the bank's PDF) | "estimate"
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class CardPayment(Base):
    """A payment (full or part) the user recorded against one card bill."""

    __tablename__ = "card_payments"

    id = Column(Integer, primary_key=True, index=True)
    statement_id = Column(Integer, ForeignKey("credit_card_statements.id", ondelete="CASCADE"),
                          nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    amount = Column(Float, nullable=False)
    paid_on = Column(String(10), nullable=False)         # YYYY-MM-DD
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class CreditCardStatement(Base):
    """One month's bill, extracted from one email's PDF attachment.

    `raw_extract` keeps the LLM's full structured answer (not just the
    handful of columns below) so a field this table doesn't have a column
    for yet is not silently thrown away - see it once, decide whether it's
    worth its own column later.
    """

    __tablename__ = "credit_card_statements"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"),
                     nullable=False, index=True)
    bank = Column(String(100), nullable=False)
    card_last4 = Column(String(4), nullable=True)
    statement_date = Column(String(10), nullable=True)   # YYYY-MM-DD
    due_date = Column(String(10), nullable=True)
    total_due = Column(Float, nullable=True)
    minimum_due = Column(Float, nullable=True)
    gmail_message_id = Column(String(100), nullable=False, unique=True, index=True)
    raw_extract = Column(Text, nullable=True)   # the LLM's full JSON answer
    card_id = Column(Integer, ForeignKey("credit_cards.id", ondelete="CASCADE"), nullable=True, index=True)
    period = Column(String(7), nullable=True)            # "YYYY-MM" of the bill date - one per card per month
    email_subject = Column(String(300), nullable=True)
    email_from = Column(String(200), nullable=True)
    source = Column(String(10), nullable=True)           # "email" (amount in the email) | "pdf"
    details_json = Column(Text, nullable=True)           # the PDF's breakup - see card_details.py
    extracted_at = Column(DateTime(timezone=True), server_default=func.now())


class RecipeKitchen(Base):
    """Recipes (cookbook/): one person's numbers for meal planning
    (`profile_json`: age, sex, height, weight, activity, pace, diet) and
    what's in their kitchen (`pantry_json`: a list of ingredient names)."""

    __tablename__ = "recipe_kitchens"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    profile_json = Column(Text, nullable=True)
    pantry_json = Column(Text, nullable=True)
    # The last meal plan made - shown again when Recipes is opened
    plan_json = Column(Text, nullable=True)
    # What was actually eaten against that plan: {"plan": its made_at,
    # "days": {"1": {"breakfast": <cookbook.engine.read_meal answer>}}}
    log_json = Column(Text, nullable=True)
    # Weeks gone by: each plan's summary (target, eaten, meals logged), kept
    # when a new plan replaces it - routers/recipes._week
    weeks_json = Column(Text, nullable=True)
    # Foods this person has had: {"mine": {food key: their own figures for
    # one}, "had": {food key: name, as said, times, last}} - their figures
    # override the worked-out ones; "had" suggests foods as they type
    foods_json = Column(Text, nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TennisFanVote(Base):
    """A fan's pick of who wins a tennis match, made on the match page
    before it starts (routers/tennis fans). The match is the two players
    (`pair`: their names, normalised and sorted, "a|b") on a tour, around
    `start`, so a pick made on the upcoming match is found again on the
    finished one; `espn` is the upcoming match it was made on."""

    __tablename__ = "tennis_fan_votes"
    __table_args__ = (UniqueConstraint("espn", "voter_id", name="ux_tennis_fan_vote"),)

    id = Column(Integer, primary_key=True, index=True)
    tour = Column(String(3), nullable=False)
    pair = Column(String(200), nullable=False, index=True)
    espn = Column(String(40), nullable=False)
    start = Column(DateTime(timezone=True), nullable=False)
    voter_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    pick = Column(String(100), nullable=False)          # normalised name
    pick_name = Column(String(100), nullable=False)     # as shown
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TennisOdds(Base):
    """Bookmaker prices for a match before it started (tennis_odds): kept
    from the last read before the first ball, so they stay with the match
    once it's played. `pair` is the two surnames, normalised and sorted
    ("rune|kecmanovic" -> "kecmanovic|rune"); `prices` JSON {surname:
    {median, best, books}}; `totals` JSON [{line, unit, over, under, source}]."""

    __tablename__ = "tennis_odds"
    __table_args__ = (UniqueConstraint("tour", "pair", "day", name="ux_tennis_odds"),)

    id = Column(Integer, primary_key=True, index=True)
    tour = Column(String(3), nullable=False)
    pair = Column(String(120), nullable=False)
    day = Column(Date, nullable=False, index=True)       # UTC day it was (to be) played
    start = Column(DateTime(timezone=True), nullable=True)
    prices = Column(Text, nullable=False)
    totals = Column(Text, nullable=True)
    source = Column(String(60), nullable=True)
    read_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class SportPick(Base):
    """My pick of who wins a badminton or hockey match, made before it
    starts (routers/picks) - tennis has its own (TennisFanVote). Neither
    sport has a bookmaker feed, so `odds` is the price the picker typed in;
    My picks settles its mock bets at it. `ref` JSON: where the result is
    read from (badminton: the BWF match id; hockey: series and game ids)."""

    __tablename__ = "sport_picks"
    __table_args__ = (UniqueConstraint("sport", "match_key", "voter_id", name="ux_sport_pick"),)

    id = Column(Integer, primary_key=True, index=True)
    sport = Column(String(12), nullable=False)
    match_key = Column(String(40), nullable=False)
    voter_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    side = Column(Integer, nullable=False)                 # 1 or 2, as the feed lists them
    pick_name = Column(String(200), nullable=False)
    other_name = Column(String(200), nullable=False)
    label = Column(String(200), nullable=True)             # tournament · event / round
    start = Column(DateTime(timezone=True), nullable=False)
    odds = Column(Float, nullable=True)
    ref = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class GooglePlace(Base):
    """A restaurant looked up on Google Places (google_places.py), kept so a
    second look - by anyone - costs no API call. `details_json` is the paid
    "details" answer (rating, hours...), refreshed once it's
    routers/gplaces.DETAILS_TTL_DAYS old."""
    __tablename__ = "google_places"

    place_id = Column(String(200), primary_key=True)
    name = Column(String(300), nullable=True)
    address = Column(Text, nullable=True)
    lat = Column(Float, nullable=True)
    lon = Column(Float, nullable=True)
    kind = Column(String(100), nullable=True)
    details_json = Column(Text, nullable=True)
    details_at = Column(DateTime(timezone=True), nullable=True)
    views = Column(Integer, nullable=False, default=0)
    last_viewed_by = Column(String(100), nullable=True)
    last_viewed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class GooglePlaceSearch(Base):
    """One search's answer (the place ids, in order), keyed by the
    normalised query and rough location - a repeat search is free."""
    __tablename__ = "google_place_searches"

    qkey = Column(String(400), primary_key=True)
    place_ids = Column(Text, nullable=False)        # JSON list
    at = Column(DateTime(timezone=True), server_default=func.now())


class GooglePlacesUsage(Base):
    """Calls made to Google Places per day and kind ("search" / "details"),
    plus the ones answered from the cache ("search_cached" / ...) - the
    on-screen counter against the free monthly allowance."""
    __tablename__ = "google_places_usage"

    day = Column(String(10), primary_key=True)      # YYYY-MM-DD (IST)
    kind = Column(String(30), primary_key=True)
    count = Column(Integer, nullable=False, default=0)


class GroupTreat(Base):
    """Someone outside the group - not on the app - paid for the group
    (Shreya got the drinks for you and Anjali). No money moved between the
    members, so it's kept out of expenses and balances entirely: a note of
    who treated whom, for how much, and whether it's been returned yet.
    `split` keeps each person's share in view ("₹1,500 each") so a treat
    returned on your own is easy to size; otherwise it's the whole amount,
    together."""
    __tablename__ = "group_treats"

    id = Column(Integer, primary_key=True, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="CASCADE"), nullable=False, index=True)
    by_name = Column(String(100), nullable=False)        # who treated
    title = Column(String(200), nullable=True)
    amount = Column(Float, nullable=False)
    date = Column(String(20), nullable=True)
    members = Column(Text, nullable=True)                # JSON [member names treated]; null -> everyone
    split = Column(Boolean, nullable=False, default=False)
    notes = Column(Text, nullable=True)
    returned_on = Column(String(20), nullable=True)      # when it was paid back - a party, a dinner
    returned_note = Column(String(200), nullable=True)
    created_by = Column(String(100), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class NoteTable(Base):
    """A note kept as a table (routers/notes.py): its owner names the columns
    ("Name", "Phone", "Price") and fills in rows. Private to the owner, or
    shared with people (shared_with) or, for older ones, a group."""
    __tablename__ = "note_tables"

    id = Column(Integer, primary_key=True, index=True)
    owner = Column(String(100), nullable=False, index=True)
    group_id = Column(Integer, ForeignKey("groups.id", ondelete="CASCADE"), nullable=True, index=True)
    title = Column(String(200), nullable=False)
    columns_json = Column(Text, nullable=False)      # ["Name", "Phone", ...]
    rows_json = Column(Text, nullable=True)          # [["Shreya", "98...", ...], ...]
    # Who else it's for - JSON [{"name", "on_app"}]. People on the app can
    # open and edit it; a name not on the app is only a record of who it's with.
    shared_with = Column(Text, nullable=True)
    # The owner's invite link (routers/notes.py join): whoever opens it, once
    # logged in, is added to shared_with.
    invite_token = Column(String(40), nullable=True, index=True)
    # Changes asked for to someone else's rows (routers/notes.py requests):
    # JSON [{id, row_id, by, changes {column: new}, was {column: old}, message, at}]
    # - the row's adder accepts (applied) or declines (dropped).
    requests_json = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_by = Column(String(100), nullable=True)


class NoteVersion(Base):
    """A note as it was just before a change that can lose data - a column
    renamed, moved or removed, or rows deleted - so it can be put back."""
    __tablename__ = "note_versions"

    id = Column(Integer, primary_key=True, index=True)
    note_id = Column(Integer, ForeignKey("note_tables.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    columns_json = Column(Text, nullable=False)
    rows_json = Column(Text, nullable=True)
    reason = Column(String(200), nullable=True)
    changed_by = Column(String(100), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class CardMerchantName(Base):
    """What a card spend's payee really is, as the user told the salary
    dashboard's questionnaire ("UPI-PREM SINGH" is the milkman). Theirs
    alone - the same payee can be a shop to one and a friend to another."""
    __tablename__ = "card_merchant_names"
    __table_args__ = (UniqueConstraint("user_id", "merchant_key", name="ux_card_merchant_name"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    merchant_key = Column(String(200), nullable=False)
    name = Column(String(120), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class HealthProfile(Base):
    """Water & alcohol settings (routers/wellness.py): weight for the daily
    water goal (35 ml a kg), a goal of their own instead, and the glass size
    the drop button adds."""
    __tablename__ = "health_profiles"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    weight_kg = Column(Float, nullable=True)
    goal_ml = Column(Integer, nullable=True)
    glass_ml = Column(Integer, nullable=False, default=250)
    # Push reminders to drink and log (wellness.send_reminders, run by the
    # 15-minute timer): on or off, the times ("09:30,12:30,...", India time),
    # and the last one sent ("2026-12-01 12:30") so none goes twice.
    reminders = Column(Boolean, nullable=False, default=False, server_default="false")
    reminder_times = Column(String(80), nullable=True)
    last_reminder = Column(String(20), nullable=True)


class WaterLog(Base):
    """A glass (or bottle) of water drunk - one row a tap, so the last can
    be taken back."""
    __tablename__ = "water_logs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    day = Column(String(10), nullable=False, index=True)   # YYYY-MM-DD, India time
    ml = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class AlcoholLog(Base):
    """A day the user says they had a drink - alongside the Alcohol
    expenses they were in, for the days-since counter."""
    __tablename__ = "alcohol_logs"
    __table_args__ = (UniqueConstraint("user_id", "day", name="ux_alcohol_log_day"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    day = Column(String(10), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class AlcoholDry(Base):
    """A stretch the user says they had no drink (start to end, inclusive) -
    Alcohol expenses in it (a bottle bought for someone, a ledger import)
    don't count as drinking days. One day is start == end."""
    __tablename__ = "alcohol_dry"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    start = Column(String(10), nullable=False)
    end = Column(String(10), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class WaterShare(Base):
    """Owner lets viewer see their water days (wellness /compare) - water
    only, never drinks. Each side decides for their own data."""
    __tablename__ = "water_shares"
    __table_args__ = (UniqueConstraint("owner_id", "viewer_id", name="ux_water_share"),)

    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    viewer_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class SyncReminder(Base):
    """The monthly "sync your PhonePe / bank statements" reminder, one row
    per person: the IST month ("YYYY-MM") it was last done for, how (a
    statement import names its app; "marked" is the person saying so), and
    the day the last push went out - from the 1st it is pushed once a day
    until that month is done (routers/sync_reminder.py)."""
    __tablename__ = "sync_reminders"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    month = Column(String(7), nullable=True)
    done_at = Column(DateTime(timezone=True), nullable=True)
    done_via = Column(String(60), nullable=True)
    last_push = Column(String(10), nullable=True)


class MerchantName(Base):
    """A card merchant's name as a person wrote it - "AMAZON PAY INDIA PRIVA"
    is "Amazon". Shared by everyone and final: every card line of that
    merchant, on anyone's bill, is shown and passed on under this name, over
    what the bank printed or any place the app worked out
    (card_details.apply_names). The latest rename wins."""
    __tablename__ = "merchant_names"

    id = Column(Integer, primary_key=True, index=True)
    merchant_key = Column(String(200), nullable=False, unique=True, index=True)
    name = Column(String(120), nullable=False)
    renamed_by = Column(String(100), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class MerchantSkip(Base):
    """A card merchant the person said they don't know either - the
    questionnaire (credit_cards /unknown-merchants) stops asking about it."""
    __tablename__ = "merchant_skips"
    __table_args__ = (UniqueConstraint("user_id", "merchant_key", name="ux_merchant_skip"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    merchant_key = Column(String(200), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class OnexBalance(Base):
    """The 1xbet account balance as the person writes it down, at a moment -
    the /1x page's history (routers/onex.py)."""
    __tablename__ = "onex_balances"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    amount = Column(Float, nullable=False)
    note = Column(String(200), nullable=True)
    at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)


class OnexTarget(Base):
    """How much the 1xbet balance should grow: per day and per month, each
    in rupees or as a percent of the balance the period started with."""
    __tablename__ = "onex_targets"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    daily = Column(Float, nullable=True)
    daily_unit = Column(String(3), nullable=False, default="inr")     # inr | pct
    monthly = Column(Float, nullable=True)
    monthly_unit = Column(String(3), nullable=False, default="inr")
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class OnexTargetStep(Base):
    """The growth targets in force from a day on - a new row each time they're
    stepped up, so the old ones stay with the growth made under them
    (routers/onex.py: each day is judged by the targets of its own time)."""
    __tablename__ = "onex_target_steps"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    from_day = Column(String(10), nullable=False)                     # IST, YYYY-MM-DD
    daily = Column(Float, nullable=True)
    daily_unit = Column(String(3), nullable=False, default="inr")
    monthly = Column(Float, nullable=True)
    monthly_unit = Column(String(3), nullable=False, default="inr")
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class StatementCheckOk(Base):
    """A flag on a monthly group's statement Check the person said is fine:
    a pairing they confirmed ("pair", key = the entry's id) or two entries
    that aren't the same spending ("dup", key = "<imported id>:<entry id>").
    The Check stops raising it (routers/expenses.statement_check)."""
    __tablename__ = "statement_check_oks"
    __table_args__ = (UniqueConstraint("user_id", "kind", "key", name="ux_statement_check_ok"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String(10), nullable=False)
    key = Column(String(60), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class OnMeEntry(Base):
    """A spend the person bears themselves - not split, not passed on - kept
    on their "On me" page (routers/on_me.py) with a running total. Added by
    hand or from a card bill's line (card_ref "bill:<statement id>:<line>",
    moved with its line when the bill is read again - card_details.move_refs).
    Marked paid when it's been paid off; it stays in the list."""
    __tablename__ = "on_me_entries"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    amount = Column(Float, nullable=False)
    day = Column(String(10), nullable=False)                 # YYYY-MM-DD the spend was made
    note = Column(Text, nullable=True)
    card_ref = Column(String(60), nullable=True, index=True)
    source = Column(String(100), nullable=True)              # the card it came from, as shown
    paid_on = Column(String(10), nullable=True)              # YYYY-MM-DD; none = still on me
    # The older entry this one pays off - a spend paid with a card moves the
    # debt onto the card at the new amount: that one is marked paid (on this
    # one's day) and this one stands in its place. Unlinking reopens it.
    rolled_from = Column(Integer, nullable=True)
    # One EMI of a plan added at once ("₹100 x 6"): the plan's id, which EMI
    # this is and how many there are. Each is due 30 days after the last.
    emi_group = Column(String(16), nullable=True, index=True)
    emi_no = Column(Integer, nullable=True)
    emi_count = Column(Integer, nullable=True)
    # The credit card it's on (credit_cards.id) - picked by hand, or the bill
    # it came from; none = not said
    card_id = Column(Integer, nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class SqlLabProgress(Base):
    """One person's work on one SQL practice question (routers/sql_lab.py):
    the last query they ran on it, how many tries, when they first got it
    right, and whether they looked at the solution. `qid` is "<level>.<n>"."""
    __tablename__ = "sql_lab_progress"
    __table_args__ = (UniqueConstraint("user_id", "qid", name="ux_sql_lab_progress"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    qid = Column(String(10), nullable=False)
    last_sql = Column(Text, nullable=True)
    attempts = Column(Integer, nullable=False, default=0, server_default="0")
    solved_at = Column(DateTime(timezone=True), nullable=True)
    revealed = Column(Boolean, nullable=False, default=False, server_default="false")
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class Book(Base):
    """A book or short story its owner imported to read and have narrated
    (routers/books.py). Private to its owner. `body` is the text as
    paragraphs split by a blank line; `chapters_json` is
    [{"title", "start"}] - where each chapter begins, as a character offset
    into body; `pos` is where the owner last was, the same way."""
    __tablename__ = "books"

    id = Column(Integer, primary_key=True, index=True)
    owner = Column(String(100), nullable=False, index=True)
    title = Column(String(300), nullable=False)
    author = Column(String(200), nullable=True)
    kind = Column(String(10), nullable=False, default="book", server_default="book")   # book | story
    source = Column(String(10), nullable=True)      # txt | epub | pdf | paste
    body = Column(Text, nullable=False)
    chapters_json = Column(Text, nullable=True)
    words = Column(Integer, nullable=False, default=0, server_default="0")
    chars = Column(Integer, nullable=False, default=0, server_default="0")
    pos = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    read_at = Column(DateTime(timezone=True), nullable=True)
    cover = Column(LargeBinary, nullable=True)          # the owner's own cover image (classics have theirs in classics/covers)
    cover_type = Column(String(40), nullable=True)      # its media type, e.g. image/png


class Laptop(Base):
    """The owner's own computer, linked to make narration with the voice
    studio on it (routers/laptop.py). A helper there checks in with its
    token every ~20 s: `last_seen` says whether it's up, `state_json` what
    it last reported (the studio's state and its voices). One per user."""
    __tablename__ = "laptops"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    token_hash = Column(String(64), nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    last_seen = Column(DateTime(timezone=True), nullable=True)
    state_json = Column(Text, nullable=True)


class LaptopJob(Base):
    """A book's sentences for the owner's laptop to read in one of its voices
    (routers/laptop.py). `texts_json` is the sentences in reading order, as
    the reader splits them; `cursor` is how far every sentence before it is
    made (or failed, in `failed_json`). The audio is kept on the server, so
    it plays when the laptop is off."""
    __tablename__ = "laptop_jobs"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    book_id = Column(Integer, ForeignKey("books.id", ondelete="CASCADE"), nullable=False, index=True)
    voice = Column(String(200), nullable=False)          # the studio's voice id
    voice_name = Column(String(200), nullable=True)
    texts_json = Column(Text, nullable=False)
    total = Column(Integer, nullable=False, default=0, server_default="0")
    cursor = Column(Integer, nullable=False, default=0, server_default="0")
    done = Column(Integer, nullable=False, default=0, server_default="0")
    failed_json = Column(Text, nullable=True)
    status = Column(String(12), nullable=False, default="making", server_default="making")  # making | paused | stopped | done
    error = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=True)


class LaptopRequest(Base):
    """Something asked of the owner's laptop from the app - hear a voice
    (preview) or make a new one from a description (design) - waiting for
    its helper to pick it up (routers/laptop.py)."""
    __tablename__ = "laptop_requests"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String(12), nullable=False)            # preview | design
    payload_json = Column(Text, nullable=False)
    status = Column(String(12), nullable=False, default="waiting", server_default="waiting")  # waiting | working | done | failed
    result_json = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    picked_at = Column(DateTime(timezone=True), nullable=True)

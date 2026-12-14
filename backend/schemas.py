from pydantic import BaseModel, field_validator
from typing import Optional
from datetime import datetime


# ─── User ────────────────────────────────────────────────────────────────────

class UserSignup(BaseModel):
    name: str
    password: str
    # Optional at signup, but the only way to reset without an admin later
    recovery_question: Optional[str] = None
    recovery_answer: Optional[str] = None

class UserLogin(BaseModel):
    name: str
    password: str

class UserOut(BaseModel):
    id: int
    name: str
    is_admin: bool
    created_at: Optional[datetime] = None
    # Shown beside a username wherever people are picked, so two "Ajay"s can
    # be told apart - see models.User.full_name.
    full_name: Optional[str] = None
    # Deliberately no recovery fields, and no email, here: UserOut is
    # returned by list_users, which would otherwise hand out every account's
    # recovery question and email address in one response. The reset page
    # reads a single question from /users/recovery-question; a user's own
    # email is read from /users/me (UserMeOut, below) - only ever their own.
    model_config = {"from_attributes": True}


class UserMeOut(UserOut):
    """Everything UserOut has, plus the things that are only ever safe to
    hand back to the account it belongs to: its own email and birthday."""
    email: Optional[str] = None
    # "MM-DD" - see models.User.birthday for why no year.
    birthday: Optional[str] = None
    # Optional - see models.User.birth_year.
    birth_year: Optional[int] = None
    # Opt-in nightly summary of yesterday's spending - see models.User.
    daily_summary: bool = False
    # Sports news notifications, by sport - see models.User.
    news_tennis: bool = True
    news_football: bool = True
    news_badminton: bool = True
    news_hockey: bool = True
    news_telecom: bool = True
    news_politics: bool = False
    show_drinks: bool = True
    # The drinks side of the app - see models.User.full_access.
    has_full_access: bool = False
    # The betting side of Sports - see models.User.bet_access.
    has_bet_access: bool = False
    # Water & alcohol - see models.User.health_access.
    has_health_access: bool = False
    # Pay and when it's credited - see models.User.
    monthly_salary: Optional[float] = None
    salary_day: Optional[str] = None


class LoginOut(UserMeOut):
    """A successful login, plus the token that proves it on later requests."""
    token: str


class SetRecovery(BaseModel):
    """Set or regenerate your security answer / passkey.

    Prove yourself with EITHER your current password OR your existing security
    answer — a passkey is stored hashed and can never be read back, so losing
    it must still be recoverable by someone who knows the other one.
    """
    question: str
    answer: str
    current_password: Optional[str] = None
    current_answer: Optional[str] = None

class ResetPassword(BaseModel):
    name: str
    answer: str
    new_password: str

class AdminReset(BaseModel):
    """Admins authenticate with their own recovery answer, not their password —
    a locked-out admin still needs to be able to help someone else."""
    admin_name: str
    admin_answer: str
    target_name: str
    new_password: str

class AdminIssueCode(BaseModel):
    """A logged-in admin mints a one-time code for another user, authorised by
    the admin's own 6-digit passkey."""
    admin_name: str
    admin_answer: str
    target_name: str

class RedeemCode(BaseModel):
    """The target user spends that code to set a new password and their own
    security question in one step."""
    name: str
    code: str
    new_password: str
    question: str
    answer: str

class AdminSetRecovery(BaseModel):
    """An admin sets (or replaces) the security question of another user."""
    admin_name: str
    admin_answer: str
    target_name: str
    question: str
    answer: str


class SetEmail(BaseModel):
    """Attach an email to your own account - the address a login code and
    every notification about your groups goes to."""
    email: str


class SetBirthday(BaseModel):
    """Your own birthday - day and month required, year optional (unlocks
    the "you turn X today" line in the birthday email; see models.User)."""
    birthday: str
    birth_year: Optional[int] = None


class SetDailySummary(BaseModel):
    enabled: bool


class SetNewsAlerts(BaseModel):
    sport: str          # "tennis" | "football" | "badminton" | "hockey" | "telecom" | "politics"
    enabled: bool


class SetSalary(BaseModel):
    monthly_salary: Optional[float] = None   # None clears it
    salary_day: Optional[str] = None         # "1".."31", "last", "last_working"


class RequestLoginCode(BaseModel):
    email: str


class VerifyLoginCode(BaseModel):
    email: str
    code: str


# ─── Member ──────────────────────────────────────────────────────────────────

class MemberBase(BaseModel):
    name: str

class MemberCreate(MemberBase):
    pass

class MemberOut(MemberBase):
    id: int
    group_id: int
    model_config = {"from_attributes": True}


# ─── Expense ─────────────────────────────────────────────────────────────────

class ExpenseBase(BaseModel):
    date: Optional[str] = None
    category: Optional[str] = None
    subcategory: Optional[str] = None   # within category - see spend_categories.TAXONOMY
    # JSON of what a receipt scan extracted - see models.Expense.receipt_json.
    receipt_json: Optional[str] = None
    title: Optional[str] = None
    amount: float
    paid_by: str
    participants: Optional[str] = None   # comma-separated; null = all members
    divider: int = 2
    individual_amount: Optional[float] = None
    split_json: Optional[str] = None   # JSON: {memberName: amount} for custom/gentleman splits
    guests: Optional[str] = None       # JSON: [{name, charge, amount}] - see models.Expense.guests
    payment_mode: Optional[str] = None  # cash / upi / credit_card / debit_card
    notes: Optional[str] = None
    # Who is logged in and entering this — not necessarily who paid, so the
    # activity feed can name the right person.
    recorded_by: Optional[str] = None
    # Optional "HH:MM" of the transaction; the coarse label is derived
    # server-side (ExpenseOut.time_bucket), never trusted from the client.
    txn_time: Optional[str] = None

    @field_validator("amount")
    @classmethod
    def amount_must_be_positive(cls, v: float) -> float:
        if v <= 0:
            raise ValueError("amount must be positive")
        return round(v, 2)

    @field_validator("txn_time")
    @classmethod
    def txn_time_must_be_hhmm(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v.strip() == "":
            return None
        v = v.strip()
        parts = v.split(":")
        if len(parts) != 2 or not all(p.isdigit() for p in parts) or not (
            0 <= int(parts[0]) < 24 and 0 <= int(parts[1]) < 60
        ):
            raise ValueError("txn_time must be HH:MM (24-hour)")
        return f"{int(parts[0]):02d}:{int(parts[1]):02d}"

class ExpenseCreate(ExpenseBase):
    group_id: int

class ExpensePartOut(BaseModel):
    label: Optional[str] = None
    category: str
    subcategory: Optional[str] = None
    amount: float
    basis: Optional[str] = None
    model_config = {"from_attributes": True}


class ExpenseOut(ExpenseBase):
    id: int
    group_id: int
    # "llm" / "pending" / "rules" / "import" / "user" - see models.Expense.
    category_source: Optional[str] = None
    # Category slices of a multi-item expense - see models.ExpensePart.
    parts: list[ExpensePartOut] = []
    time_bucket: Optional[str] = None
    settled_by: Optional[str] = None   # JSON array of names who settled
    created_at: Optional[datetime] = None
    model_config = {"from_attributes": True}


# ─── Group ───────────────────────────────────────────────────────────────────

class GroupBase(BaseModel):
    name: str
    description: Optional[str] = None
    emoji: str = "💰"
    is_historical: bool = False
    category: Optional[str] = None   # trip / outing / festival / personal / other

class GroupCreate(GroupBase):
    members: list[str]           # just names at creation time
    created_by: Optional[str] = None   # whose profile it was created from

class GroupOut(GroupBase):
    id: int
    created_at: Optional[datetime] = None
    members: list[MemberOut] = []
    expenses: list[ExpenseOut] = []
    model_config = {"from_attributes": True}

class GroupUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    emoji: Optional[str] = None
    is_historical: Optional[bool] = None
    category: Optional[str] = None
    members_add: list[str] = []
    members_remove: list[int] = []
    updated_by: Optional[str] = None

class GroupSummary(BaseModel):
    id: int
    name: str
    emoji: str
    is_historical: bool
    category: Optional[str] = None
    member_count: int
    expense_count: int
    total_amount: float
    member_names: list[str] = []
    created_at: Optional[datetime] = None
    # Date this group sits on in a timeline: its latest expense, else creation
    last_activity: Optional[str] = None
    model_config = {"from_attributes": True}


# ─── Settlement ───────────────────────────────────────────────────────────────

class BalanceEntry(BaseModel):
    member: str
    paid: float
    share: float
    net: float           # positive → is owed; negative → owes

class Transaction(BaseModel):
    from_member: str
    to_member: str
    amount: float

class PastPayment(BaseModel):
    from_member: str
    to_member: str
    settled_amount: float   # already paid
    total_owed: float       # original debt before any settling


# ─── Payment ──────────────────────────────────────────────────────────────────

class PaymentCreate(BaseModel):
    group_id: int
    from_member: str
    to_member: str
    amount: float
    date: Optional[str] = None
    note: Optional[str] = None
    # Whoever is logged in and doing the recording — not necessarily the payer,
    # so the activity feed can say who entered it.
    recorded_by: Optional[str] = None

    @field_validator("amount")
    @classmethod
    def amount_must_be_positive(cls, v: float) -> float:
        if v <= 0:
            raise ValueError("amount must be positive")
        return round(v, 2)


class PaymentAuto(BaseModel):
    """Same as PaymentCreate minus the group — the server picks it from the debt."""
    from_member: str
    to_member: str
    amount: float
    date: Optional[str] = None
    note: Optional[str] = None
    recorded_by: Optional[str] = None

    @field_validator("amount")
    @classmethod
    def amount_must_be_positive(cls, v: float) -> float:
        if v <= 0:
            raise ValueError("amount must be positive")
        return round(v, 2)


class PaymentOut(BaseModel):
    id: int
    group_id: int
    from_member: str
    to_member: str
    amount: float
    date: Optional[str] = None
    note: Optional[str] = None
    created_at: Optional[datetime] = None
    # One transfer spread over several groups (settle_up.settle): its pieces
    # share settlement_ref; the payer's pieces carry the whole transfer
    settlement_ref: Optional[str] = None
    settlement_amount: Optional[float] = None
    model_config = {"from_attributes": True}


class SettlementOut(BaseModel):
    group_id: int
    balances: list[BalanceEntry]
    transactions: list[Transaction]
    past_payments: list[PastPayment] = []
    payments: list[PaymentOut] = []


# ─── Activity ─────────────────────────────────────────────────────────────────

class ActivityOut(BaseModel):
    id: int
    kind: str = "group"            # "group" (Activity) or "notice" (models.Notice)
    url: Optional[str] = None
    group_id: Optional[int] = None
    group_name: Optional[str] = None
    actor: Optional[str] = None
    verb: str
    summary: Optional[str] = None
    created_at: Optional[datetime] = None
    unread: bool = False
    model_config = {"from_attributes": True}


# ─── Stats ───────────────────────────────────────────────────────────────────

class CategoryStat(BaseModel):
    category: str
    total: float

class MemberStat(BaseModel):
    member: str
    total_paid: float                    # what they've paid in the end - shares settled to them taken off, settled by them added
    paid_upfront: float | None = None    # the bills they paid at the till

class TimelineStat(BaseModel):
    date: str
    total: float

class GroupStats(BaseModel):
    group_id: int
    total: float
    by_category: list[CategoryStat]
    by_member: list[MemberStat]
    by_date: list[TimelineStat]

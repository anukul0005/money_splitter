import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from auth import create_token, current_user, require_admin
from database import get_db
from models import User, UpiId
from schemas import (
    UserSignup, UserLogin, UserOut, LoginOut, SetRecovery, ResetPassword,
    AdminReset, AdminSetRecovery, AdminIssueCode, RedeemCode,
    SetEmail, SetBirthday, RequestLoginCode, VerifyLoginCode, UserMeOut,
    SetDailySummary, SetNewsAlerts, SetSalary,
)
from emailer import send_login_code

# A VPA is "<handle>@<psp>" - letters/digits/.-_ on the left, letters only
# (ybl, oksbi, paytm...) on the right. Loose on purpose: NPCI doesn't
# publish one canonical regex, and rejecting a real UPI ID because it uses
# a character this didn't anticipate is worse than accepting a slightly too
# permissive one.
_UPI_RE = re.compile(r"^[a-zA-Z0-9.\-_]{2,255}@[a-zA-Z]{2,64}$")

router = APIRouter(prefix="/users", tags=["users"])

ADMIN_NAMES = {"anukul", "anubhav"}


def _hash(password: str, salt: str) -> str:
    return hashlib.sha256((salt + password).encode()).hexdigest()


def _norm_answer(answer: str) -> str:
    """Recovery answers are compared case- and whitespace-insensitively —
    "New Delhi " and "new delhi" are the same answer to a human."""
    return " ".join((answer or "").strip().lower().split())


def _set_password(user: User, new_password: str) -> None:
    user.salt = secrets.token_hex(16)
    user.password_hash = _hash(new_password, user.salt)


# Sign-up used to cap passwords at 6 characters; 4 is the floor every
# reset path already enforces, 64 just keeps a pasted novel out.
PASSWORD_MIN, PASSWORD_MAX = 4, 64


@router.post("/signup", response_model=UserOut, status_code=201)
def signup(payload: UserSignup, db: Session = Depends(get_db)):
    name = payload.name.strip()
    if not name or not payload.password:
        raise HTTPException(400, "Name and password are required")
    if not PASSWORD_MIN <= len(payload.password) <= PASSWORD_MAX:
        raise HTTPException(400, f"Password must be {PASSWORD_MIN}-{PASSWORD_MAX} characters")
    existing = db.query(User).filter(User.name.ilike(name)).first()
    if existing:
        raise HTTPException(409, "Username already taken")
    salt = secrets.token_hex(16)
    user = User(
        name=name,
        password_hash=_hash(payload.password, salt),
        salt=salt,
        is_admin=name.lower() in ADMIN_NAMES,
    )

    # Recovery question is optional here; without one the user needs an admin
    # to reset, which is exactly what the reset page tells them.
    answer = _norm_answer(payload.recovery_answer or "")
    question = (payload.recovery_question or "").strip()
    if question and len(answer) >= 3:
        user.recovery_salt = secrets.token_hex(16)
        user.recovery_answer_hash = _hash(answer, user.recovery_salt)
        user.recovery_question = question

    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@router.post("/login", response_model=LoginOut)
def login(payload: UserLogin, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.name.ilike(payload.name.strip())).first()
    if not user:
        raise HTTPException(401, "Incorrect username or password")
    if not secrets.compare_digest(user.password_hash, _hash(payload.password, user.salt)):
        raise HTTPException(401, "Incorrect username or password")
    return LoginOut(
        id=user.id, name=user.name, is_admin=user.is_admin, email=user.email,
        created_at=user.created_at, token=create_token(user), has_full_access=user.has_full_access, has_bet_access=user.has_bet_access, has_health_access=user.has_health_access,
    )


@router.get("/", response_model=list[UserOut])
def list_users(db: Session = Depends(get_db), _: User = Depends(current_user)):
    """Names only, and only for people already signed in — the group editor
    needs them to offer members to add."""
    return db.query(User).order_by(User.created_at).all()


@router.patch("/{user_id}/password", response_model=UserOut)
def change_password(user_id: int, payload: dict, db: Session = Depends(get_db),
                    caller: User = Depends(current_user)):
    if caller.id != user_id:
        raise HTTPException(403, "You can only change your own password")
    current = payload.get("current_password", "")
    new = payload.get("new_password", "")
    if not current or not new:
        raise HTTPException(400, "Both current and new password are required")
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(404, "User not found")
    if user.password_hash != _hash(current, user.salt):
        raise HTTPException(401, "Current password is incorrect")
    user.salt = secrets.token_hex(16)
    user.password_hash = _hash(new, user.salt)
    db.commit()
    db.refresh(user)
    return user


@router.patch("/{user_id}/recovery", response_model=UserOut)
def set_recovery(user_id: int, payload: SetRecovery, db: Session = Depends(get_db),
                 caller: User = Depends(current_user)):
    """Set, replace, or regenerate your security answer / 6-digit passkey.

    Authorised by your current password OR your existing security answer.
    Either is proof of identity, and offering both means a lost passkey is
    recoverable by someone who still knows their password, and vice versa.
    """
    if caller.id != user_id:
        raise HTTPException(403, "You can only change your own recovery settings")
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(404, "User not found")

    if payload.current_password:
        if user.password_hash != _hash(payload.current_password, user.salt):
            raise HTTPException(401, "Current password is incorrect")
    elif payload.current_answer:
        # Shares the reset lockout, so this isn't a softer way in
        _check_answer(user, payload.current_answer, db)
    else:
        raise HTTPException(400, "Enter your current password or your security answer")

    question = payload.question.strip()
    answer = _norm_answer(payload.answer)
    if not question:
        raise HTTPException(400, "Pick a security question")
    if len(answer) < 3:
        raise HTTPException(400, "Answer must be at least 3 characters")

    user.recovery_salt = secrets.token_hex(16)
    user.recovery_answer_hash = _hash(answer, user.recovery_salt)
    user.recovery_question = question
    user.reset_fail_count = 0
    user.reset_locked_until = None
    db.commit()
    db.refresh(user)
    return user


@router.get("/recovery-question", response_model=dict)
def get_recovery_question(name: str, db: Session = Depends(get_db)):
    """The question to show on the reset page, if this user has set one."""
    user = db.query(User).filter(User.name.ilike(name.strip())).first()
    if not user or not user.recovery_question or not user.recovery_answer_hash:
        return {"has_recovery": False, "question": None}
    return {"has_recovery": True, "question": user.recovery_question}


MAX_RESET_ATTEMPTS = 5
LOCKOUT_MINUTES = 15
GENERIC_ANSWER_ERROR = "That answer doesn't match our records."


def _check_answer(user: User | None, answer: str, db: Session) -> User:
    """Verify a recovery answer, counting failures so a 6-digit key can't be
    walked through by a script. Raises on any failure; returns the user on
    success. The error is identical for unknown user / no recovery / wrong
    answer, so this can't be used to enumerate accounts."""
    now = datetime.now(timezone.utc)

    if user and user.reset_locked_until is not None:
        locked_until = user.reset_locked_until
        if locked_until.tzinfo is None:
            locked_until = locked_until.replace(tzinfo=timezone.utc)
        if locked_until > now:
            mins = max(1, int((locked_until - now).total_seconds() // 60) + 1)
            raise HTTPException(429, f"Too many wrong attempts. Try again in {mins} minute(s).")

    if not user or not user.recovery_answer_hash or not user.recovery_salt:
        raise HTTPException(401, GENERIC_ANSWER_ERROR)

    expected = _hash(_norm_answer(answer), user.recovery_salt)
    if not secrets.compare_digest(user.recovery_answer_hash, expected):
        user.reset_fail_count = (user.reset_fail_count or 0) + 1
        if user.reset_fail_count >= MAX_RESET_ATTEMPTS:
            user.reset_locked_until = now + timedelta(minutes=LOCKOUT_MINUTES)
            user.reset_fail_count = 0
        db.commit()
        raise HTTPException(401, GENERIC_ANSWER_ERROR)

    # Clean slate on success
    user.reset_fail_count = 0
    user.reset_locked_until = None
    return user


def _require_admin(payload_name: str, answer: str, db: Session) -> User:
    admin = db.query(User).filter(User.name.ilike((payload_name or "").strip())).first()
    admin = _check_answer(admin, answer, db)
    if not (admin.is_admin or admin.name.lower() in ADMIN_NAMES):
        raise HTTPException(403, "Only admins can do that")
    return admin


@router.post("/reset-password", response_model=UserOut)
def reset_password(payload: ResetPassword, db: Session = Depends(get_db)):
    """Self-serve reset: the correct recovery answer buys a new password."""
    if len(payload.new_password or "") < 4:
        raise HTTPException(400, "New password must be at least 4 characters")

    user = db.query(User).filter(User.name.ilike(payload.name.strip())).first()
    user = _check_answer(user, payload.answer, db)

    _set_password(user, payload.new_password)
    db.commit()
    db.refresh(user)
    return user


@router.post("/admin-reset", response_model=UserOut)
def admin_reset_password(payload: AdminReset, db: Session = Depends(get_db)):
    """An admin sets a new password for someone else. The admin proves
    themselves with their own recovery key, so a locked-out admin can still
    help — which a password check would not allow."""
    _require_admin(payload.admin_name, payload.admin_answer, db)
    if len(payload.new_password or "") < 4:
        raise HTTPException(400, "New password must be at least 4 characters")

    target = db.query(User).filter(User.name.ilike(payload.target_name.strip())).first()
    if not target:
        raise HTTPException(404, f"No user named {payload.target_name}")

    _set_password(target, payload.new_password)
    db.commit()
    db.refresh(target)
    return target


CODE_TTL_HOURS = 24


@router.post("/admin-issue-code", response_model=dict)
def admin_issue_code(payload: AdminIssueCode, db: Session = Depends(get_db)):
    """Mint a one-time 6-digit code for another user.

    Authorised by the admin's own passkey. Returned exactly once — only the
    hash is stored, so it cannot be read back afterwards.
    """
    admin = _require_admin(payload.admin_name, payload.admin_answer, db)

    target_name = (payload.target_name or "").strip()
    if not target_name:
        raise HTTPException(400, "Pick who the code is for")
    if target_name.lower() == admin.name.lower():
        raise HTTPException(400, "Issue the code to someone else — use your own passkey to reset yourself")

    target = db.query(User).filter(User.name.ilike(target_name)).first()
    if not target:
        raise HTTPException(404, f"No user named {target_name}")

    code = str(secrets.randbelow(1000000)).zfill(6)
    expires = datetime.now(timezone.utc) + timedelta(hours=CODE_TTL_HOURS)
    target.otc_salt = secrets.token_hex(16)
    target.otc_hash = _hash(code, target.otc_salt)
    target.otc_expires_at = expires
    # A fresh code should not inherit an old lockout
    target.reset_fail_count = 0
    target.reset_locked_until = None
    db.commit()

    return {
        "target": target.name,
        "code": code,
        "expires_at": expires.isoformat(),
        "expires_in_hours": CODE_TTL_HOURS,
    }


# ── full access (see models.User.full_access) ─────────────────────────────
# Never named for what it unlocks: a person without it sees "full access"
# and nothing more.

class UnlockCode(BaseModel):
    code: str


@router.post("/admin-issue-access-code", response_model=dict)
def admin_issue_access_code(payload: AdminIssueCode, db: Session = Depends(get_db)):
    """Mint a one-time 6-digit code that gives `target_name` full access.
    Authorised by the admin's own passkey, like admin-issue-code; returned
    once, only its hash kept. Separate from the password-reset code, so
    issuing one never disturbs the other."""
    admin_issue = _require_admin(payload.admin_name, payload.admin_answer, db)
    target = db.query(User).filter(User.name.ilike((payload.target_name or "").strip())).first()
    if not target:
        raise HTTPException(404, f"No user named {payload.target_name}")
    if target.has_full_access:
        raise HTTPException(400, f"{target.name} already has full access")
    code = str(secrets.randbelow(1000000)).zfill(6)
    expires = datetime.now(timezone.utc) + timedelta(hours=CODE_TTL_HOURS)
    target.access_code_salt = secrets.token_hex(16)
    target.access_code_hash = _hash(code, target.access_code_salt)
    target.access_code_expires_at = expires
    db.commit()
    print(f"[access] {admin_issue.name} issued a full-access code for {target.name}")
    return {"target": target.name, "code": code, "expires_at": expires.isoformat(),
            "expires_in_hours": CODE_TTL_HOURS}


@router.post("/me/access-request", response_model=dict)
def request_full_access(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Tell the admins someone wants a full-access code (email and/or push,
    whichever each admin has)."""
    if caller.has_full_access:
        return {"ok": True, "already": True}
    from emailer import send_notice
    admins = db.query(User).filter(User.is_admin == True).all()  # noqa: E712
    for a in admins:
        try:
            send_notice(db, a.name, f"{caller.name} asked for full access",
                        [f"{caller.name} has asked for a full-access code.",
                         "Issue one from Admin → One-time codes, then send it to them."],
                        f"{caller.name} asked for a full-access code", url="/admin/codes",
                        button_label="Issue a code")
        except Exception as e:  # a missed notice mustn't fail the request
            print(f"[access] couldn't notify {a.name}: {e}")
    return {"ok": True, "notified": len(admins)}


@router.post("/me/unlock", response_model=UserMeOut)
def unlock_full_access(payload: UnlockCode, db: Session = Depends(get_db),
                       caller: User = Depends(current_user)):
    """Redeem an admin's full-access code. Burnt on success; wrong guesses
    count toward the same lockout as every other code."""
    now = datetime.now(timezone.utc)
    generic = "That code isn't valid. Ask an admin for a new one."
    if caller.reset_locked_until is not None:
        locked = caller.reset_locked_until
        if locked.tzinfo is None:
            locked = locked.replace(tzinfo=timezone.utc)
        if locked > now:
            mins = max(1, int((locked - now).total_seconds() // 60) + 1)
            raise HTTPException(429, f"Too many wrong attempts. Try again in {mins} minute(s).")
    if caller.has_full_access:
        return caller
    if not caller.access_code_hash or not caller.access_code_salt:
        raise HTTPException(401, generic)
    expires = caller.access_code_expires_at
    if expires is not None and expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    if expires is None or expires < now:
        raise HTTPException(401, "That code has expired. Ask an admin for a new one.")
    if not secrets.compare_digest(caller.access_code_hash,
                                  _hash((payload.code or "").strip(), caller.access_code_salt)):
        caller.reset_fail_count = (caller.reset_fail_count or 0) + 1
        if caller.reset_fail_count >= MAX_RESET_ATTEMPTS:
            caller.reset_locked_until = now + timedelta(minutes=LOCKOUT_MINUTES)
            caller.reset_fail_count = 0
        db.commit()
        raise HTTPException(401, generic)
    caller.full_access = True
    caller.access_code_hash = caller.access_code_salt = None
    caller.access_code_expires_at = None
    caller.reset_fail_count = 0
    db.commit()
    db.refresh(caller)
    return caller


@router.post("/redeem-code", response_model=UserOut)
def redeem_code(payload: RedeemCode, db: Session = Depends(get_db)):
    """Spend a one-time code: set a new password and your own security
    question. The code is cleared on success and cannot be reused."""
    if len(payload.new_password or "") < 4:
        raise HTTPException(400, "New password must be at least 4 characters")

    question = payload.question.strip()
    answer = _norm_answer(payload.answer)
    if not question:
        raise HTTPException(400, "Pick a security question")
    if len(answer) < 3:
        raise HTTPException(400, "Answer must be at least 3 characters")

    user = db.query(User).filter(User.name.ilike(payload.name.strip())).first()
    now = datetime.now(timezone.utc)
    generic = "That code isn't valid. Ask an admin for a new one."

    # Same lockout counter as the reset page, so codes can't be brute-forced
    if user and user.reset_locked_until is not None:
        locked = user.reset_locked_until
        if locked.tzinfo is None:
            locked = locked.replace(tzinfo=timezone.utc)
        if locked > now:
            mins = max(1, int((locked - now).total_seconds() // 60) + 1)
            raise HTTPException(429, f"Too many wrong attempts. Try again in {mins} minute(s).")

    if not user or not user.otc_hash or not user.otc_salt:
        raise HTTPException(401, generic)

    expires = user.otc_expires_at
    if expires is not None and expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    if expires is None or expires < now:
        raise HTTPException(401, "That code has expired. Ask an admin for a new one.")

    if not secrets.compare_digest(user.otc_hash, _hash((payload.code or "").strip(), user.otc_salt)):
        user.reset_fail_count = (user.reset_fail_count or 0) + 1
        if user.reset_fail_count >= MAX_RESET_ATTEMPTS:
            user.reset_locked_until = now + timedelta(minutes=LOCKOUT_MINUTES)
            user.reset_fail_count = 0
        db.commit()
        raise HTTPException(401, generic)

    _set_password(user, payload.new_password)
    user.recovery_salt = secrets.token_hex(16)
    user.recovery_answer_hash = _hash(answer, user.recovery_salt)
    user.recovery_question = question
    # Burn the code
    user.otc_hash = None
    user.otc_salt = None
    user.otc_expires_at = None
    user.reset_fail_count = 0
    user.reset_locked_until = None
    db.commit()
    db.refresh(user)
    return user


@router.post("/admin-set-recovery", response_model=UserOut)
def admin_set_recovery(payload: AdminSetRecovery, db: Session = Depends(get_db)):
    """An admin creates or replaces another user's security question."""
    _require_admin(payload.admin_name, payload.admin_answer, db)

    question = payload.question.strip()
    answer = _norm_answer(payload.answer)
    if not question:
        raise HTTPException(400, "Pick a security question")
    if len(answer) < 3:
        raise HTTPException(400, "Answer must be at least 3 characters")

    target = db.query(User).filter(User.name.ilike(payload.target_name.strip())).first()
    if not target:
        raise HTTPException(404, f"No user named {payload.target_name}")

    target.recovery_salt = secrets.token_hex(16)
    target.recovery_answer_hash = _hash(answer, target.recovery_salt)
    target.recovery_question = question
    target.reset_fail_count = 0
    target.reset_locked_until = None
    db.commit()
    db.refresh(target)
    return target


def _valid_email(email: str) -> bool:
    email = (email or "").strip()
    if "@" not in email:
        return False
    local, _, domain = email.partition("@")
    return bool(local) and "." in domain and not domain.startswith(".")


@router.get("/me", response_model=UserMeOut)
def get_me(caller: User = Depends(current_user)):
    """The signed-in caller's own record, email included - the one place
    that's safe to read it back from, since list_users (everyone else's
    names) deliberately never includes it."""
    return caller


class SetFullName(BaseModel):
    full_name: str = ""


@router.post("/me/full-name", response_model=UserMeOut)
def set_full_name(payload: SetFullName, db: Session = Depends(get_db),
                  caller: User = Depends(current_user)):
    """Set (or, with an empty string, clear) the caller's full name - shown
    on their home page; the username they log in with doesn't change."""
    full = " ".join((payload.full_name or "").split())
    if len(full) > 60:
        raise HTTPException(400, "Keep it under 60 characters")
    caller.full_name = full or None
    db.commit()
    db.refresh(caller)
    return caller


@router.post("/me/email", response_model=UserMeOut)
def set_my_email(payload: SetEmail, db: Session = Depends(get_db),
                 caller: User = Depends(current_user)):
    """Attach (or replace) the email your login code and every notification
    about your groups goes to. Self-service only — nobody sets this for you,
    since a wrong address would mean a login code goes to somebody else."""
    email = payload.email.strip().lower()
    if not _valid_email(email):
        raise HTTPException(400, "That doesn't look like an email address")

    taken = db.query(User).filter(User.email.ilike(email), User.id != caller.id).first()
    if taken:
        raise HTTPException(409, "That email is already attached to another account")

    caller.email = email
    db.commit()
    db.refresh(caller)
    return caller


def _valid_birthday(value: str) -> bool:
    """"MM-DD", a real month and a real day of it - no year, see
    models.User.birthday for why."""
    import calendar
    import re
    m = re.match(r"^(\d{2})-(\d{2})$", value or "")
    if not m:
        return False
    month, day = int(m.group(1)), int(m.group(2))
    if not (1 <= month <= 12):
        return False
    # 2000 is a leap year, so Feb 29 still validates here - someone born on
    # it shouldn't be told their own birthday is invalid.
    return 1 <= day <= calendar.monthrange(2000, month)[1]


@router.post("/me/birthday", response_model=UserMeOut)
def set_my_birthday(payload: SetBirthday, db: Session = Depends(get_db),
                    caller: User = Depends(current_user)):
    """Set (or change) your own birthday - self-service, same reasoning as
    the email endpoint above: only the account holder should be the one
    saying when their birthday actually is."""
    birthday = (payload.birthday or "").strip()
    if not _valid_birthday(birthday):
        raise HTTPException(400, "Give a real month and day, as MM-DD")

    if payload.birth_year is not None:
        import datetime
        if not (1900 <= payload.birth_year <= datetime.date.today().year):
            raise HTTPException(400, "That birth year doesn't look real")
        caller.birth_year = payload.birth_year

    caller.birthday = birthday
    db.commit()
    db.refresh(caller)
    return caller


@router.post("/me/daily-summary", response_model=UserMeOut)
def set_my_daily_summary(payload: SetDailySummary, db: Session = Depends(get_db),
                         caller: User = Depends(current_user)):
    """Turn the nightly "yesterday's spending" email/push on or off - your
    own account only, like the settings above."""
    caller.daily_summary = payload.enabled
    db.commit()
    db.refresh(caller)
    return caller


@router.post("/me/news-alerts", response_model=UserMeOut)
def set_my_news_alerts(payload: SetNewsAlerts, db: Session = Depends(get_db),
                       caller: User = Depends(current_user)):
    """Turn a sport's news notifications on or off (tennis_news) - badminton
    for anyone, tennis and football for the sports-section people."""
    import tennis_news
    if payload.sport not in tennis_news.sports_for(caller):
        raise HTTPException(400, "No such news alerts")
    setattr(caller, f"news_{payload.sport}", payload.enabled)
    db.commit()
    db.refresh(caller)
    return caller


# ── who sees the drinks side: an admin picks, user by user ─────────────────
# The drinks side (Recommend's Drinks, the party forecast) is full_access -
# the same switch an admin's one-time code turns on; here an admin flips it
# directly for anyone. Admins always have it.

def _admin(caller: User) -> None:
    if not (caller.is_admin or caller.name.lower() in ADMIN_NAMES):
        raise HTTPException(403, "Only an admin can change this")


@router.get("/admin/new-members", response_model=list)
def new_members(limit: int = 10, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Admin only: the latest people to join the app, newest first - when
    they joined, how many groups they're in, and when they last did anything
    (the activity feed)."""
    _admin(caller)
    from sqlalchemy import func
    from models import Activity, Member
    rows = db.query(User).order_by(User.created_at.desc().nullslast(), User.id.desc()).limit(max(1, min(limit, 50))).all()
    names = [u.name.lower() for u in rows]
    groups = dict(db.query(func.lower(Member.name), func.count(func.distinct(Member.group_id)))
                  .filter(func.lower(Member.name).in_(names)).group_by(func.lower(Member.name)).all())
    seen = dict(db.query(func.lower(Activity.actor), func.max(Activity.created_at))
                .filter(func.lower(Activity.actor).in_(names)).group_by(func.lower(Activity.actor)).all())
    return [{"name": u.name, "full_name": u.full_name, "joined": u.created_at,
             "groups": groups.get(u.name.lower(), 0), "last_active": seen.get(u.name.lower())} for u in rows]


@router.get("/admin/drinks-access", response_model=list)
def drinks_access(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    _admin(caller)
    rows = db.query(User).order_by(User.name).all()
    return [{"name": u.name, "full_name": u.full_name, "admin": bool(u.is_admin or u.name.lower() in ADMIN_NAMES),
             "on": bool(u.has_full_access or u.name.lower() in ADMIN_NAMES)} for u in rows]


class SetDrinksAccess(BaseModel):
    name: str
    enabled: bool


@router.post("/admin/drinks-access", response_model=dict)
def set_drinks_access(payload: SetDrinksAccess, db: Session = Depends(get_db),
                      caller: User = Depends(current_user)):
    _admin(caller)
    target = db.query(User).filter(User.name.ilike((payload.name or "").strip())).first()
    if not target:
        raise HTTPException(404, f"No user named {payload.name}")
    if target.is_admin or target.name.lower() in ADMIN_NAMES:
        raise HTTPException(400, "Admins always see Drinks")
    target.full_access = payload.enabled
    db.commit()
    print(f"[access] {caller.name} turned Drinks {'on' if payload.enabled else 'off'} for {target.name}")
    return {"name": target.name, "on": payload.enabled}


# ── who sees the betting side of Sports: an admin picks, user by user ──────
@router.get("/admin/bet-access", response_model=list)
def bet_access(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    _admin(caller)
    rows = db.query(User).order_by(User.name).all()
    return [{"name": u.name, "full_name": u.full_name, "admin": bool(u.is_admin or u.name.lower() in ADMIN_NAMES),
             "on": u.has_bet_access} for u in rows]


@router.post("/admin/bet-access", response_model=dict)
def set_bet_access(payload: SetDrinksAccess, db: Session = Depends(get_db),
                   caller: User = Depends(current_user)):
    _admin(caller)
    target = db.query(User).filter(User.name.ilike((payload.name or "").strip())).first()
    if not target:
        raise HTTPException(404, f"No user named {payload.name}")
    if target.is_admin or target.name.lower() in ADMIN_NAMES:
        raise HTTPException(400, "Admins always have betting")
    target.bet_access = payload.enabled
    db.commit()
    print(f"[access] {caller.name} turned betting {'on' if payload.enabled else 'off'} for {target.name}")
    return {"name": target.name, "on": payload.enabled}


# ── who sees Water & alcohol: an admin picks, user by user ─────────────────
@router.get("/admin/health-access", response_model=list)
def health_access(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    _admin(caller)
    rows = db.query(User).order_by(User.name).all()
    return [{"name": u.name, "full_name": u.full_name, "admin": bool(u.is_admin or u.name.lower() in ADMIN_NAMES),
             "on": u.has_health_access} for u in rows]


@router.post("/admin/health-access", response_model=dict)
def set_health_access(payload: SetDrinksAccess, db: Session = Depends(get_db),
                      caller: User = Depends(current_user)):
    _admin(caller)
    target = db.query(User).filter(User.name.ilike((payload.name or "").strip())).first()
    if not target:
        raise HTTPException(404, f"No user named {payload.name}")
    if target.is_admin or target.name.lower() in ADMIN_NAMES:
        raise HTTPException(400, "Admins always have Water & alcohol")
    target.health_access = payload.enabled
    db.commit()
    print(f"[access] {caller.name} turned Water & alcohol {'on' if payload.enabled else 'off'} for {target.name}")
    return {"name": target.name, "on": payload.enabled}


@router.post("/me/salary", response_model=UserMeOut)
def set_my_salary(payload: SetSalary, db: Session = Depends(get_db),
                  caller: User = Depends(current_user)):
    """Your monthly pay and the day it's credited - your own account only."""
    day = (payload.salary_day or "").strip() or None
    if day and day not in ("last", "last_working") and not (day.isdigit() and 1 <= int(day) <= 31):
        raise HTTPException(400, "Pick a day from 1 to 31, the last day, or the last working day")
    if payload.monthly_salary is not None and not (0 < payload.monthly_salary < 1e8):
        raise HTTPException(400, "That salary doesn't look right")
    caller.monthly_salary = payload.monthly_salary
    caller.salary_day = day
    db.commit()
    db.refresh(caller)
    return caller


class AddUpiId(BaseModel):
    upi_id: str
    label: str | None = None


@router.get("/me/upi", response_model=list[dict])
def list_my_upi_ids(db: Session = Depends(get_db), caller: User = Depends(current_user)):
    rows = db.query(UpiId).filter(UpiId.user_id == caller.id).order_by(UpiId.created_at).all()
    return [{"id": r.id, "upi_id": r.upi_id, "label": r.label} for r in rows]


@router.post("/me/upi", response_model=dict, status_code=201)
def add_my_upi_id(payload: AddUpiId, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Self-service only, same reasoning as email/birthday above - a UPI ID
    is where money you're owed actually lands, so only the account holder
    adds their own."""
    vpa = payload.upi_id.strip()
    if not _UPI_RE.match(vpa):
        raise HTTPException(400, "That doesn't look like a UPI ID (should be like name@bank)")

    existing = db.query(UpiId).filter(UpiId.user_id == caller.id, UpiId.upi_id.ilike(vpa)).first()
    if existing:
        raise HTTPException(409, "You've already added that UPI ID")

    row = UpiId(user_id=caller.id, upi_id=vpa, label=(payload.label or "").strip() or None)
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id, "upi_id": row.upi_id, "label": row.label}


@router.delete("/me/upi/{upi_row_id}", status_code=204)
def delete_my_upi_id(upi_row_id: int, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    row = db.query(UpiId).filter(UpiId.id == upi_row_id, UpiId.user_id == caller.id).first()
    if row:
        db.delete(row)
        db.commit()


@router.get("/{name}/upi", response_model=list[dict])
def list_upi_ids_for(name: str, db: Session = Depends(get_db), caller: User = Depends(current_user)):
    """Anyone signed in can look up anyone else's saved UPI IDs - the whole
    point of a UPI ID is that it's handed out to be paid, same as it would
    be read off a QR code taped to a shop counter. Used to build a "pay
    them" button/QR for someone you owe, not to protect anything."""
    target = db.query(User).filter(User.name.ilike(name.strip())).first()
    if not target:
        raise HTTPException(404, "No such user")
    rows = db.query(UpiId).filter(UpiId.user_id == target.id).order_by(UpiId.created_at).all()
    return [{"id": r.id, "upi_id": r.upi_id, "label": r.label} for r in rows]


@router.get("/email-diagnostics", response_model=dict)
def email_diagnostics(caller: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Why email isn't arriving, answered from the running server.

    Every send path deliberately swallows its exception so a broken mailbox
    can't fail the request that triggered it - which also means the real
    reason only ever reached a log line on the host. This reports the same
    facts over the API: what the process actually has for config, whether
    Gmail is reachable from there, and which accounts even have an address
    for a notification to go to.
    """
    import socket as _socket

    from database import get_settings
    from emailer import _ipv4_only, credentials

    settings = get_settings()
    sender, password = credentials()
    raw_password = settings.smtp_app_password or ""
    raw_brevo = settings.brevo_api_key or ""
    brevo_key = raw_brevo.strip()

    dns = {}
    for family, label in ((_socket.AF_INET, "ipv4"), (_socket.AF_INET6, "ipv6")):
        try:
            dns[label] = sorted({r[4][0] for r in _socket.getaddrinfo("smtp.gmail.com", 465, family)})
        except Exception as e:
            dns[label] = f"{type(e).__name__}: {e}"

    # 465 and 587 are the ports Gmail actually offers, and both time out on
    # Render - the host drops outbound SMTP rather than refusing it. 2525 is
    # here as the interesting case: it is not a standard SMTP port, so hosts
    # that block SMTP by port number sometimes leave it open, and several
    # relays (Brevo, SendGrid, Mailgun) listen on it for exactly that reason.
    # Gmail does not, so this probe points at Brevo - an "open" here means
    # SMTP is still viable from this host via a relay, and a timeout means
    # the block is broad and only an HTTPS-based email API will work.
    # Probed through the same IPv4-only patch the real send uses. Without it
    # these connect over IPv6 and fail with "[Errno 101] Network is
    # unreachable" on a host with no IPv6 route - which says nothing about
    # whether the port is blocked, and is a different failure from the
    # timeout an actual send hits. A diagnostic that does not reproduce the
    # thing it is diagnosing is worse than none.
    reachable = {}
    for host, port in (("smtp.gmail.com", 465), ("smtp.gmail.com", 587),
                       ("smtp-relay.brevo.com", 2525)):
        try:
            with _ipv4_only():
                with _socket.create_connection((host, port), timeout=8):
                    reachable[f"{host}:{port}"] = "open"
        except Exception as e:
            reachable[f"{host}:{port}"] = f"{type(e).__name__}: {e}"

    users = db.query(User).all()
    return {
        "config": {
            "smtp_sender": sender or None,
            "smtp_app_password_set": bool(password),
            "smtp_app_password_length": len(password),
            "smtp_app_password_had_spaces": raw_password != raw_password.replace(" ", ""),
            # Enough to tell a wrong credential from a missing one without
            # printing the key itself. Brevo's v3 API keys start "xkeysib-";
            # the SMTP relay password shown on the same dashboard page does
            # not, and pasting that one instead is answered with the same
            # "Key not found" as a deleted key, which is why the prefix is
            # worth showing.
            "brevo_api_key_set": bool(brevo_key),
            "brevo_api_key_length": len(brevo_key),
            "brevo_api_key_prefix": brevo_key[:8] or None,
            "brevo_api_key_had_whitespace": raw_brevo != raw_brevo.strip(),
            "frontend_url": settings.frontend_url,
            # Every notification links back to the app through this. It
            # defaults to localhost, which is correct on a laptop and useless
            # in a deployed one - the link arrives in someone's inbox and
            # opens nothing. Nothing else fails when it is wrong, so it needs
            # saying out loud rather than being left to notice.
            "frontend_url_looks_local": (
                "localhost" in settings.frontend_url
                or "127.0.0.1" in settings.frontend_url
            ),
        },
        "dns_smtp_gmail_com": dns,
        "tcp_reachable": reachable,
        "accounts": {
            "total": len(users),
            "with_email": sum(1 for u in users if u.email),
            "without_email": sorted(u.name for u in users if not u.email),
        },
        "note": (
            "smtp_app_password_length should be 16. If tcp_reachable shows "
            "both ports blocked, the host is blocking outbound SMTP and no "
            "config change here will help - switch to an HTTP email API. "
            "POST to this same path with {\"to\": \"you@example.com\"} to "
            "attempt a real send and see the exact error."
        ),
    }


@router.post("/email-diagnostics", response_model=dict)
def email_diagnostics_send(payload: dict, caller: User = Depends(require_admin)):
    """Attempt one real send and report what happened, verbatim."""
    from emailer import deliver

    to = (payload.get("to") or caller.email or "").strip()
    if not to:
        raise HTTPException(400, "Pass {\"to\": \"someone@example.com\"} - your account has no email set.")
    try:
        transport = deliver(
            to,
            "Settle email test",
            "If you're reading this, the server can send mail. "
            "Login codes and group notifications will arrive the same way.",
        )
    except Exception as e:
        return {"sent": False, "to": to, "error": f"{type(e).__name__}: {e}"}
    return {"sent": True, "to": to, "transport": transport}


LOGIN_CODE_TTL_MINUTES = 10


@router.post("/email-code", response_model=dict)
def request_login_code(payload: RequestLoginCode, db: Session = Depends(get_db)):
    """Email a 6-digit code that logs you in, no password needed.

    Responds the same way whether or not the email is on file — a different
    message for "no such account" would let anyone check who has signed up
    just by trying addresses.
    """
    generic = {"sent": True, "message": "If that email is on an account, a code is on its way."}
    email = (payload.email or "").strip().lower()
    if not email:
        return generic

    user = db.query(User).filter(User.email.ilike(email)).first()
    if not user:
        return generic

    code = str(secrets.randbelow(1000000)).zfill(6)
    user.login_code_salt = secrets.token_hex(16)
    user.login_code_hash = _hash(code, user.login_code_salt)
    user.login_code_expires_at = datetime.now(timezone.utc) + timedelta(minutes=LOGIN_CODE_TTL_MINUTES)
    # A fresh code should not inherit an old lockout from a mistyped password
    # or a previous code that was never used.
    user.reset_fail_count = 0
    user.reset_locked_until = None
    db.commit()

    try:
        send_login_code(user.email, code)
    except Exception as e:
        print(f"[email] login code send failed: {e}")

    return generic


@router.post("/email-code/verify", response_model=LoginOut)
def verify_login_code(payload: VerifyLoginCode, db: Session = Depends(get_db)):
    """Spend a login code for a session token — the same lockout counter the
    password-reset flow uses, so this can't be brute-forced any more than
    that already refuses to allow."""
    email = (payload.email or "").strip().lower()
    generic = "That code isn't valid or has expired. Request a new one."
    now = datetime.now(timezone.utc)

    user = db.query(User).filter(User.email.ilike(email)).first()

    if user and user.reset_locked_until is not None:
        locked = user.reset_locked_until
        if locked.tzinfo is None:
            locked = locked.replace(tzinfo=timezone.utc)
        if locked > now:
            mins = max(1, int((locked - now).total_seconds() // 60) + 1)
            raise HTTPException(429, f"Too many wrong attempts. Try again in {mins} minute(s).")

    if not user or not user.login_code_hash or not user.login_code_salt:
        raise HTTPException(401, generic)

    expires = user.login_code_expires_at
    if expires is not None and expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    if expires is None or expires < now:
        raise HTTPException(401, generic)

    if not secrets.compare_digest(user.login_code_hash, _hash((payload.code or "").strip(), user.login_code_salt)):
        user.reset_fail_count = (user.reset_fail_count or 0) + 1
        if user.reset_fail_count >= MAX_RESET_ATTEMPTS:
            user.reset_locked_until = now + timedelta(minutes=LOCKOUT_MINUTES)
            user.reset_fail_count = 0
        db.commit()
        raise HTTPException(401, generic)

    # Burn the code - one login per code, same as the admin-issued kind.
    user.login_code_hash = None
    user.login_code_salt = None
    user.login_code_expires_at = None
    user.reset_fail_count = 0
    user.reset_locked_until = None
    db.commit()

    return LoginOut(
        id=user.id, name=user.name, is_admin=user.is_admin, email=user.email,
        created_at=user.created_at, token=create_token(user), has_full_access=user.has_full_access, has_bet_access=user.has_bet_access, has_health_access=user.has_health_access,
    )


@router.delete("/{user_id}", status_code=204)
def delete_user(user_id: int, db: Session = Depends(get_db),
                _: User = Depends(require_admin)):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(404, "User not found")
    db.delete(user)
    db.commit()

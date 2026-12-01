"""The daily jobs behind loans and recurring bills (see routers/cron.py).

1. Recurring bills: on a bill's day of the month, each member other than
   the payer is charged an equal share and told about it. Keyed on the
   month, not the exact day - a bill whose day has passed without being
   billed (the pinger was down that day) is caught up on the next run, and
   `last_billed` makes a repeated ping the same day a no-op.
2. Loan reminders: the borrower is reminded 3 days before the due date, on
   it, and then on the same day of every month while it's still unpaid.
"""
from __future__ import annotations

from datetime import date, timedelta

from emailer import breakdown_table, send_notice
from loan_calc import outstanding
from models import Loan, RecurringBill, RecurringCharge


def run_bills(db, today: date) -> dict:
    period = today.strftime("%Y-%m")
    billed, failed = [], []
    for bill in db.query(RecurringBill).filter(RecurringBill.active == True).all():  # noqa: E712
        if bill.last_billed == period or today.day < bill.day_of_month:
            continue
        try:
            members = [m for m in bill.members.split(",") if m]
            share = round(bill.amount / len(members), 2)
            debtors = [m for m in members if m.lower() != bill.payer.lower()]
            for m in debtors:
                db.add(RecurringCharge(bill_id=bill.id, period=period, member=m, share=share))
            bill.last_billed = period
            db.commit()
            billed.append(bill.title)
            for m in debtors:
                send_notice(
                    db, m, f"{bill.title}: ₹{share:,.2f} due to {bill.payer}",
                    [f"Your share of {bill.title} for this month is ₹{share:,.2f} "
                     f"(₹{bill.amount:,.2f} split {len(members)} ways). "
                     f"Please pay {bill.payer}."],
                    f"Your share of {bill.title}: ₹{share:,.2f} to {bill.payer}",
                )
            # Tell the payer it was billed too, not just the debtors - otherwise
            # the only place this shows up for them is opening the app.
            if debtors:
                send_notice(
                    db, bill.payer, f"{bill.title}: billed {', '.join(debtors)} ₹{share:,.2f} each",
                    [f"This month's {bill.title} (₹{bill.amount:,.2f}) was split {len(members)} ways. "
                     f"{', '.join(debtors)} now owe you ₹{share:,.2f} each."],
                    f"{bill.title}: {', '.join(debtors)} now owe you ₹{share:,.2f} each",
                )
        except Exception as e:  # pragma: no cover - one bad bill must not sink the run
            db.rollback()
            failed.append(f"{bill.title}: {e}")
    return {"bills_charged": billed, "bills_failed": failed}


def _is_reminder_day(due: date, today: date) -> bool:
    if today == due - timedelta(days=3) or today == due:
        return True
    return today > due and today.day == min(due.day, 28)


def _dues(loan, owed: dict) -> list[tuple[date, float]]:
    """What's owed on a loan and when: each open EMI with what's left of it,
    or the whole of what's left by the loan's one due date."""
    if owed["installments"]:
        return [(date.fromisoformat(i["date"]), i["balance"]) for i in owed["installments"] if i["balance"] > 0.01]
    d = owed["next_due_date"] or loan.due_date
    return [(date.fromisoformat(d), owed["total_due"])] if d else []


def _inr(n: float) -> str:
    """₹1,42,953.14 - Indian grouping, paise only when there are any."""
    neg = n < 0
    n = abs(round(n, 2))
    whole, paise = int(n), round((n - int(n)) * 100)
    s = str(whole)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups) + "," + tail
    return f"{'-' if neg else ''}₹{s}" + (f".{paise:02d}" if paise else "")


def _rows(loan, owed: dict, by: date, today: date) -> list[dict]:
    """A loan's lines in a reminder's breakdown: each EMI due by `by` (which
    one of how many, and what's left after), or the loan's one amount (lent
    when, paid so far, interest)."""
    note = (loan.note or "").split(" · ")
    what = note[0].strip().lstrip("#").strip() or f"Loan of {_inr(float(loan.principal))}"
    rest = " · ".join(x.strip() for x in note[1:3] if x.strip())
    fmt = lambda d: d.strftime("%d %b %Y")
    insts = owed["installments"]
    if insts:
        n = len(insts)
        out = []
        upto = [(k, i) for k, i in enumerate(insts) if i["balance"] > 0.01 and date.fromisoformat(i["date"]) <= by]
        later = round(sum(i["balance"] for i in insts if i["balance"] > 0.01 and date.fromisoformat(i["date"]) > by), 2)
        later_n = sum(1 for i in insts if i["balance"] > 0.01 and date.fromisoformat(i["date"]) > by)
        for j, (k, i) in enumerate(upto):
            d = date.fromisoformat(i["date"])
            part = f" (₹{i['amount'] - i['balance']:,.0f} of it paid)" if i["amount"] - i["balance"] > 0.5 else ""
            sub = [f"EMI {k + 1} of {n}{part}"]
            if rest:
                sub.append(rest)
            if j == len(upto) - 1 and later_n:
                sub.append(f"{later_n} more EMI{'s' if later_n > 1 else ''} after this, {_inr(later)} in all")
            out.append({"what": what, "sub": " · ".join(sub), "when": ("Overdue since " if d < today else "") + fmt(d),
                        "late": d < today, "amount": _inr(i["balance"]), "later": later if j == len(upto) - 1 else 0})
        return out
    d = date.fromisoformat(owed["next_due_date"] or loan.due_date)
    paid = float(loan.principal) - owed["principal_remaining"]
    sub = [f"Lent {_inr(float(loan.principal))}" + (f" on {fmt(date.fromisoformat(loan.start_date))}" if loan.start_date else "")]
    if paid > 0.5:
        sub.append(f"{_inr(paid)} paid so far")
    if owed["interest"] > 0.01:
        sub.append(f"includes {_inr(owed['interest'])} interest")
    if rest:
        sub.append(rest)
    return [{"what": what, "sub": " · ".join(sub), "when": ("Overdue since " if d < today else "") + fmt(d),
             "late": d < today, "amount": _inr(owed["total_due"]), "later": 0}]


def run_loan_reminders(db, today: date) -> dict:
    """One reminder per borrower and lender, not one per loan: on a reminder
    day of any of their loans, everything due by that date - every loan and
    EMI instalment then, anything overdue included - added up."""
    iso = today.isoformat()
    reminded, failed = [], []
    pairs: dict[tuple[str, str], list] = {}
    for loan in db.query(Loan).all():
        owed = outstanding(loan, today)
        if owed["total_due"] <= 0.01:
            continue
        dues = _dues(loan, owed)
        if dues:
            pairs.setdefault((loan.borrower.lower(), loan.lender.lower()), []).append((loan, owed, dues))
    for items in pairs.values():
        # loans whose own next date makes today a reminder day
        due_now = [min(d for d, _ in dues) for loan, _, dues in items
                   if loan.last_reminded != iso and _is_reminder_day(min(d for d, _ in dues), today)]
        if not due_now:
            continue
        by = max(due_now)
        parts = [(loan, sum(a for d, a in dues if d <= by), min(d for d, _ in dues)) for loan, _, dues in items]
        parts = [(loan, round(a, 2), first) for loan, a, first in parts if a > 0.01]
        owed_of = {loan.id: owed for loan, owed, _ in items}
        total = round(sum(a for _, a, _ in parts), 2)
        loan0 = parts[0][0]
        try:
            first = min(f for _, _, f in parts)
            if first < today:
                when = f"due by {by.strftime('%d %b %Y')} - some of it overdue since {first.strftime('%d %b %Y')}"
            elif by == today:
                when = "due today"
            else:
                when = f"due by {by.strftime('%d %b %Y')}"
            lines = [f"You owe {loan0.lender} {_inr(total)}, {when}. Here's what it's made of:"]
            rows = []
            for loan, _, _ in parts:
                rows += _rows(loan, owed_of[loan.id], by, today)
            interest = [loan for loan, _, _ in parts if loan.has_interest]
            after = []
            later = sum(r["later"] for r in rows)
            if later > 0.01:
                after.append(f"After this, {_inr(later)} more comes due in later EMIs.")
            if interest:
                after.append("Pay by the due date and no interest is charged; after it, interest is added.")
            text = "\n".join(f"- {r['what']}: {r['amount']}, {r['when']}" + (f" ({r['sub']})" if r.get("sub") else "")
                             for r in rows) + f"\nTotal due: {_inr(total)}"
            from html import escape
            send_notice(
                db, loan0.borrower, f"Reminder: {_inr(total)} owed to {loan0.lender} {when}",
                lines, f"You owe {loan0.lender} {_inr(total)} ({when})",
                extra_html=breakdown_table(rows, _inr(total)) + "".join(
                    f'<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#64748b;">{escape(a)}</p>' for a in after),
                extra_text=text + "".join(f"\n\n{a}" for a in after),
            )
            for loan, _, _ in parts:
                loan.last_reminded = iso
            db.commit()
            reminded.append(f"{loan0.borrower}->{loan0.lender}")
        except Exception as e:  # pragma: no cover
            db.rollback()
            failed.append(f"loans {[l.id for l, _, _ in parts]}: {e}")
    return {"loan_reminders_sent": reminded, "loan_reminders_failed": failed}

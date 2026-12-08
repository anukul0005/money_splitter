"""One-time fixes to live data, each run once at startup (a JobRun row by
name marks it done) and only with the owner's OK.
"""
from __future__ import annotations

import json

OVERPAY_JOB = "overpay-to-loan-v2"   # v1 matched usernames only, and found nothing


def overpay_to_loan() -> dict:
    """Anjali's ₹10,000 to Anukul on 8 Dec 2026 was more than everything
    owed between them, recorded before an overpayment became a loan
    (settle_up.settle): the extra sat as credit in a group. Taken back and
    recorded again exactly as it was - same people, amount, date and note -
    so the extra is a loan Anukul owes, due at once. Does nothing unless
    exactly one such payment is found."""
    import settle_up
    from database import get_session_factory
    from models import JobRun, Loan, Payment, User
    db = get_session_factory()()
    out: dict = {"done": False}
    try:
        if db.get(JobRun, OVERPAY_JOB):
            return out
        from sqlalchemy import or_

        def names(first: str) -> list[str]:
            """Usernames for someone called `first` - by username or by the
            full name in their profile ("Anjali" may sign in as anything)."""
            us = db.query(User).filter(or_(User.name.ilike(f"{first}%"), User.full_name.ilike(f"{first}%"))).all()
            return [u.name for u in us] or [first]

        frm_names, to_names = names("anjali"), names("anukul")
        cands = [p for p in db.query(Payment).filter(Payment.date.like("2026-12-0%")).all()
                 if any(p.from_member.strip().lower() == n.lower() for n in frm_names)
                 and any(p.to_member.strip().lower() == n.lower() for n in to_names)]
        rows = [p for p in cands if (p.date or "").startswith("2026-12-08")
                and abs((p.settlement_amount if p.settlement_amount is not None else p.amount) - 10000) < 0.5]
        caller = db.query(User).filter(User.name.in_(to_names)).first()             or db.query(User).filter(User.name.ilike(to_names[0])).first()
        out["seen"] = {"from": frm_names, "to": to_names,
                       "early_dec": [{"date": p.date, "amount": p.amount, "of": p.settlement_amount,
                                      "ref": bool(p.settlement_ref)} for p in cands]}
        if len(rows) != 1 or caller is None:
            out["why"] = f"{len(rows)} matching payments, caller {'found' if caller else 'missing'} - left alone"
        else:
            p = rows[0]
            frm, to, when, note, ref = p.from_member, p.to_member, (p.date or "")[:10], p.note, p.settlement_ref
            if ref:
                settle_up.undo(db, ref)
            else:
                db.delete(p)
            db.flush()
            lead = settle_up.settle(db, caller, frm, to, 10000.0, when, note)
            made = db.query(Loan).filter(Loan.settlement_ref == lead.settlement_ref).all()
            out = {**out, "done": True, "old_ref": ref, "new_ref": lead.settlement_ref,
                   "loans": [{"id": l.id, "lender": l.lender, "borrower": l.borrower, "principal": l.principal}
                             for l in made]}
        db.add(JobRun(name=OVERPAY_JOB, source="startup", result=json.dumps(out)))
        db.commit()
        print(f"[one-off] {OVERPAY_JOB}: {out}")
        _tell(caller.name if caller else to_names[0], out)
        return out
    except Exception as e:
        db.rollback()
        print(f"[one-off] {OVERPAY_JOB} failed: {e}")
        try:
            db.add(JobRun(name=OVERPAY_JOB, source="startup", result=json.dumps({"failed": str(e)[:300]})))
            db.commit()
        except Exception:
            db.rollback()
        _tell("anukul", {"failed": str(e)[:300]})
        return {"failed": str(e)}
    finally:
        db.close()


def _tell(name: str, out: dict) -> None:
    """The outcome on the owner's Notifications page - the only way to see
    it without the server's logs."""
    try:
        from emailer import _keep_notice
        if out.get("done"):
            loans = out.get("loans") or []
            body = ("₹" + ", ₹".join(f"{l['principal']:,.0f}" for l in loans) + " is now a loan you owe, due now")                 if loans else "Re-recorded - nothing was overpaid, so no loan was made"
            _keep_notice(name, "Fixed: the ₹10,000 from 8 Dec", body, "/balances/owe")
        elif out.get("failed"):
            _keep_notice(name, "The ₹10,000 fix didn't run", out["failed"], "/balances/owe")
        else:
            seen = out.get("seen") or {}
            _keep_notice(name, "The ₹10,000 fix found nothing to change",
                         f"{out.get('why', '')} · looked for {seen.get('from')} → {seen.get('to')} · "
                         f"early Dec payments: {seen.get('early_dec')}", "/balances/owe")
    except Exception as e:
        print(f"[one-off] could not tell: {e}")

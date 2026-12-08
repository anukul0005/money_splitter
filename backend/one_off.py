"""One-time fixes to live data, each run once at startup (a JobRun row by
name marks it done) and only with the owner's OK.
"""
from __future__ import annotations

import json

OVERPAY_JOB = "overpay-to-loan-v1"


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
        rows = [p for p in db.query(Payment).filter(Payment.from_member.ilike("anjali"),
                                                    Payment.to_member.ilike("anukul"),
                                                    Payment.date.like("2026-12-08%")).all()
                if abs((p.settlement_amount if p.settlement_amount is not None else p.amount) - 10000) < 0.5]
        caller = db.query(User).filter(User.name.ilike("anukul")).first()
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
            out = {"done": True, "old_ref": ref, "new_ref": lead.settlement_ref,
                   "loans": [{"id": l.id, "lender": l.lender, "borrower": l.borrower, "principal": l.principal}
                             for l in made]}
        db.add(JobRun(name=OVERPAY_JOB, source="startup", result=json.dumps(out)))
        db.commit()
        print(f"[one-off] {OVERPAY_JOB}: {out}")
        return out
    except Exception as e:
        db.rollback()
        print(f"[one-off] {OVERPAY_JOB} failed: {e}")
        try:
            db.add(JobRun(name=OVERPAY_JOB, source="startup", result=json.dumps({"failed": str(e)[:300]})))
            db.commit()
        except Exception:
            db.rollback()
        return {"failed": str(e)}
    finally:
        db.close()

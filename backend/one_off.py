"""One-time fixes to live data, each run once at startup (a JobRun row by
name marks it done) and only with the owner's OK.
"""
from __future__ import annotations

import json

OVERPAY_JOB = "overpay-to-loan-v4"   # v4: what he owed in groups joins the loan;   # v1 matched usernames only; v2 counted the transfer's pieces as payments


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
        # One transfer is spread over groups in pieces that share its
        # settlement_ref - count transfers, not pieces.
        refs = {p.settlement_ref or f"id:{p.id}" for p in rows}
        if len(refs) != 1 or caller is None:
            out["why"] = f"{len(refs)} matching payments, caller {'found' if caller else 'missing'} - left alone"
        else:
            p = min(rows, key=lambda r: r.id)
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
        db2 = get_session_factory()()
        try:
            from models import Notice
            db2.query(Notice).filter(Notice.title.like("The ₹10,000 fix%")).delete(synchronize_session=False)
            db2.commit()
        finally:
            db2.close()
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


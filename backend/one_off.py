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



DUP_JOB = "anjali-dup-50-v1"


def drop_duplicate_50() -> dict:
    """Anukul's ₹50 to Anjali on 28 Nov 2026 was saved twice (a double tap);
    each copy set off her one ₹50 loan, so ₹100 came off a ₹50 loan and ₹50
    Anukul owes went missing. With the owner's OK: the later copy is taken
    back whole, then Anjali's ₹10,000 of 8 Dec is recorded again on the
    corrected history, so all he owes her is one loan (₹4,172). Does nothing
    unless exactly two such transfers and the one ₹10,000 are found."""
    import settle_up
    from database import get_session_factory
    from models import JobRun, Loan, Payment, User
    from sqlalchemy import or_
    db = get_session_factory()()
    out: dict = {"done": False}
    try:
        if db.get(JobRun, DUP_JOB):
            return out

        def names(first: str) -> list[str]:
            us = db.query(User).filter(or_(User.name.ilike(f"{first}%"), User.full_name.ilike(f"{first}%"))).all()
            return [u.name.lower() for u in us] or [first]

        anj, anu = names("anjali"), names("anukul")

        def transfers(frm, to, day, amount) -> dict:
            """Transfers frm -> to on that day for that amount, by ref
            (a settlement's pieces share one)."""
            got: dict[str, list] = {}
            for p in db.query(Payment).filter(Payment.date.like(f"{day}%")).all():
                if p.from_member.strip().lower() in frm and p.to_member.strip().lower() in to:
                    got.setdefault(p.settlement_ref or f"id:{p.id}", []).append(p)
            whole = lambda q: q.settlement_amount if q.settlement_amount is not None else q.amount  # noqa: E731
            return {r: ps for r, ps in got.items() if any(abs(whole(q) - amount) < 0.5 for q in ps)}

        fifties = transfers(anu, anj, "2026-11-28", 50.0)
        tens = transfers(anj, anu, "2026-12-08", 10000.0)
        caller = db.query(User).filter(User.name.ilike(anu[0])).first()
        out["seen"] = {"fifties": len(fifties), "tens": len(tens)}
        if len(fifties) != 2 or len(tens) != 1 or caller is None:
            out["why"] = "not exactly two ₹50s and one ₹10,000 - left alone"
        else:
            later = max(fifties, key=lambda r: min(p.id for p in fifties[r]))
            if later.startswith("id:"):
                db.delete(fifties[later][0])
            else:
                settle_up.undo(db, later)
            ref10, ps10 = next(iter(tens.items()))
            lead10 = min(ps10, key=lambda r: r.id)
            frm, to, when, note = lead10.from_member, lead10.to_member, (lead10.date or "")[:10], lead10.note
            if ref10.startswith("id:"):
                db.delete(lead10)
            else:
                settle_up.undo(db, ref10)
            db.flush()
            lead = settle_up.settle(db, caller, frm, to, 10000.0, when, note)
            out.update(done=True, loans=[l.principal for l in
                                         db.query(Loan).filter(Loan.settlement_ref == lead.settlement_ref)])
        db.add(JobRun(name=DUP_JOB, source="startup", result=json.dumps(out)))
        db.commit()
        print(f"[one-off] {DUP_JOB}: {out}")
        return out
    except Exception as e:
        db.rollback()
        print(f"[one-off] {DUP_JOB} failed: {e}")
        try:
            db.add(JobRun(name=DUP_JOB, source="startup", result=json.dumps({"failed": str(e)[:300]})))
            db.commit()
        except Exception:
            db.rollback()
        return {"failed": str(e)}
    finally:
        db.close()

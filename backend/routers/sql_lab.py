"""SQL practice (/sql-lab): 500 questions on the ATP dataset, beginner to
advanced (sql_lab/questions.py), answered by writing SQL that runs here.

Queries run on their own read-only SQLite copy of the data
(sql_lab/atp.sqlite, unpacked from the committed .gz on first use), never
on the app's database. Each connection opens read-only, an authorizer
allows only reading (no PRAGMA, ATTACH or writes, even to temp tables), a
progress handler stops anything running over TIME_LIMIT seconds, and only
one statement runs at a time.

An answer is right when it returns the same rows as the question's
solution: column names don't matter, numbers match to one decimal, and row
order counts only where the question asks for an order.

It's one person's practice, so only LAB_USERS see it (404 for anyone else).
"""
from __future__ import annotations

import gzip
import json
import shutil
import sqlite3
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth import current_user
from database import get_db
from models import JobRun, SqlLabProgress, User
from sql_lab.questions import GLOSSARY, LEVELS, QS

router = APIRouter(prefix="/sql-lab", tags=["sql-lab"])

LAB_USERS = {"anukul"}
DIR = Path(__file__).resolve().parent.parent / "sql_lab"
DB = DIR / "atp.sqlite"
GZ = DIR / "atp.sqlite.gz"
TIME_LIMIT = 8.0          # seconds a query may run
SHOW_ROWS = 200           # rows sent back to show
CHECK_ROWS = 100_000      # rows read for checking an answer
MAX_SQL = 20_000

# question ids "<level>.<n>", n from 1 within the level, in the order written
for _lv in {q["level"] for q in QS}:
    for _i, _q in enumerate(x for x in QS if x["level"] == _lv):
        _q["id"], _q["n"] = f"{_lv}.{_i + 1}", _i + 1
BY_ID = {q["id"]: q for q in QS}
ORDER = [q["id"] for q in QS]

_unpack_lock = threading.Lock()
_expected: dict[str, list] = {}
_schema: list | None = None


REMAP = "sql_lab_v2"      # job_runs marker: progress moved to the de-duplicated question list
_remapped = False


def _remap(db: Session) -> None:
    """Once: the question list lost its repeats (the same question about another
    player or year), so ids shifted. Move each progress row to its question's new
    id; a row for a question that's gone is kept as 'x<old id>' and not shown."""
    global _remapped
    if _remapped:
        return
    if not db.get(JobRun, REMAP):
        moves = json.loads((DIR / "remap_v2.json").read_text())
        rows = db.query(SqlLabProgress).filter(SqlLabProgress.qid.in_(list(moves))).all()
        for p in rows:                      # via a temporary id, so two rows never share one
            p.qid = "t" + p.qid
        db.flush()
        for p in rows:
            old = p.qid[1:]
            p.qid = moves[old] or "x" + old
        db.add(JobRun(name=REMAP, last_date=datetime.now(timezone.utc).date().isoformat(), result=json.dumps({"moved": len(rows)})))
        db.commit()
    _remapped = True


def lab_user(caller: User = Depends(current_user), db: Session = Depends(get_db)) -> User:
    if (caller.name or "").lower() not in LAB_USERS:
        raise HTTPException(404, "Not found")
    _remap(db)
    return caller


def _path() -> Path:
    """The unpacked database - unpacked again when the .gz is newer."""
    with _unpack_lock:
        if not DB.exists() or DB.stat().st_mtime < GZ.stat().st_mtime:
            tmp = DB.with_suffix(".tmp")
            with gzip.open(GZ, "rb") as g, open(tmp, "wb") as f:
                shutil.copyfileobj(g, f)
            tmp.replace(DB)
            _expected.clear()
    return DB


_READ_OK = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, getattr(sqlite3, "SQLITE_RECURSIVE", 33)}


def _authorize(action, *_):
    return sqlite3.SQLITE_OK if action in _READ_OK else sqlite3.SQLITE_DENY


def _run(sql: str, limit: int) -> tuple[list[str], list[tuple], bool, int]:
    """Runs one read-only statement: (columns, rows up to limit, more?, ms)."""
    con = sqlite3.connect(f"file:{_path()}?mode=ro", uri=True, check_same_thread=False)
    try:
        con.set_authorizer(_authorize)
        deadline = time.monotonic() + TIME_LIMIT
        con.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, 20_000)
        t0 = time.monotonic()
        try:
            cur = con.execute(sql)
            rows = cur.fetchmany(limit + 1)
        except (sqlite3.Error, sqlite3.Warning) as e:   # incl. "You can only execute one statement at a time."
            msg = str(e)
            if msg == "interrupted":
                msg = f"Stopped after {TIME_LIMIT:.0f} seconds - the query took too long."
            elif "not authorized" in msg:
                msg = "Only reading is allowed here (SELECT / WITH)."
            raise HTTPException(400, msg)
        cols = [d[0] for d in (cur.description or [])]
        if not cols:
            raise HTTPException(400, "That statement returns no rows - write a SELECT.")
        ms = int((time.monotonic() - t0) * 1000)
        return cols, rows[:limit], len(rows) > limit, ms
    finally:
        con.close()


# ── checking ──
def _num(v):
    if isinstance(v, bool):
        return int(v)
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        s = v.strip()
        try:
            return float(s)
        except ValueError:
            return s
    if isinstance(v, bytes):
        return v.hex()
    return v


def _key(row: tuple) -> tuple:
    # sortable whatever the types: (kind, value) per cell
    out = []
    for v in row:
        if v is None:
            out.append((0, 0))
        elif isinstance(v, float):
            out.append((1, round(v, 1)))
        else:
            out.append((2, str(v)))
    return tuple(out)


def _same(a, b) -> bool:
    if isinstance(a, float) and isinstance(b, float):
        return abs(a - b) <= max(0.051, abs(b) * 1e-6)
    return a == b


def _rows_equal(mine: list, want: list, ordered: bool) -> bool:
    if len(mine) != len(want):
        return False
    if not ordered:
        mine, want = sorted(mine, key=_key), sorted(want, key=_key)
    return all(len(x) == len(y) and all(_same(p, q) for p, q in zip(x, y)) for x, y in zip(mine, want))


def _want(q: dict) -> list:
    if q["id"] not in _expected:
        _, rows, _, _ = _run(q["sql"], CHECK_ROWS)
        _expected[q["id"]] = [tuple(_num(v) for v in r) for r in rows]
    return _expected[q["id"]]


def _verdict(q: dict, rows: list, more: bool) -> dict:
    want = _want(q)
    if more:
        return {"ok": False, "why": f"Your query returns more than {CHECK_ROWS:,} rows; the answer has {len(want):,}."}
    mine = [tuple(_num(v) for v in r) for r in rows]
    wc = len(want[0]) if want else None
    if wc is not None and mine and len(mine[0]) != wc:
        return {"ok": False, "why": f"The answer has {wc} column{'s' if wc != 1 else ''}; yours has {len(mine[0])}."}
    if len(mine) != len(want):
        return {"ok": False, "why": f"The answer has {len(want):,} row{'s' if len(want) != 1 else ''}; yours has {len(mine):,}."}
    if _rows_equal(mine, want, q["ordered"]):
        return {"ok": True, "why": "Right - same rows as the answer."}
    if q["ordered"] and _rows_equal(mine, want, False):
        return {"ok": False, "why": "The right rows, but not in the order the question asks for."}
    return {"ok": False, "why": "Same number of rows and columns, but some values differ."}


# ── the data's shape, shown on the page ──
def _shape() -> list:
    global _schema
    if _schema is None:
        con = sqlite3.connect(f"file:{_path()}?mode=ro", uri=True)
        try:
            out = []
            for (name, kind) in con.execute("SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') "
                                            "AND name NOT LIKE 'sqlite_%' ORDER BY type, rowid"):
                cols = [(r[1], r[2] or "") for r in con.execute(f"PRAGMA table_info({name})")]
                n = con.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0]
                nulls = con.execute("SELECT " + ", ".join(f'SUM("{c}" IS NULL)' for c, _ in cols) + f" FROM {name}").fetchone()
                out.append({"name": name, "kind": kind, "rows": n,
                            "columns": [{"name": c, "type": t, "nulls": int(x or 0)} for (c, t), x in zip(cols, nulls)]})
            _schema = out
        finally:
            con.close()
    return _schema


def _progress(db: Session, caller: User) -> dict[str, SqlLabProgress]:
    return {p.qid: p for p in db.query(SqlLabProgress).filter(SqlLabProgress.user_id == caller.id)}


def _public(q: dict, p: SqlLabProgress | None) -> dict:
    return {"id": q["id"], "level": q["level"], "n": q["n"], "text": q["text"], "hint": q["hint"] or None,
            "ordered": q["ordered"], "solved": bool(p and p.solved_at), "attempts": p.attempts if p else 0,
            "revealed": bool(p and p.revealed)}


@router.get("", response_model=dict)
def overview(caller: User = Depends(lab_user), db: Session = Depends(get_db)):
    prog = _progress(db, caller)
    levels = []
    for n, title, about in LEVELS:
        ids = [q["id"] for q in QS if q["level"] == n]
        levels.append({"n": n, "title": title, "about": about, "count": len(ids),
                       "solved": sum(1 for i in ids if prog.get(i) and prog[i].solved_at)})
    last = max((p for p in prog.values() if p.updated_at), key=lambda p: p.updated_at, default=None)
    return {"levels": levels, "total": len(QS), "solved": sum(x["solved"] for x in levels),
            "glossary": [{"term": a, "meaning": b} for a, b in GLOSSARY], "schema": _shape(),
            "last": last.qid if last and last.qid in BY_ID else None}


@router.get("/level/{n}", response_model=list[dict])
def level_questions(n: int, caller: User = Depends(lab_user), db: Session = Depends(get_db)):
    prog = _progress(db, caller)
    return [_public(q, prog.get(q["id"])) for q in QS if q["level"] == n]


def _question(qid: str) -> dict:
    q = BY_ID.get(qid)
    if not q:
        raise HTTPException(404, "No such question")
    return q


@router.get("/q/{qid}", response_model=dict)
def question(qid: str, caller: User = Depends(lab_user), db: Session = Depends(get_db)):
    q = _question(qid)
    p = db.query(SqlLabProgress).filter(SqlLabProgress.user_id == caller.id, SqlLabProgress.qid == qid).first()
    i = ORDER.index(qid)
    out = _public(q, p)
    out.update({"last_sql": p.last_sql if p else None, "prev": ORDER[i - 1] if i else None,
                "next": ORDER[i + 1] if i + 1 < len(ORDER) else None,
                "level_title": next(t for n, t, _ in LEVELS if n == q["level"])})
    if p and p.revealed:
        out["solution"] = q["sql"]
    return out


@router.post("/q/{qid}/solution", response_model=dict)
def reveal(qid: str, caller: User = Depends(lab_user), db: Session = Depends(get_db)):
    q = _question(qid)
    p = _row(db, caller, qid)
    p.revealed = True
    db.commit()
    return {"solution": q["sql"]}


@router.get("/q/{qid}/output", response_model=dict)
def expected_output(qid: str, caller: User = Depends(lab_user)):
    """What the answer returns (first rows) - the target to aim for, without the SQL."""
    q = _question(qid)
    cols, rows, more, ms = _run(q["sql"], SHOW_ROWS)
    return {"columns": cols, "rows": [list(r) for r in rows], "more": more, "count": len(_want(q)), "ms": ms}


class RunIn(BaseModel):
    sql: str
    qid: str | None = None
    record: bool = True      # False: just show the output again (reopening a question) - no attempt counted


def _row(db: Session, caller: User, qid: str) -> SqlLabProgress:
    p = db.query(SqlLabProgress).filter(SqlLabProgress.user_id == caller.id, SqlLabProgress.qid == qid).first()
    if not p:
        p = SqlLabProgress(user_id=caller.id, qid=qid, attempts=0, revealed=False)
        db.add(p)
    return p


@router.post("/run", response_model=dict)
def run(body: RunIn, caller: User = Depends(lab_user), db: Session = Depends(get_db)):
    sql = (body.sql or "").strip()
    if not sql:
        raise HTTPException(400, "Write a query first.")
    if len(sql) > MAX_SQL:
        raise HTTPException(400, "That query is too long.")
    q = _question(body.qid) if body.qid else None
    p = None
    if q and body.record:
        p = _row(db, caller, q["id"])
        p.last_sql = sql
        p.attempts = (p.attempts or 0) + 1
        db.commit()
    cols, rows, more, ms = _run(sql, CHECK_ROWS if q else SHOW_ROWS)
    out = {"columns": cols, "rows": [list(r) for r in rows[:SHOW_ROWS]], "more": more or len(rows) > SHOW_ROWS,
           "count": None if more else len(rows), "ms": ms}
    if q:
        v = _verdict(q, rows, more)
        if v["ok"] and p and not p.solved_at:
            p.solved_at = datetime.now(timezone.utc)
            db.commit()
        out["verdict"] = v
    return out


@router.get("/me", response_model=dict)
def me(caller: User = Depends(lab_user), db: Session = Depends(get_db)):
    """Cheap: is the lab open to me, and how far I've got (for the link to it)."""
    solved = db.query(SqlLabProgress).filter(SqlLabProgress.user_id == caller.id, SqlLabProgress.solved_at.isnot(None),
                                             SqlLabProgress.qid.in_(ORDER)).count()
    return {"total": len(QS), "solved": solved}

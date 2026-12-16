"""Cricket history from Cricsheet (cricsheet.org - free, open data, ball by
ball): every Test, ODI and T20I, men's and women's, and the big T20 leagues.
Each match is stored as one row per player (models.CricketPlayerMatch) -
enough for careers by format, form, head-to-heads and records - and the
people register joins Cricsheet's players to ESPNcricinfo's ids, the ones
the live pages (cricket.py) use.

sync(): the people register (weekly), each dataset below once in full, then
every day the recently-added file (only matches of the kinds kept here).
Paced - a short sleep after each match - so the API isn't held up while it reads.
"""
from __future__ import annotations

import csv
import io
import json
import os
import time
import urllib.request
import zipfile
from collections import defaultdict
from datetime import date, datetime, timezone

BASE = "https://cricsheet.org"
UA = "Mozilla/5.0 (compatible; settle-cricket/1.0)"
DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache", "cricsheet")
INTERNATIONAL = ["tests", "odis", "t20s"]
LEAGUES = {"ipl": "IPL", "wpl": "WPL", "bbl": "BBL", "wbb": "WBBL", "psl": "PSL", "cpl": "CPL", "sat": "SA20",
           "ilt": "ILT20", "mlc": "MLC", "hnd": "The Hundred", "bpl": "BPL", "lpl": "LPL"}
PACE = 0.03                 # seconds after each match read
EVERY = 24 * 3600
NOT_BOWLERS = {"run out", "retired hurt", "retired out", "retired not out", "obstructing the field", "handled the ball", "timed out"}
NOT_OUT = {"retired hurt", "retired not out"}
status = {"stage": "waiting", "dataset": None, "read": 0, "last": None, "error": None}


def _download(url: str, path: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    tmp = path + ".part"
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
        while True:
            chunk = r.read(1 << 16)
            if not chunk:
                break
            f.write(chunk)
    os.replace(tmp, path)


# ── One match ───────────────────────────────────────────────────────────────

def _format(info: dict) -> str | None:
    """Test / ODI / T20I for internationals; T20, FC (first-class) and LA
    (List A one-dayers) for the rest."""
    mt, tt = info.get("match_type"), info.get("team_type")
    if tt == "international":
        return {"Test": "Test", "ODI": "ODI", "T20": "T20I", "MDM": "FC", "ODM": "LA", "IT20": "T20I"}.get(mt)
    return {"T20": "T20", "MDM": "FC", "ODM": "LA", "Test": "FC", "ODI": "LA"}.get(mt)


def parse(d: dict, league: str | None = None) -> tuple[dict, list[dict]] | None:
    """A Cricsheet match -> (match row, one row per player), or None for a
    kind not kept (club one-dayers, first-class, The Hundred's own format is T20 here)."""
    info = d.get("info") or {}
    fmt = _format(info)
    teams = info.get("teams") or []
    if not fmt or len(teams) != 2:
        return None
    reg = (info.get("registry") or {}).get("people") or {}
    day = date.fromisoformat((info.get("dates") or ["1900-01-01"])[0])
    gender = "F" if info.get("gender") == "female" else "M"
    bpo = info.get("balls_per_over") or 6
    opp = {teams[0]: teams[1], teams[1]: teams[0]}
    team_of = {n: t for t, ns in (info.get("players") or {}).items() for n in ns}

    P: dict[str, dict] = {}

    def row(name: str) -> dict:
        if name not in P:
            P[name] = {"bat": [], "bowl": [], "catches": 0, "stumpings": 0}
        return P[name]

    for n in team_of:
        row(n)
    scores = []
    for inn in d.get("innings") or []:
        if inn.get("super_over"):
            continue
        bt = inn.get("team")
        bat = defaultdict(lambda: {"runs": 0, "balls": 0, "fours": 0, "sixes": 0, "out": False})
        bowl = defaultdict(lambda: {"balls": 0, "conceded": 0, "wickets": 0, "maidens": 0})
        total = wk = legal_all = 0
        for ov in inn.get("overs") or []:
            per_over = defaultdict(lambda: [0, 0])          # bowler -> legal balls, conceded
            for dl in ov.get("deliveries") or []:
                r = dl.get("runs") or {}
                ex = dl.get("extras") or {}
                b, bw = dl.get("batter"), dl.get("bowler")
                total += r.get("total", 0)
                for n in (b, dl.get("non_striker")):
                    if n:
                        bat[n]
                if b:
                    x = bat[b]
                    x["runs"] += r.get("batter", 0)
                    if "wides" not in ex:
                        x["balls"] += 1
                    if not r.get("non_boundary"):
                        x["fours"] += r.get("batter", 0) == 4
                        x["sixes"] += r.get("batter", 0) == 6
                if bw:
                    legal = "wides" not in ex and "noballs" not in ex
                    conc = r.get("batter", 0) + ex.get("wides", 0) + ex.get("noballs", 0)
                    bowl[bw]["balls"] += legal
                    bowl[bw]["conceded"] += conc
                    per_over[bw][0] += legal
                    per_over[bw][1] += conc
                    legal_all += legal
                for w in dl.get("wickets") or []:
                    kind = w.get("kind") or ""
                    po = w.get("player_out")
                    if po and kind not in NOT_OUT:
                        bat[po]["out"] = True
                        wk += 1
                    if bw and kind not in NOT_BOWLERS:
                        bowl[bw]["wickets"] += 1
                    if kind == "caught and bowled" and bw:
                        row(bw)["catches"] += 1
                    for f in w.get("fielders") or []:
                        if f.get("substitute") or not f.get("name"):
                            continue
                        if kind == "caught":
                            row(f["name"])["catches"] += 1
                        elif kind == "stumped":
                            row(f["name"])["stumpings"] += 1
            if len(per_over) == 1:
                (bw, (lb, cc)), = per_over.items()
                if lb >= bpo and cc == 0:
                    bowl[bw]["maidens"] += 1
        for n, x in bat.items():
            row(n)["bat"].append(x)
            team_of.setdefault(n, bt)
        for n, x in bowl.items():
            row(n)["bowl"].append(x)
            team_of.setdefault(n, opp.get(bt, ""))
        ov_s = f"{legal_all // bpo}" + (f".{legal_all % bpo}" if legal_all % bpo else "")
        scores.append(f"{bt} {total}{'' if wk >= 10 else f'/{wk}'} ({ov_s})")

    oc = info.get("outcome") or {}
    by = oc.get("by") or {}
    if oc.get("winner"):
        how = ("an innings and " if "innings" in by else "") + \
              (f"{by['runs']} runs" if "runs" in by else f"{by['wickets']} wickets" if "wickets" in by else "")
        result = (f"by {how}" if how else "") + (f" ({oc['method']})" if oc.get("method") else "")
        if oc.get("eliminator"):
            result = "super over"
    else:
        result = oc.get("result") or ""
    toss = info.get("toss") or {}
    m = {"id": None, "day": day, "format": fmt, "gender": gender, "league": league,
         "competition": ((info.get("event") or {}).get("name") or "")[:160], "season": str(info.get("season") or "")[:12],
         "team1": teams[0][:80], "team2": teams[1][:80], "winner": (oc.get("winner") or oc.get("eliminator") or None),
         "result": result[:80] or None, "venue": (info.get("venue") or "")[:160] or None,
         "toss_winner": toss.get("winner"), "toss_decision": toss.get("decision"),
         "player_of_match": ", ".join(info.get("player_of_match") or [])[:160] or None,
         "scores": " · ".join(scores)[:160] or None}

    rows = []
    for name, x in P.items():
        pid = reg.get(name)
        team = team_of.get(name)
        if not pid or team not in opp:
            continue
        bi = x["bat"]
        hs = max(bi, key=lambda i: (i["runs"], not i["out"]), default=None)
        bo = x["bowl"]
        best = max(bo, key=lambda i: (i["wickets"], -i["conceded"]), default=None)
        rows.append({"person": pid, "name": name[:80], "team": team[:80], "opp": opp[team][:80], "day": day, "format": fmt,
                     "gender": gender, "league": league, "bat_inns": len(bi),
                     "runs": sum(i["runs"] for i in bi), "balls": sum(i["balls"] for i in bi),
                     "fours": sum(i["fours"] for i in bi), "sixes": sum(i["sixes"] for i in bi),
                     "outs": sum(i["out"] for i in bi), "hs": hs["runs"] if hs else None, "hs_out": bool(hs["out"]) if hs else True,
                     "fifties": sum(50 <= i["runs"] < 100 for i in bi), "hundreds": sum(i["runs"] >= 100 for i in bi),
                     "ducks": sum(i["runs"] == 0 and i["out"] for i in bi),
                     "bowl_balls": sum(i["balls"] for i in bo), "conceded": sum(i["conceded"] for i in bo),
                     "wickets": sum(i["wickets"] for i in bo), "maidens": sum(i["maidens"] for i in bo),
                     "best_w": best["wickets"] if best else None, "best_r": best["conceded"] if best else None,
                     "five_w": sum(i["wickets"] >= 5 for i in bo), "catches": x["catches"], "stumpings": x["stumpings"]})
    return m, rows


def _store(db, mid: int, parsed) -> bool:
    from models import CricketMatch, CricketPlayerMatch
    if not parsed:
        return False
    m, rows = parsed
    m["id"] = mid
    db.add(CricketMatch(**m))
    db.bulk_insert_mappings(CricketPlayerMatch, [{**r, "match_id": mid} for r in rows])
    return True


# ── Sync ────────────────────────────────────────────────────────────────────

def sync_people(db) -> int:
    from models import CricketPerson
    req = urllib.request.Request(f"{BASE}/register/people.csv", headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        text = r.read().decode("utf-8")
    rows = []
    for x in csv.DictReader(io.StringIO(text)):
        if not x.get("identifier"):
            continue
        rows.append({"id": x["identifier"][:8], "name": (x.get("name") or "")[:120], "unique_name": (x.get("unique_name") or "")[:120],
                     "cricinfo": (x.get("key_cricinfo") or None), "cricinfo2": (x.get("key_cricinfo_2") or None)})
    db.query(CricketPerson).delete()
    for i in range(0, len(rows), 2000):
        db.bulk_insert_mappings(CricketPerson, rows[i:i + 2000])
        time.sleep(PACE)
    db.commit()
    return len(rows)


def _read_zip(db, path: str, league: str | None, keep=None) -> int:
    """Every match in a Cricsheet zip not on file yet (keep: a filter on the
    parsed match, for the recently-added file)."""
    from models import CricketMatch
    have = {i for (i,) in db.query(CricketMatch.id).all()}
    n = 0
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            if not name.endswith(".json") or not name[:-5].isdigit():
                continue
            mid = int(name[:-5])
            if mid in have:
                continue
            t0 = time.perf_counter()
            try:
                parsed = parse(json.loads(z.read(name).decode("utf-8")), league)
                if parsed and keep:
                    parsed = keep(parsed)
                if _store(db, mid, parsed):
                    n += 1
                    have.add(mid)
                    status["read"] += 1
                    if n % 50 == 0:
                        db.commit()
            except Exception as e:
                db.rollback()
                print(f"[cricsheet] {name}: {type(e).__name__}: {e}", flush=True)
            time.sleep(max(PACE, 2 * (time.perf_counter() - t0)))     # reading takes a third of the time at most - the API keeps the rest
    db.commit()
    return n


def _dataset(db, key: str, league: str | None) -> int:
    from models import CricketDataset
    path = os.path.join(DIR, f"{key}.zip")
    status.update(stage="downloading", dataset=key)
    _download(f"{BASE}/downloads/{key}_json.zip", path)
    status.update(stage="reading")
    try:
        n = _read_zip(db, path, league)
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
    db.merge(CricketDataset(name=key, matches=n, read_at=datetime.now(timezone.utc)))
    db.commit()
    print(f"[cricsheet] {key}: {n} matches", flush=True)
    return n


def _recent(db) -> int:
    """The last week's additions: internationals, and the leagues kept here
    (known by their competition names from the full reads)."""
    from models import CricketMatch
    comp = {c: l for c, l in db.query(CricketMatch.competition, CricketMatch.league)
            .filter(CricketMatch.league.isnot(None)).distinct().all()}

    def keep(p):                                 # everything is kept; a league's matches are marked as its
        m, rows = p
        lg = comp.get(m["competition"]) if m["format"] == "T20" else None
        if not lg:
            return p
        m["league"] = lg
        for r in rows:
            r["league"] = lg
        return p
    path = os.path.join(DIR, "recent.zip")
    status.update(stage="downloading", dataset="recent")
    _download(f"{BASE}/downloads/recently_added_7_json.zip", path)
    status.update(stage="reading")
    try:
        return _read_zip(db, path, None, keep)
    finally:
        try:
            os.remove(path)
        except OSError:
            pass


def sync(db) -> int:
    from models import CricketDataset, CricketPerson
    done = {n: t for n, t in db.query(CricketDataset.name, CricketDataset.read_at).all()}
    people = done.get("people")
    if not people or (datetime.now(timezone.utc) - people.replace(tzinfo=people.tzinfo or timezone.utc)).days >= 7 \
            or not db.query(CricketPerson.id).first():
        status.update(stage="people", dataset="people")
        n = sync_people(db)
        db.merge(CricketDataset(name="people", matches=n, read_at=datetime.now(timezone.utc)))
        db.commit()
        print(f"[cricsheet] people register: {n}", flush=True)
    total = 0
    for key in INTERNATIONAL + list(LEAGUES) + ["all"]:          # "all": every other match Cricsheet has (domestic too)
        if key not in done:
            total += _dataset(db, key, key if key in LEAGUES else None)
    total += _recent(db)
    return total


def loop() -> None:
    from database import get_session_factory
    time.sleep(300)                    # after the start-up rush
    while True:
        try:
            db = get_session_factory()()
            try:
                n = sync(db)
                status.update(stage="idle", dataset=None, last=time.strftime("%Y-%m-%d %H:%M"), error=None)
                print(f"[cricsheet] sync: {n} new matches", flush=True)
            finally:
                db.close()
        except Exception as e:
            status.update(stage="idle", error=f"{type(e).__name__}: {e}")
            print(f"[cricsheet] {type(e).__name__}: {e}", flush=True)
        time.sleep(EVERY)


# ── Questions ───────────────────────────────────────────────────────────────

FORMATS = ["Test", "ODI", "T20I", "T20", "FC", "LA"]


def person_for(db, cricinfo: str) -> str | None:
    from models import CricketPerson
    from sqlalchemy import or_
    p = db.query(CricketPerson.id).filter(or_(CricketPerson.cricinfo == cricinfo, CricketPerson.cricinfo2 == cricinfo)).first()
    return p[0] if p else None


def _r(x, n=2):
    return round(x, n) if x is not None else None


def career(db, person: str) -> dict:
    """By format: batting, bowling, fielding; and the last 12 matches."""
    from models import CricketMatch, CricketPlayerMatch as R
    rows = db.query(R).filter(R.person == person).order_by(R.day.desc()).all()
    out = []
    for f in FORMATS:
        rs = [r for r in rows if r.format == f]
        if not rs:
            continue
        inns, runs, balls, outs = sum(r.bat_inns for r in rs), sum(r.runs for r in rs), sum(r.balls for r in rs), sum(r.outs for r in rs)
        hs = max((r for r in rs if r.hs is not None), key=lambda r: (r.hs, not r.hs_out), default=None)
        bb, conc, wk = sum(r.bowl_balls for r in rs), sum(r.conceded for r in rs), sum(r.wickets for r in rs)
        best = max((r for r in rs if r.best_w is not None), key=lambda r: (r.best_w, -r.best_r), default=None)
        out.append({"format": f, "matches": len(rs), "since": min(r.day for r in rs).isoformat(),
                    "bat": {"inns": inns, "runs": runs, "not_outs": inns - outs, "hs": f"{hs.hs}{'' if hs.hs_out else '*'}" if hs else None,
                            "avg": _r(runs / outs) if outs else None, "sr": _r(100 * runs / balls) if balls else None,
                            "hundreds": sum(r.hundreds for r in rs), "fifties": sum(r.fifties for r in rs),
                            "fours": sum(r.fours for r in rs), "sixes": sum(r.sixes for r in rs), "ducks": sum(r.ducks for r in rs)},
                    "bowl": {"balls": bb, "overs": f"{bb // 6}" + (f".{bb % 6}" if bb % 6 else ""), "runs": conc, "wickets": wk,
                             "avg": _r(conc / wk) if wk else None, "econ": _r(6 * conc / bb) if bb else None,
                             "sr": _r(bb / wk, 1) if wk else None, "best": f"{best.best_w}/{best.best_r}" if best else None,
                             "five_w": sum(r.five_w for r in rs), "maidens": sum(r.maidens for r in rs)},
                    "field": {"catches": sum(r.catches for r in rs), "stumpings": sum(r.stumpings for r in rs)}})
    recent = rows[:12]
    comps = {i: (c, w, res) for i, c, w, res in db.query(CricketMatch.id, CricketMatch.competition, CricketMatch.winner, CricketMatch.result)
             .filter(CricketMatch.id.in_([r.match_id for r in recent])).all()} if recent else {}
    return {"person": person, "name": rows[0].name if rows else None, "team": rows[0].team if rows else None,
            "formats": out,
            "recent": [{"match_id": r.match_id, "day": r.day.isoformat() if r.day else None, "format": r.format, "team": r.team, "opp": r.opp,
                        "competition": comps.get(r.match_id, (None,))[0],
                        "won": (comps.get(r.match_id, (None, None))[1] == r.team) if comps.get(r.match_id, (None, None))[1] else None,
                        "bat": f"{r.runs}{'' if r.outs >= r.bat_inns else '*'} ({r.balls})" if r.bat_inns else None,
                        "bowl": f"{r.wickets}/{r.conceded} ({r.bowl_balls // 6}{'.' + str(r.bowl_balls % 6) if r.bowl_balls % 6 else ''})" if r.bowl_balls else None}
                       for r in recent]}


def h2h(db, a: str, b: str, gender: str, fmt: str | None) -> dict:
    from models import CricketMatch as M
    from sqlalchemy import and_, or_
    q = db.query(M).filter(M.gender == gender, or_(and_(M.team1 == a, M.team2 == b), and_(M.team1 == b, M.team2 == a)))
    if fmt:
        q = q.filter(M.format == fmt)
    ms = q.order_by(M.day.desc()).all()
    wins = {a: sum(m.winner == a for m in ms), b: sum(m.winner == b for m in ms)}
    return {"a": a, "b": b, "format": fmt, "played": len(ms), "wins": wins, "other": len(ms) - wins[a] - wins[b],
            "matches": [{"id": m.id, "day": m.day.isoformat() if m.day else None, "format": m.format, "competition": m.competition,
                         "winner": m.winner, "result": m.result, "venue": m.venue, "scores": m.scores} for m in ms[:15]]}


def team_form(db, team: str, gender: str, fmt: str | None, n: int = 10) -> list[dict]:
    from models import CricketMatch as M
    from sqlalchemy import or_
    q = db.query(M).filter(M.gender == gender, or_(M.team1 == team, M.team2 == team))
    if fmt:
        q = q.filter(M.format == fmt)
    return [{"id": m.id, "day": m.day.isoformat() if m.day else None, "opp": m.team2 if m.team1 == team else m.team1,
             "won": None if not m.winner else m.winner == team, "result": m.result, "competition": m.competition}
            for m in q.order_by(M.day.desc()).limit(n).all()]


def records(db, fmt: str, gender: str, since: int, league: str | None = None) -> dict:
    """Most runs and most wickets in a format since a year (one league for T20 if given)."""
    from models import CricketPerson, CricketPlayerMatch as R
    from sqlalchemy import func
    q = db.query(R.person, func.max(R.name), func.count(R.id), func.sum(R.runs), func.sum(R.balls), func.sum(R.outs),
                 func.sum(R.hundreds), func.sum(R.fifties), func.sum(R.wickets), func.sum(R.bowl_balls), func.sum(R.conceded)) \
        .filter(R.format == fmt, R.gender == gender, R.day >= date(since, 1, 1))
    if league:
        q = q.filter(R.league == league)
    rows = q.group_by(R.person).all()
    ids = {p: (c1, c2) for p, c1, c2 in db.query(CricketPerson.id, CricketPerson.cricinfo, CricketPerson.cricinfo2)
           .filter(CricketPerson.id.in_([r[0] for r in rows])).all()} if rows else {}

    def who(r):
        return {"person": r[0], "name": r[1], "cricinfo": (ids.get(r[0]) or (None,))[0], "matches": r[2]}
    bat = sorted(rows, key=lambda r: -(r[3] or 0))[:20]
    bowl = sorted(rows, key=lambda r: (-(r[8] or 0), (r[10] or 0)))[:20]
    return {"format": fmt, "gender": gender, "since": since, "league": league,
            "batting": [{**who(r), "runs": r[3], "avg": _r(r[3] / r[5]) if r[5] else None, "sr": _r(100 * r[3] / r[4]) if r[4] else None,
                         "hundreds": r[6], "fifties": r[7]} for r in bat if r[3]],
            "bowling": [{**who(r), "wickets": r[8], "avg": _r(r[10] / r[8]) if r[8] else None,
                         "econ": _r(6 * r[10] / r[9]) if r[9] else None} for r in bowl if r[8]]}


def search(db, q: str) -> list[dict]:
    from models import CricketPerson, CricketPlayerMatch as R
    from sqlalchemy import func
    like = f"%{q.strip()}%"
    hits = db.query(CricketPerson.id, CricketPerson.unique_name, CricketPerson.cricinfo) \
        .filter(CricketPerson.unique_name.ilike(like)).limit(60).all()
    if not hits:
        return []
    n = dict(db.query(R.person, func.count(R.id)).filter(R.person.in_([h[0] for h in hits])).group_by(R.person).all())
    teams = dict(db.query(R.person, func.max(R.team)).filter(R.person.in_([h[0] for h in hits])).group_by(R.person).all())
    out = [{"person": h[0], "name": h[1], "cricinfo": h[2], "matches": n.get(h[0], 0), "team": teams.get(h[0])} for h in hits if n.get(h[0])]
    return sorted(out, key=lambda x: -x["matches"])[:25]


def counts(db) -> dict:
    from models import CricketMatch as M
    from sqlalchemy import func
    by = db.query(M.format, func.count(M.id), func.min(M.day), func.max(M.day)).group_by(M.format).all()
    return {"formats": {f: {"matches": n, "first": a.isoformat() if a else None, "last": b.isoformat() if b else None} for f, n, a, b in by},
            "sync": dict(status)}

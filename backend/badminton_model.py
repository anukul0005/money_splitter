"""Our own badminton odds, made from the BWF results on file (2018 on) - no
bookmaker feed covers badminton.

Each player has a rating per event (MS WS MD WD XD) in rally terms: the
difference between two sides' ratings (a pair = the mean of its two) is the
log-odds that side 1 wins any one rally. After every match each player's
rating moves by LR x (the share of points their side won - the share
expected); new players move faster for their first NEW matches. Walkovers
teach nothing; a retirement only nudges.

From the rally chance a game to 21 (win by 2, capped at 30) and a best-of-3
are worked out exactly: the chance each side wins, and that it goes to 3
games. The winner's chance is taken on a damped difference (C), which
calibrates it; a side in its own country gets a small edge (HOME); and the 3-games chance is recalibrated likewise (T3) - fitted on the history, tested on 2024 on (the backtest in
`record`): what we say is 75% comes in ~75% of the time.

The replay runs in order, so every finished match gets the prediction it had
before it was played (kept odds), and upcoming ones get today's ratings.
Rebuilt in memory (a few seconds) whenever new results come in.
"""
from __future__ import annotations

import math
import threading
import time
from collections import defaultdict
from functools import partial
from datetime import date

LR = 0.3            # rating step per unit of point share off the expected
KNEW, NEW = 2.5, 10  # faster for a player's first NEW matches in an event
C = 0.75            # damping of the difference for the winner's chance (calibration)
HOME = 0.02         # a side playing in its own country: this much more rally log-odds (fitted)
FATIGUE = 0.02      # per hour on court at this event in the last two days (more than the other side)
WIN = 0.02          # winning counts a little on top of the points share
RANK = 0.02         # BWF ranking going in: x log(ranking points of side 1 / side 2) (fitted on the
UNRANKED = 3000.0   # weeks on file, ~60 back); outside the top 200 counts as this many points
FORM = 0.02         # recent form - wins over the last FORM_N matches beyond what was expected,
FORM_N = 10         # side 1 minus side 2. Kept light: on the history every weight tried made the
                    # predictions a little worse (the rating already carries form), this the least
H2H = 0.25          # head-to-head: only for sides that have met H2H_MIN+ times AND whose wins against
H2H_MIN = 6         # each other ran consistently off what we expected (|t| >= H2H_Z over the last
H2H_Z = 1.5         # H2H_LAST meetings) - this x the average wins beyond expected per meeting. On the
H2H_LAST = 20       # history (~200 such matches since 2024) it helps a little, in the 2018-23 fit and
                    # since; heavier weights, or rally share instead of wins, made things worse - the
                    # ratings already carry past meetings, and most "patterns" don't last
# Tried and left out: decay when not playing.
T3 = (-0.5, 0.65)   # the 3-games chance recalibrated on its log-odds (fitted 2018-23: rallies
                    # aren't quite independent, so the raw chance runs high in close matches)
TEST_FROM = date(2024, 1, 1)
CHECK_EVERY = 10 * 60
VERSION = "rally-v6"

_lock = threading.Lock()
_state: dict = {"R": {}, "N": {}, "past": {}, "tc": {}, "M": {}, "F": {}, "RK": {}, "HW": {}, "built": 0.0, "mark": None, "record": None}
IOC = {"China": "CHN", "Indonesia": "INA", "India": "IND", "Malaysia": "MAS", "Thailand": "THA", "France": "FRA",
       "Japan": "JPN", "Germany": "GER", "Korea": "KOR", "South Korea": "KOR", "Korea, Republic of": "KOR",
       "Chinese Taipei": "TPE", "Taiwan": "TPE", "Denmark": "DEN", "England": "ENG", "United Kingdom": "ENG",
       "Singapore": "SGP", "Hong Kong": "HKG", "Hong Kong China": "HKG", "Macau": "MAC", "Macau China": "MAC",
       "Macao China": "MAC", "Canada": "CAN", "USA": "USA", "United States": "USA", "Spain": "ESP",
       "Switzerland": "SUI", "Australia": "AUS", "New Zealand": "NZL", "Vietnam": "VIE", "Viet Nam": "VIE",
       "Philippines": "PHI", "Netherlands": "NED", "Finland": "FIN", "Brazil": "BRA", "Mexico": "MEX",
       "Scotland": "SCO", "Ireland": "IRL", "Belgium": "BEL", "Poland": "POL", "Austria": "AUT", "Sweden": "SWE",
       "Italy": "ITA", "Turkey": "TUR", "United Arab Emirates": "UAE", "Sri Lanka": "SRI", "Bangladesh": "BAN"}


def _home(c1, c2, ioc) -> int:
    """+1 side 1 at home, -1 side 2, 0 neither (or both)."""
    return (1 if c1 and c1 == ioc else 0) - (1 if c2 and c2 == ioc else 0) if ioc else 0
_games: dict[float, float] = {}


def _game(q: float) -> float:
    """The chance of winning a game from 0-0 at rally chance q."""
    q = round(q, 4)                   # finer would only fill the cache; 3 places snapped close matches to 50/50
    if q in _games:
        return _games[q]
    memo: dict = {}

    def g(a, b):
        if (a >= 21 and a - b >= 2) or a == 30:
            return 1.0
        if (b >= 21 and b - a >= 2) or b == 30:
            return 0.0
        k = (a, b)
        if k not in memo:
            memo[k] = q * g(a + 1, b) + (1 - q) * g(a, b + 1)
        return memo[k]
    _games[q] = v = g(0, 0)
    return v


def _sig(x: float) -> float:
    return 1 / (1 + math.exp(-max(-30, min(30, x))))


def probs(diff: float) -> tuple[float, float]:
    """(side 1 wins the match, it goes to 3 games) from the rating difference."""
    g = _game(_sig(C * diff))
    win = g * g * (3 - 2 * g)                 # 2-0, or 1-1 then the decider
    g3 = _game(_sig(diff))
    raw = min(max(2 * g3 * (1 - g3), 1e-4), 1 - 1e-4)
    return win, _sig(T3[0] + T3[1] * math.log(raw / (1 - raw)))


def _points(score: str | None):
    a = b = n = 0
    for gm in (score or "").split():
        x, _, y = gm.partition("-")
        if not (x.isdigit() and y.isdigit()):
            return None
        a, b, n = a + int(x), b + int(y), n + 1
    return (a, b, n) if a + b >= 20 else None


def _rows(db):
    from sqlalchemy import text
    return db.execute(text("""
        SELECT r.id, r.event, r.day, r.winner, r.score_status, r.p1a, r.p1b, r.p2a, r.p2b, r.score,
               r.c1, r.c2, r.tournament_id, t.country, r.minutes
        FROM badminton_results r LEFT JOIN badminton_tournaments t ON t.id = r.tournament_id
        WHERE r.winner IN (1, 2) AND r.p1a IS NOT NULL AND r.p2a IS NOT NULL AND r.day IS NOT NULL
        ORDER BY r.day, r.time_utc NULLS LAST, r.id""")).fetchall()


def build(db) -> dict:
    from sqlalchemy import text
    tc = {i: IOC.get(c, c) for i, c in db.execute(text("SELECT id, country FROM badminton_tournaments")).fetchall()}
    from collections import deque
    R, N, past, M = {}, defaultdict(int), {}, defaultdict(list)
    F = defaultdict(partial(deque, maxlen=FORM_N))
    RK = defaultdict(list)
    HW = defaultdict(list)          # pair -> [(1 if the key's first side won, its win beyond expected)]
    for week, ev_, p1, p2, pts in db.execute(text(
            "SELECT week, event, player1, player2, points FROM badminton_rankings ORDER BY week")).fetchall():
        RK[(ev_, frozenset(x for x in (p1, p2) if x))].append((week, pts))
    rec = {"n": 0, "right": 0, "ll": 0.0, "brier": 0.0, "n3": 0, "ll3": 0.0, "bands": defaultdict(lambda: [0, 0, 0.0])}
    for mid, ev, day, w, ss, p1a, p1b, p2a, p2b, score, c1, c2, tid, _country, mins in _rows(db):
        s1, s2 = [p for p in (p1a, p1b) if p], [p for p in (p2a, p2b) if p]
        r1 = sum(R.get((ev, p), 0.0) for p in s1) / len(s1)
        r2 = sum(R.get((ev, p), 0.0) for p in s2) / len(s2)
        h = HOME * _home(c1, c2, tc.get(tid))
        tired = _hours(M, s1, tid, day) - _hours(M, s2, tid, day)
        base = r1 - r2 + h - FATIGUE * tired
        pw0 = probs(base)[0]
        full = base + _rank_term(RK, ev, s1, s2, day) + FORM * (_form(F, ev, s1) - _form(F, ev, s2))
        pf = probs(full)[0]
        pw, p3 = probs(full + _h2h(HW, ev, s1, s2)[0])
        past[mid] = (pw, p3, min(N[(ev, p)] for p in s1 + s2) < 3)
        if ss == 1:                            # a walkover: nothing to learn
            continue
        pts = _points(score) if ss == 0 else None
        key, flip = _pair(ev, s1, s2)
        if key:
            won_first = 1 if (w == 1) == (flip == 1) else 0
            HW[key].append((won_first, flip * ((1.0 if w == 1 else 0.0) - pf)))
        if day >= TEST_FROM:
            y = 1 if w == 1 else 0
            pc = min(max(pw, 1e-4), 1 - 1e-4)
            rec["n"] += 1
            rec["right"] += (pw > 0.5) == (y == 1)
            rec["ll"] -= y * math.log(pc) + (1 - y) * math.log(1 - pc)
            rec["brier"] += (pw - y) ** 2
            fav = max(pw, 1 - pw)
            b = rec["bands"][min(int((fav - 0.5) * 10), 4)]
            b[0] += 1; b[1] += (pw > 0.5) == (y == 1); b[2] += fav
            if pts:
                y3 = 1 if pts[2] == 3 else 0
                p3c = min(max(p3, 1e-4), 1 - 1e-4)
                rec["n3"] += 1
                rec["ll3"] -= y3 * math.log(p3c) + (1 - y3) * math.log(1 - p3c)
        q = _sig(r1 - r2 + h)
        g = (pts[0] / (pts[0] + pts[1]) - q) if pts else ((1.0 if w == 1 else 0.0) - pw) * 0.02
        g += WIN * ((1.0 if w == 1 else 0.0) - probs(r1 - r2 + h)[0])
        for side, sign in ((s1, 1), (s2, -1)):
            for p in side:
                k = (ev, p)
                R[k] = R.get(k, 0.0) + sign * LR * (KNEW if N[k] < NEW else 1.0) * g
                N[k] += 1
                F[k].append((1.0 if (w == 1) == (sign == 1) else 0.0) - (pw0 if sign == 1 else 1 - pw0))
        if mins:
            for p in s1 + s2:
                M[p] = (M[p] + [(day, tid, mins)])[-6:]
    n = max(rec["n"], 1)
    record = {"since": TEST_FROM.isoformat(), "matches": rec["n"], "right": round(rec["right"] / n, 3),
              "log_loss": round(rec["ll"] / n, 4), "brier": round(rec["brier"] / n, 4),
              "three_games_log_loss": round(rec["ll3"] / max(rec["n3"], 1), 4),
              "bands": [{"from": 50 + 10 * k, "to": 60 + 10 * k, "matches": v[0],
                         "said": round(v[2] / v[0], 3), "came_in": round(v[1] / v[0], 3)}
                        for k, v in sorted(rec["bands"].items()) if v[0]],
              "version": VERSION}
    with _lock:
        _state.update(R=R, N=dict(N), past=past, tc=tc, M=dict(M), F=dict(F), RK=dict(RK), HW=dict(HW), built=time.time(), record=record)
    return record


def _pair(ev, s1, s2):
    """(key, flip): the same key whichever side is listed first; flip +1 if side 1 is the key's first."""
    a, b = tuple(sorted(s1)), tuple(sorted(s2))
    if a == b:
        return None, 1
    return ((ev, a, b), 1) if a < b else ((ev, b, a), -1)


def _h2h(HW, ev, s1, s2) -> tuple[float, dict]:
    """The head-to-head nudge for side 1 (rally log-odds) and what it rests on, from side 1's view."""
    key, flip = _pair(ev, s1, s2)
    res = HW.get(key, []) if key else []
    info = {"meetings": len(res), "wins": [0, 0], "beyond": 0.0, "applied": False}
    if not res:
        return 0.0, info
    w1 = sum(1 for won, _ in res if (won == 1) == (flip == 1))
    info["wins"] = [w1, len(res) - w1]
    xs = [r for _, r in res[-H2H_LAST:]]
    m = sum(xs) / len(xs)
    info["beyond"] = round(flip * m, 3)
    if len(res) < H2H_MIN:
        return 0.0, info
    sd = math.sqrt(sum((x - m) ** 2 for x in xs) / len(xs)) or 1e-6
    if abs(m / (sd / math.sqrt(len(xs)))) < H2H_Z:
        return 0.0, info                   # no consistent pattern: leave it to the ratings
    info["applied"] = True
    return flip * H2H * m, info


def _rank_points(RK, ev, side, day):
    """Side's ranking points in the latest week before `day` (within 3 weeks), else None."""
    v = RK.get((ev, frozenset(side)))
    if not v:
        return None
    for week, pts in reversed(v):
        if week < day:
            return pts if (day - week).days <= 21 else None
    return None


def _rank_term(RK, ev, s1, s2, day) -> float:
    a, b = _rank_points(RK, ev, s1, day), _rank_points(RK, ev, s2, day)
    if a is None and b is None:
        return 0.0                         # neither ranked (or before the weeks on file): no say
    return RANK * (math.log(a or UNRANKED) - math.log(b or UNRANKED))


def _form(F, ev, side) -> float:
    xs = [sum(F.get((ev, p), ())) / max(len(F.get((ev, p), ())), 1) for p in side]
    return sum(xs) / len(xs) if xs else 0.0


def _hours(M, side, tid, day) -> float:
    """The most court time anyone on the side has had at this event in the two days up to `day`."""
    return max((sum(m for d, t, m in M.get(p, ()) if t == tid and 0 <= (day - d).days <= 1) for p in side), default=0) / 60


def _mark(db):
    from sqlalchemy import text
    return tuple(db.execute(text("SELECT count(*), max(id) FROM badminton_results WHERE winner IN (1, 2)")).one())


def loop() -> None:
    """From server start: built now, and again whenever new results are on file."""
    from database import get_session_factory
    time.sleep(15)
    while True:
        try:
            db = get_session_factory()()
            try:
                m = _mark(db)
                if _state["mark"] is None:                     # restart: the copy on disk, if the data is unchanged
                    import model_cache
                    got = model_cache.load("badminton", m)
                    if got:
                        with _lock:
                            _state.update(got["state"]); _state["mark"] = m
                        print("[badminton-model] loaded from disk", flush=True)
                if m != _state["mark"]:
                    t = time.time()
                    rec = build(db)
                    _state["mark"] = m
                    import model_cache
                    model_cache.save("badminton", m, _state)
                    print(f"[badminton-model] built in {time.time() - t:.1f}s: {len(_state['R'])} ratings, "
                          f"{rec['right']:.1%} right since {rec['since']}", flush=True)
            finally:
                db.close()
        except Exception as e:
            print(f"[badminton-model] {e}", flush=True)
        time.sleep(CHECK_EVERY)


def _odds(p: float) -> float:
    return round(min(max(1 / max(p, 1e-6), 1.01), 100.0), 2)


def shape(pw: float, p3: float, thin: bool) -> dict:
    """Fair decimal odds (no bookmaker's margin) from the chances."""
    return {"p1": round(pw, 3), "p3": round(p3, 3), "odds": [_odds(pw), _odds(1 - pw)],
            "three": _odds(p3), "two": _odds(1 - p3), "thin": thin, "source": "model"}


def predict(event: str, s1: list, s2: list, home: int = 0, tired: float = 0.0, day: date | None = None) -> dict | None:
    """Now, from today's ratings. `thin`: someone has under 3 matches on file."""
    s1, s2 = [p for p in s1 if p], [p for p in s2 if p]
    if not s1 or not s2 or not _state["built"]:
        return None
    R, N = _state["R"], _state["N"]
    r1 = sum(R.get((event, p), 0.0) for p in s1) / len(s1)
    r2 = sum(R.get((event, p), 0.0) for p in s2) / len(s2)
    day = day or date.today()
    base = r1 - r2 + HOME * home - FATIGUE * tired
    rank = _rank_term(_state["RK"], event, s1, s2, day)
    form = FORM * (_form(_state["F"], event, s1) - _form(_state["F"], event, s2))
    h2h, h2h_info = _h2h(_state["HW"], event, s1, s2)
    pf = probs(base + rank + form)[0]
    pw, p3 = probs(base + rank + form + h2h)
    out = shape(pw, p3, min(N.get((event, p), 0) for p in s1 + s2) < 3)
    # what each piece did to side 1's chance - the match page shows it
    out["parts"] = {"rating": round(probs(r1 - r2)[0], 3), "home": round(probs(r1 - r2 + HOME * home)[0], 3),
                    "fatigue": round(probs(base)[0], 3), "ranking": round(probs(base + rank)[0], 3), "form": round(pf, 3), "h2h": round(pw, 3),
                    "h2h_info": h2h_info,
                    "points": [_rank_points(_state["RK"], event, s, day) for s in (s1, s2)],
                    "form_sides": [round(_form(_state["F"], event, s), 3) for s in (s1, s2)]}
    return out


def before(match_id) -> dict | None:
    """A finished match's prediction from before it was played."""
    hit = _state["past"].get(match_id)
    return shape(*hit) if hit else None


def for_match(m: dict) -> dict | None:
    """A match as the API shapes it (side1/side2 players with ids, event, state)."""
    if m.get("state") == "finished" and m.get("id") in _state["past"]:
        return before(m["id"])
    ids = lambda s: [p.get("id") for p in (s or {}).get("players") or []]
    home = _home((m.get("side1") or {}).get("country"), (m.get("side2") or {}).get("country"),
                 _state["tc"].get(m.get("tournament_id")))
    tid = m.get("tournament_id")
    try:
        day = date.fromisoformat(str(m.get("time_utc") or m.get("day") or "")[:10])
    except ValueError:
        day = date.today()
    s1, s2 = [i for i in ids(m.get("side1")) if i], [i for i in ids(m.get("side2")) if i]
    tired = _hours(_state["M"], s1, tid, day) - _hours(_state["M"], s2, tid, day) if s1 and s2 else 0.0
    return predict(m.get("event") or "", s1, s2, home, tired, day)


def record() -> dict | None:
    return _state["record"]

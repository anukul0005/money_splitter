"""Tennis tournaments still to start, from ESPN's ATP and WTA scoreboards over
the next two months - for Championships' Pre-match ("Coming up"), as
badminton shows its calendar. A tournament both tours play (Brisbane, the
Australian Open) is listed once, with both tours. ESPN often has no place
for one further out: last year's edition gives it. The surface comes from the
tournament's history (tennis_kb.Tourneys). Read in the background
every six hours (swr): the list never waits on ESPN.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import swr
from cricket import _get


def get_json(url: str, tries: int = 3):
    """ESPN, as cricket reads it: a plain agent, retries, and a 403 (which the
    server got from the scoreboard's usual address, 17 Dec) tried on ESPN's other one."""
    return _get(url, tries)

URL = "https://site.api.espn.com/apis/site/v2/sports/tennis/{tour}/scoreboard?dates={a}-{b}"
HOLD = 6 * 3600
# ESPN's dates are US Eastern midnights: 05:00Z starts the day, 04:59Z the next ends it
SHIFT = timedelta(hours=5)
FIX_PLACE = {"Brisbane, New Zealand": "Brisbane, Australia"}   # ESPN's slip
status: dict = {"rows": None, "error": None, "read_at": None, "seconds": None}   # for /cricket/ping
SLAMS = {"Australian Open", "Roland Garros", "French Open", "Wimbledon", "US Open"}


def _day(iso: str | None) -> str | None:
    try:
        d = datetime.fromisoformat((iso or "").replace("Z", "+00:00")) - SHIFT
    except ValueError:
        return None
    return d.date().isoformat()


def _venues() -> dict[str, str]:
    """Last year's places by ESPN tournament number ('154-2026' -> '154').
    A slow read (half a minute): kept a week, refreshed behind."""
    now = datetime.now(timezone.utc)
    a, b = (now - timedelta(days=372)).strftime("%Y%m%d"), (now - timedelta(days=298)).strftime("%Y%m%d")
    out = {}
    for tour in ("atp", "wta"):
        try:
            for e in get_json(URL.format(tour=tour, a=a, b=b), 2).get("events") or []:
                v = (e.get("venue") or {}).get("displayName")
                if v:
                    out[str(e.get("id") or "").split("-")[0]] = v
        except Exception as x:
            print(f"[tennis] last year's venues: {x}", flush=True)
    return out


def _surfaces():
    """Only once tennis_live has built it (its own start-up warm): never built inside a request."""
    try:
        import tennis_live
        return tennis_live._tourneys[1] if tennis_live._tourneys else None
    except Exception as x:
        print(f"[tennis] surfaces: {x}", flush=True)
        return None


def _read() -> list[dict]:
    import time
    t0 = time.time()
    try:
        rows = _read_espn()
    except Exception as x:
        status.update(error=f"{type(x).__name__}: {x}"[:300], seconds=round(time.time() - t0, 1))
        raise
    status.update(rows=len(rows), error=None, read_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                  seconds=round(time.time() - t0, 1))
    return rows


def _read_espn() -> list[dict]:
    now = datetime.now(timezone.utc)
    a, b = now.strftime("%Y%m%d"), (now + timedelta(days=60)).strftime("%Y%m%d")
    seen: dict[str, dict] = {}
    for tour in ("ATP", "WTA"):
        for e in get_json(URL.format(tour=tour.lower(), a=a, b=b)).get("events") or []:
            if ((e.get("status") or {}).get("type") or {}).get("state") in ("in", "post"):
                continue
            start, end = _day(e.get("date")), _day(e.get("endDate"))
            if not start or start <= (now - SHIFT).date().isoformat():
                continue
            key = f"{(e.get('name') or '').lower()}|{start}"
            t = seen.get(key)
            if t:
                t["tours"].append(tour)
                continue
            champs = [f"{w.get('displayName')}" for w in e.get("previousWinners") or []
                      if (w.get("type") or {}).get("slug") in ("mens-singles", "womens-singles") and w.get("displayName")]
            seen[key] = {"id": e.get("id") or key, "name": e.get("name"), "start": start, "end": end or start,
                         "location": (e.get("venue") or {}).get("displayName"), "major": bool(e.get("major")),
                         "tours": [tour], "champions": champs}
    return sorted(seen.values(), key=lambda t: (t["start"], not t["major"], t["name"] or ""))[:20]


def upcoming() -> list[dict]:
    """The list, with last year's place where ESPN has none this year, the
    surface and the line under the name ('Grand Slam · ATP/WTA · Hard · last year: ...')."""
    rows = swr.get("tennis-upcoming", HOLD, _read, wait_first=False, default=[])   # warmed at start-up: never waits
    past = swr.get("tennis-venues", 7 * 86400, _venues, wait_first=False, default={})         if any(not t["location"] for t in rows) else {}
    tk = _surfaces()
    out = []
    for t in rows:
        place = t["location"] or past.get(str(t["id"]).split("-")[0])
        place = FIX_PLACE.get(place, place)
        surface = tk.surface(t["name"], place or "") if tk else None
        slam = t["major"] or t["name"] in SLAMS
        cat = " · ".join((["Grand Slam"] if slam else []) + ["/".join(sorted(set(t["tours"])))] + ([surface] if surface else []))
        if t["champions"]:
            cat += f" · last year: {', '.join(t['champions'])}"
        out.append({**t, "location": place, "category": cat})
    return out


def warm() -> None:
    """At start-up: the list and last year's places read before anyone asks."""
    import time
    time.sleep(20)
    try:
        upcoming()
    except Exception as x:
        print(f"[tennis] upcoming: {x}", flush=True)

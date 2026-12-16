"""How long each endpoint takes, kept in memory since the server started:
per route (its path pattern, e.g. /groups/{group_id}), the count, median,
95th percentile and worst of the last 300 calls. Seen at /admin/speed;
anything over SLOW is also printed to the log as it happens."""
from __future__ import annotations

import threading
import time
from collections import deque

SLOW = 2.5
_lock = threading.Lock()
_by: dict[str, dict] = {}
started = time.time()


def record(key: str, seconds: float) -> None:
    with _lock:
        x = _by.get(key)
        if x is None:
            x = _by[key] = {"n": 0, "last": deque(maxlen=300), "worst": 0.0, "slow": 0}
        x["n"] += 1
        x["last"].append(seconds)
        x["worst"] = max(x["worst"], seconds)
        x["slow"] += seconds > SLOW
    if seconds > SLOW:
        print(f"[slow] {key} {seconds:.2f}s", flush=True)


def _pct(xs: list[float], p: float) -> float:
    if not xs:
        return 0.0
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(p * len(xs)))]


def report() -> dict:
    with _lock:
        rows = [{"route": k, "calls": x["n"], "median": round(_pct(list(x["last"]), 0.5), 3),
                 "p95": round(_pct(list(x["last"]), 0.95), 3), "worst": round(x["worst"], 3), "slow": x["slow"]}
                for k, x in _by.items()]
    rows.sort(key=lambda r: -r["p95"])
    return {"since": time.strftime("%Y-%m-%d %H:%M", time.localtime(started)), "slow_over": SLOW, "routes": rows}

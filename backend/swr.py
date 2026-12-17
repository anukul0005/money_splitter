"""Stale-while-revalidate: answers that are the same for everybody (live
scores, fixtures, rankings) kept in memory; a request gets the copy at once,
and a copy older than its ttl is refreshed in the background - one refresh
at a time per key - instead of making that request wait on ESPN or
football-data.org. Only the very first ask (nothing held yet) waits.

A failed refresh keeps the old copy (and is not retried for `ttl`), so an
outside service being down doesn't make every request pay for it.
"""
from __future__ import annotations

import threading
import time

_held: dict[str, tuple[float, object]] = {}
_busy: set[str] = set()
_lock = threading.Lock()


def _run(key: str, fn) -> None:
    try:
        value = fn()
        with _lock:
            _held[key] = (time.time(), value)
    except Exception as e:
        print(f"[swr] {key}: {type(e).__name__}: {e}", flush=True)
        with _lock:
            if key in _held:                       # keep the old copy; try again after ttl
                _held[key] = (time.time(), _held[key][1])
    finally:
        with _lock:
            _busy.discard(key)


def get(key: str, ttl: float, fn, wait_first: bool = True, default=None):
    """fn's value for key: the held copy (refreshed in the background once
    older than ttl), or - nothing held yet - fn() now (wait_first) or
    `default` while it's read in the background."""
    with _lock:
        hit = _held.get(key)
        stale = not hit or time.time() - hit[0] >= ttl
        start = stale and key not in _busy and (hit or not wait_first)
        if start:
            _busy.add(key)
    if start:
        threading.Thread(target=_run, args=(key, fn), daemon=True).start()
    if hit:
        return hit[1]
    if not wait_first:
        return default
    value = fn()                                   # the first ask: errors go to the caller
    with _lock:
        _held[key] = (time.time(), value)
    return value


def drop(key: str) -> None:
    with _lock:
        _held.pop(key, None)

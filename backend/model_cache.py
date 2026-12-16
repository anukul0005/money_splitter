"""Built sports models kept on disk, so a server restart (every deploy) loads
them in a moment instead of rebuilding them all at once - those rebuilds hold
the one API process for minutes and every page waits behind them.

A model is saved with the data mark it was built from (row count, last id or
date); it's only loaded back while the data still has that mark."""
import os
import pickle
import time

DIR = os.environ.get("MODEL_CACHE_DIR") or os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache", "models")


def _path(name: str) -> str:
    return os.path.join(DIR, f"{name}.pkl")


def save(name: str, mark, state: dict) -> None:
    try:
        os.makedirs(DIR, exist_ok=True)
        tmp = _path(name) + ".tmp"
        with open(tmp, "wb") as f:
            pickle.dump({"mark": mark, "saved": time.time(), "state": dict(state)}, f, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(tmp, _path(name))
    except Exception as e:
        print(f"[model-cache] {name} not saved: {type(e).__name__}: {e}", flush=True)


def load(name: str, mark=None, max_age: float | None = None):
    """The saved state if it was built from `mark` (and, with max_age, is
    younger than that many seconds); otherwise None."""
    try:
        with open(_path(name), "rb") as f:
            got = pickle.load(f)
    except FileNotFoundError:
        return None
    except Exception as e:
        print(f"[model-cache] {name} not loaded: {type(e).__name__}: {e}", flush=True)
        return None
    if mark is not None and tuple(got.get("mark") or ()) != tuple(mark):
        return None
    if max_age is not None and time.time() - got.get("saved", 0) > max_age:
        return None
    return got


def age(name: str) -> float | None:
    try:
        return time.time() - os.path.getmtime(_path(name))
    except OSError:
        return None

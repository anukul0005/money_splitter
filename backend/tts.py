"""The app's narrator voices (routers/books.py /books/tts): a sentence of text
in one of VOICES -> MP3 audio, made by tts_worker.py in a process of its own.

The worker is started on the first request and stopped after IDLE seconds
with nothing to say, so its model (~400 MB of memory) is only held while
someone is listening. One sentence at a time. Every sentence made is kept
in the cache, so the same book read again, by anyone, in the same voice,
costs nothing; the oldest go once it passes CACHE_MB."""
from __future__ import annotations

import hashlib
import json
import os
import queue
import subprocess
import sys
import threading
import time

DATA = os.environ.get("TTS_DIR") or os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache", "tts")
CACHE = os.path.join(DATA, "audio")
WORKER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tts_worker.py")
# The worker's own venv (deploy.sh makes it beside the app's), so the voice's
# packages never touch the API's; without one, this Python (local runs).
_VENV = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tts-venv", "bin", "python")
PYTHON = os.environ.get("TTS_PYTHON") or (_VENV if os.path.exists(_VENV) else sys.executable)
MODEL = os.environ.get("TTS_MODEL_FILE", "kokoro-v1.0.onnx")
SPEED = 0.95            # made a touch slow; the reader's speed is the player's playback rate
IDLE = 600
CACHE_MB = int(os.environ.get("TTS_CACHE_MB", "2000"))
NEED_MB = 600           # free memory (RAM + swap) wanted before loading the model

# id -> (label, Kokoro voice, language, gender, accent). The first is the default.
VOICES = {
    "warm":    ("Warm narrator", "am_michael+am_fenrir", "en-us", "male", "US"),
    "george":  ("George - storyteller", "bm_george", "en-gb", "male", "UK"),
    "fable":   ("Fable - soft", "bm_fable", "en-gb", "male", "UK"),
    "lewis":   ("Lewis - reader", "bm_lewis", "en-gb", "male", "UK"),
    "michael": ("Michael - calm", "am_michael", "en-us", "male", "US"),
    "onyx":    ("Onyx - deep", "am_onyx", "en-us", "male", "US"),
    "fenrir":  ("Fenrir - steady", "am_fenrir", "en-us", "male", "US"),
    "heart":   ("Heart - warm", "af_heart", "en-us", "female", "US"),
    "bella":   ("Bella - bright", "af_bella", "en-us", "female", "US"),
    "emma":    ("Emma - calm", "bf_emma", "en-gb", "female", "UK"),
}


class Unavailable(Exception):
    """The voice can't be made now (no packages, short of memory, worker died)."""


_lock = threading.Lock()
_proc: subprocess.Popen | None = None
_lines: queue.Queue = queue.Queue()
_last = 0.0
_n = 0
state = {"status": "off", "error": None, "speed": None, "made": 0}


def voices() -> list[dict]:
    return [{"id": k, "label": v[0], "gender": v[3], "accent": v[4]} for k, v in VOICES.items()]


def _free_mb() -> int | None:
    try:
        info = {}
        with open("/proc/meminfo") as f:
            for line in f:
                k, v = line.split(":", 1)
                info[k] = int(v.split()[0])
        return (info.get("MemAvailable", 0) + info.get("SwapFree", 0)) // 1024
    except OSError:
        return None          # not Linux: don't guess


def _reader(p: subprocess.Popen) -> None:
    for line in p.stdout:
        try:
            _lines.put(json.loads(line))
        except ValueError:
            pass
    _lines.put({"dead": True})


def _wait(pred, timeout: float) -> dict:
    end = time.time() + timeout
    while True:
        left = end - time.time()
        if left <= 0:
            raise TimeoutError
        try:
            m = _lines.get(timeout=left)
        except queue.Empty:
            raise TimeoutError
        if m.get("dead"):
            raise Unavailable("the voice stopped (it may not be installed, or the server is short of memory)")
        if "status" in m:
            state["status"] = m["status"]
        if pred(m):
            return m


def _stop() -> None:
    global _proc
    if _proc and _proc.poll() is None:
        _proc.terminate()
        try:
            _proc.wait(10)
        except subprocess.TimeoutExpired:
            _proc.kill()
    _proc = None
    state["status"] = "off"


def _start() -> None:
    global _proc, _lines
    free = _free_mb()
    if free is not None and free < NEED_MB:
        raise Unavailable(f"the server is short of memory ({free} MB free)")
    os.makedirs(DATA, exist_ok=True)
    _lines = queue.Queue()
    log = open(os.path.join(DATA, "worker.log"), "a")
    _proc = subprocess.Popen([PYTHON, WORKER, DATA], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=log, text=True, bufsize=1, env={**os.environ, "TTS_MODEL_FILE": MODEL})
    threading.Thread(target=_reader, args=(_proc,), daemon=True).start()
    state["status"] = "starting"
    try:
        _wait(lambda m: m.get("ready"), 900)        # the first time includes the model download
    except TimeoutError:
        _stop()
        raise Unavailable("the voice took too long to start")
    except Unavailable:
        _proc = None
        state["status"] = "off"
        raise
    state["status"] = "ready"


def _idle_reaper() -> None:
    while True:
        time.sleep(60)
        if _proc and time.time() - _last > IDLE and _lock.acquire(blocking=False):
            try:
                if time.time() - _last > IDLE:
                    _stop()
            finally:
                _lock.release()


threading.Thread(target=_idle_reaper, daemon=True).start()


def _path(voice: str, text: str) -> str:
    key = hashlib.sha1(f"{MODEL}|{VOICES[voice][1]}|{SPEED}|{text}".encode()).hexdigest()
    return os.path.join(CACHE, key[:2], key + ".mp3")


def _prune() -> None:
    files = []
    for root, _, names in os.walk(CACHE):
        for n in names:
            p = os.path.join(root, n)
            try:
                st = os.stat(p)
                files.append((st.st_mtime, st.st_size, p))
            except OSError:
                pass
    total = sum(f[1] for f in files)
    for _, size, p in sorted(files):
        if total <= CACHE_MB * 1024 * 1024 * 0.9:
            break
        try:
            os.remove(p)
            total -= size
        except OSError:
            pass


def speak(voice: str, text: str) -> str:
    """The MP3 file of `text` in `voice` - from the cache, or made now."""
    global _last, _n
    if voice not in VOICES:
        raise ValueError("unknown voice")
    text = " ".join(text.split())
    path = _path(voice, text)
    if os.path.exists(path):
        os.utime(path)
        return path
    with _lock:
        _last = time.time()
        if os.path.exists(path):
            return path
        if not _proc or _proc.poll() is not None:
            _start()
        _n += 1
        rid = _n
        _, spec, lang, _, _ = VOICES[voice]
        try:
            _proc.stdin.write(json.dumps({"id": rid, "text": text, "voice": spec, "lang": lang,
                                          "speed": SPEED, "out": path}) + "\n")
            _proc.stdin.flush()
            m = _wait(lambda m: m.get("id") == rid, 120)
        except (BrokenPipeError, OSError):
            _stop()
            raise Unavailable("the voice stopped (the server may be short of memory)")
        except TimeoutError:
            _stop()
            raise Unavailable("the voice took too long")
        except Unavailable:
            _stop()
            raise
        _last = time.time()
        if not m.get("ok"):
            raise Unavailable(m.get("err") or "the voice couldn't say that")
        if m.get("secs"):
            # seconds of audio per second of work: under 1 and it can't keep up
            state["speed"] = round(m["dur"] / m["secs"], 2)
        state["made"] += 1
        if state["made"] % 200 == 0:
            threading.Thread(target=_prune, daemon=True).start()
    return path

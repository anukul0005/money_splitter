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
from collections import deque

DATA = os.environ.get("TTS_DIR") or os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache", "tts")
CACHE = os.path.join(DATA, "audio")
WORKER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tts_worker.py")
# The worker's own venv (deploy.sh makes it beside the app's), so the voice's
# packages never touch the API's; without one, this Python (local runs).
_VENV = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tts-venv", "bin", "python")
PYTHON = os.environ.get("TTS_PYTHON") or (_VENV if os.path.exists(_VENV) else sys.executable)
MODEL = os.environ.get("TTS_MODEL_FILE", "kokoro-v1.0.onnx")
SPEED = 0.95            # made a touch slow; the reader's speed is the player's playback rate
IDLE = 1800            # keep the model loaded through a short break
CACHE_MB = int(os.environ.get("TTS_CACHE_MB", "2000"))
import tts_cloud  # noqa: E402 - the cloud voices count their allowances beside the cache
tts_cloud.init(DATA)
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
    # Hindi - for books in Devanagari
    "omega":   ("Omega - Hindi", "hm_omega", "hi", "male", "IN"),
    "psi":     ("Psi - Hindi", "hm_psi", "hi", "male", "IN"),
    "alpha":   ("Alpha - Hindi", "hf_alpha", "hi", "female", "IN"),
    "beta":    ("Beta - Hindi", "hf_beta", "hi", "female", "IN"),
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
    """The app's own voices, then each cloud service's that is set up -
    with how much of its free allowance is left."""
    import tts_cloud
    out = [{"id": k, "label": v[0], "gender": v[3], "accent": v[4], "lang": "hi" if v[2] == "hi" else "en",
            "provider": "Settle"} for k, v in VOICES.items()]
    for k, v in tts_cloud.VOICES.items():
        label, provider, _, _, gender, accent, lang, bucket = v
        if tts_cloud.configured(provider):
            out.append({"id": k, "label": label, "gender": gender, "accent": accent, "lang": lang,
                        "provider": tts_cloud.PROVIDER_NAME[provider], "bucket": tts_cloud.BUCKETS[bucket][0],
                        "left": tts_cloud.left(bucket)})
    return out


def _stand_in(voice: str, text: str) -> str:
    """The app's own voice that reads for a cloud voice it can't have."""
    import tts_cloud
    _, _, _, _, gender, _, lang, _ = tts_cloud.VOICES[voice]
    if lang == "both":
        lang = "hi" if sum("\u0900" <= ch <= "\u097f" for ch in text) > len(text) * 0.3 else "en"
    return {("en", "male"): "warm", ("en", "female"): "heart", ("hi", "male"): "omega", ("hi", "female"): "alpha"}[(lang, gender)]


def speak_any(voice: str, text: str, background: bool = False, who=None) -> tuple[str, str]:
    """(MP3 file, the voice that read it) for any voice - a cloud voice past
    its free allowance, or failing, is read by the app's own instead. What
    `who` listens to (not what's made ahead) is noted for the usage page."""
    import tts_cloud
    heard = (lambda src: None) if background else (lambda src: tts_cloud.heard(who, src, len(text)))
    if voice not in tts_cloud.VOICES:
        out = speak(voice, text, background), voice
        heard("settle")
        return out
    text = " ".join(text.split())
    _, provider, name, *_, bucket = tts_cloud.VOICES[voice]
    key = hashlib.sha1(f"cloud|{provider}|{name}|{text}".encode()).hexdigest()
    path = os.path.join(CACHE, key[:2], key + ".mp3")
    if os.path.exists(path):
        os.utime(path)
        heard("saved:" + bucket)
        return path, voice
    try:
        audio = tts_cloud.make(voice, text, who)
    except tts_cloud.CloudError as e:
        state["cloud_error"] = str(e)
        sub = _stand_in(voice, text)
        out = speak(sub, text, background), sub
        heard("settle")
        return out
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".part", "wb") as f:
        f.write(audio)
    os.replace(path + ".part", path)
    heard(bucket)
    return path, voice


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


_fg = 0                 # listeners waiting on a sentence now - the queue below steps aside


def speak(voice: str, text: str, background: bool = False) -> str:
    """The MP3 file of `text` in `voice` - from the cache, or made now."""
    global _last, _n, _fg
    if voice not in VOICES:
        raise ValueError("unknown voice")
    text = " ".join(text.split())
    path = _path(voice, text)
    if os.path.exists(path):
        os.utime(path)
        return path
    if not background:
        _fg += 1
    try:
        return _make(voice, text, path)
    finally:
        if not background:
            _fg -= 1


def _make(voice: str, text: str, path: str) -> str:
    global _last, _n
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


# ------------------------------------------------------------ making ahead
# Sentences made before anyone reaches them, one at a time behind whoever is
# listening now: what the reader is about to play (the next few minutes -
# "ahead", first in line) and whole books asked for in advance ("book").
# One job per (owner, book, voice); a sentence already made just counts.

_jobs: dict = {}
_order: deque = deque()
_cv = threading.Condition()
MAX_JOB = 30000


def _made(voice: str, text: str) -> bool:
    if voice in VOICES:
        return os.path.exists(_path(voice, text))
    _, provider, name, *_ = tts_cloud.VOICES[voice]
    key = hashlib.sha1(f"cloud|{provider}|{name}|{text}".encode()).hexdigest()
    return os.path.exists(os.path.join(CACHE, key[:2], key + ".mp3"))


def prepare(key: tuple, voice: str, texts: list[str], mode: str) -> dict:
    if voice not in VOICES and voice not in tts_cloud.VOICES:
        raise ValueError("unknown voice")
    clean = [" ".join(t.split()) for t in texts if t and t.strip()]
    with _cv:
        job = _jobs.get(key)
        if not job:
            job = _jobs[key] = {"voice": voice, "todo": deque(), "seen": set(), "total": 0, "done": 0,
                                "failed": 0, "error": None, "book": False, "at": time.time()}
        job["at"] = time.time()
        if mode == "book":
            job["book"] = True
        new = []
        for t in clean:
            if t in job["seen"] or len(job["seen"]) >= MAX_JOB:
                continue
            job["seen"].add(t)
            job["total"] += 1
            if _made(voice, t):
                job["done"] += 1
            else:
                new.append(t)
        if mode == "ahead":
            job["todo"].extendleft(reversed(new))      # what's about to be heard goes first
            if key in _order:
                _order.remove(key)
            _order.appendleft(key)
        else:
            job["todo"].extend(new)
            if key not in _order:
                _order.append(key)
        _cv.notify()
        return progress(key)


def progress(key: tuple) -> dict:
    job = _jobs.get(key)
    out = {"status": state["status"], "speed": state["speed"]}
    if job:
        out.update(total=job["total"], done=job["done"], failed=job["failed"], waiting=len(job["todo"]),
                   error=job["error"], book=job["book"])
    return out


def _next():
    with _cv:
        while True:
            for key in list(_order):
                job = _jobs.get(key)
                if job and job["todo"]:
                    return key, job, job["todo"].popleft()
                _order.remove(key)
            # Finished jobs are kept an hour, for their progress, then dropped
            for key, job in list(_jobs.items()):
                if not job["todo"] and time.time() - job["at"] > 3600:
                    _jobs.pop(key, None)
            _cv.wait(60)


def _ahead_loop() -> None:
    while True:
        key, job, text = _next()
        while _fg:                      # someone is waiting on a sentence now
            time.sleep(0.05)
        try:
            speak_any(job["voice"], text, background=True, who=key[0])
            job["done"] += 1
            job["error"] = None
        except Unavailable as e:
            job["failed"] += 1
            job["error"] = str(e)
            time.sleep(20)              # short of memory or not installed: don't spin
        except Exception as e:          # one bad sentence mustn't end the queue
            job["failed"] += 1
            job["error"] = f"{type(e).__name__}"


threading.Thread(target=_ahead_loop, daemon=True).start()

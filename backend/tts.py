"""The books' narrator (routers/books.py /books/tts): a sentence of text in
one of the cloud voices (tts_cloud.py) -> MP3 audio.

Nothing is run on the server to make speech - no model held in memory. A
cloud voice past its free allowance, or failing, is read by another cloud
voice that has some left; with none, the reader falls back to the device's
own voice. The laptop's voices are made on the laptop (routers/laptop.py).
Every sentence made is kept in the cache, so the same book read again, by
anyone, in the same voice, costs nothing; the oldest go once it passes
CACHE_MB."""
from __future__ import annotations

import hashlib
import os
import threading
import time
from collections import deque

DATA = os.environ.get("TTS_DIR") or os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache", "tts")
CACHE = os.path.join(DATA, "audio")
CACHE_MB = int(os.environ.get("TTS_CACHE_MB", "2000"))
import tts_cloud  # noqa: E402 - the cloud voices count their allowances beside the cache
tts_cloud.init(DATA)


class Unavailable(Exception):
    """No voice can read this now (no allowance left anywhere, or the services failed)."""


state = {"status": "ready", "error": None, "speed": None, "made": 0}


def voices() -> list[dict]:
    """Each cloud service's voices that are set up - with how much of its
    free allowance is left."""
    out = []
    for k, v in tts_cloud.VOICES.items():
        label, provider, _, _, gender, accent, lang, bucket = v
        if tts_cloud.configured(provider):
            out.append({"id": k, "label": label, "gender": gender, "accent": accent, "lang": lang,
                        "provider": tts_cloud.PROVIDER_NAME[provider], "bucket": tts_cloud.BUCKETS[bucket][0],
                        "left": tts_cloud.left(bucket)})
    return out


def _lang(text: str) -> str:
    return "hi" if sum("\u0900" <= ch <= "\u097f" for ch in text) > len(text) * 0.3 else "en"


def stand_in(text: str, gender: str | None = None, skip: set | None = None) -> str | None:
    """A cloud voice set up for this text's language, from the allowance
    with the most left (none in `skip`), the same gender if there is one."""
    lang, best = _lang(text), None
    for k, (_, provider, _, _, g, _, vlang, bucket) in tts_cloud.VOICES.items():
        if (skip and bucket in skip) or vlang not in (lang, "both") or not tts_cloud.configured(provider):
            continue
        rank = (tts_cloud.left(bucket) >= len(text), gender is None or g == gender, tts_cloud.left(bucket))
        if best is None or rank > best[0]:
            best = (rank, k)
    return best[1] if best and best[0][0] else None


def _path(voice: str, text: str) -> str:
    _, provider, name, *_ = tts_cloud.VOICES[voice]
    key = hashlib.sha1(f"cloud|{provider}|{name}|{text}".encode()).hexdigest()
    return os.path.join(CACHE, key[:2], key + ".mp3")


def speak_any(voice: str, text: str, background: bool = False, who=None) -> tuple[str, str]:
    """(MP3 file, the voice that read it) - a cloud voice past its free
    allowance, or failing, is read by another one that has some left. What
    `who` listens to (not what's made ahead) is noted for the usage page."""
    if voice not in tts_cloud.VOICES:
        raise ValueError("unknown voice")
    heard = (lambda src: None) if background else (lambda src: tts_cloud.heard(who, src, len(text)))
    text = " ".join(text.split())
    gender, tried = tts_cloud.VOICES[voice][4], set()
    while True:
        bucket = tts_cloud.VOICES[voice][7]
        path = _path(voice, text)
        if os.path.exists(path):
            os.utime(path)
            heard("saved:" + bucket)
            return path, voice
        try:
            audio = tts_cloud.make(voice, text, who)
            break
        except tts_cloud.CloudError as e:
            state["cloud_error"] = str(e)
            tried.add(bucket)
            voice = stand_in(text, gender, tried)
            if not voice:
                raise Unavailable(str(e))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".part", "wb") as f:
        f.write(audio)
    os.replace(path + ".part", path)
    heard(bucket)
    state["made"] += 1
    if state["made"] % 200 == 0:
        threading.Thread(target=_prune, daemon=True).start()
    return path, voice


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


# ------------------------------------------------------------ making ahead
# Sentences made before anyone reaches them, one at a time: what the reader
# is about to play (the next few minutes - "ahead", first in line) and whole
# books asked for in advance ("book"). One job per (owner, book, voice); a
# sentence already made just counts.

_jobs: dict = {}
_order: deque = deque()
_cv = threading.Condition()
MAX_JOB = 30000


def prepare(key: tuple, voice: str, texts: list[str], mode: str) -> dict:
    if voice not in tts_cloud.VOICES:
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
            if os.path.exists(_path(voice, t)):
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
        try:
            speak_any(job["voice"], text, background=True, who=key[0])
            job["done"] += 1
            job["error"] = None
        except Unavailable as e:
            job["failed"] += 1
            job["error"] = str(e)
            time.sleep(20)              # no allowance left or the service is down: don't spin
        except Exception as e:          # one bad sentence mustn't end the queue
            job["failed"] += 1
            job["error"] = f"{type(e).__name__}"


threading.Thread(target=_ahead_loop, daemon=True).start()

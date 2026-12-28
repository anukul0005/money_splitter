"""Settle's laptop helper: makes Books' narration with the VoiceStudio app on
this computer and uploads it to the server (backend/routers/laptop.py).

The server can't reach this laptop, so this calls it: every ~20 s it says
hello (that's what makes Books show the laptop as up) with VoiceStudio's
state and its saved voices, and gets back what's asked - a voice to preview,
a voice to design from a description, books to read. Each sentence is made
with VoiceStudio's local API (http://127.0.0.1:3900), turned into MP3 with
the ffmpeg VoiceStudio bundles, and uploaded. While it's making a book it
keeps Windows awake; idle, it lets it sleep.

Standard library only. Run with pythonw so there's no window:

    pythonw settle_laptop.py            (started at sign-in from the Startup folder)
    python  settle_laptop.py --once     (one round, printed - for checking)

Files beside it: token.txt (from Books -> Laptop -> Link this laptop; never
shared), helper.log."""
from __future__ import annotations

import ctypes
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid

VERSION = "1.3"
HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.environ.get("SETTLE_SERVER", "https://www.settle0.in.net/api").rstrip("/")
STUDIO = os.environ.get("VOICESTUDIO_URL", "http://127.0.0.1:3900").rstrip("/")
CLI = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "VoiceStudio", "resources", "cli", "voicestudio.exe")
TOKEN_FILE = os.path.join(HERE, "token.txt")
LOG = os.path.join(HERE, "helper.log")
EVERY = 5                       # seconds between hellos: a book pressed play on is picked up at once
SLOTS = 1                       # books made at a time

# Ready-made voices, offered as "rx:<key>" beside VoiceStudio's saved voices;
# their samples in Laptop studio are frontend/public/books/voice-samples/<key>.mp3.
# Supertonic-3 runs directly (supertonic_worker.py, in the Python environment
# VoiceStudio made for it): VoiceStudio cuts its Hindi short, and making one
# sentence at a time for every engine there would queue it behind OmniVoice.
# It makes ~10 s of speech in ~3 s on this laptop's processor.
WARM = "bass=g=3.5:f=220:w=0.8,equalizer=f=450:t=q:w=1:g=1.5,treble=g=-4:f=4500"
RECIPES = {
    "st-m1-en": {"name": "Supertonic M1 · English", "supertonic": "M1", "lang": "en", "language": "English", "speed": 0.92},
    "st-m1-hi": {"name": "Supertonic M1 · Hindi", "supertonic": "M1", "lang": "hi", "language": "Hindi", "speed": 0.92},
}
# VoiceStudio's saved voices offered in the app besides the ready-made ones
# (by name); the others stay in VoiceStudio but aren't offered.
KEEP_STUDIO = {"Kathavachak"}
ST_PY = os.path.join(os.environ.get("APPDATA", ""), "OmniVoice", "engines", "supertonic3", "supertonic3", ".venv", "Scripts", "python.exe")
ST_MODELS = os.path.join(os.environ.get("LOCALAPPDATA", ""), "OmniVoice", "hf_cache", "models--Supertone--supertonic-3", "snapshots")
NO_WINDOW = 0x08000000          # CREATE_NO_WINDOW


def log(*a) -> None:
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + " ".join(str(x) for x in a)
    try:
        if os.path.exists(LOG) and os.path.getsize(LOG) > 2_000_000:
            os.replace(LOG, LOG + ".old")
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass
    if sys.stdout and "--once" in sys.argv:
        print(line, flush=True)


def token() -> str:
    try:
        return open(TOKEN_FILE, encoding="utf-8-sig").read().strip()
    except OSError:
        return ""


# ------------------------------------------------------------ http

def _req(method: str, url: str, body: bytes | None = None, headers: dict | None = None, timeout: int = 60):
    r = urllib.request.Request(url, data=body, method=method, headers={"User-Agent": f"settle-laptop/{VERSION}", **(headers or {})})
    with urllib.request.urlopen(r, timeout=timeout) as resp:
        return resp.read(), resp.headers.get("Content-Type", "")


def server(method: str, path: str, data=None, raw: bytes | None = None, ctype: str | None = None, timeout: int = 60):
    headers = {"X-Laptop-Token": token()}
    body = raw
    if data is not None:
        body, headers["Content-Type"] = json.dumps(data).encode(), "application/json"
    elif ctype:
        headers["Content-Type"] = ctype
    out, _ = _req(method, SERVER + path, body, headers, timeout)
    return json.loads(out or b"{}")


def multipart(fields: dict, files: dict | None = None) -> tuple[bytes, str]:
    b = "----settle" + uuid.uuid4().hex
    parts = []
    for k, v in fields.items():
        if v is None:
            continue
        parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    for k, (name, data, ct) in (files or {}).items():
        parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\n'
                     f'Content-Type: {ct}\r\n\r\n'.encode() + data + b"\r\n")
    parts.append(f"--{b}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={b}"


# ------------------------------------------------------------ VoiceStudio

def studio_get(path: str, timeout: int = 10):
    out, _ = _req("GET", STUDIO + path, timeout=timeout)
    return json.loads(out or b"null")


def studio_post(path: str, data: dict, timeout: int = 900):
    out, _ = _req("POST", STUDIO + path, json.dumps(data).encode(), {"Content-Type": "application/json"}, timeout)
    return json.loads(out or b"null")


def studio_state() -> dict:
    """Is VoiceStudio running, on what, with its model ready?"""
    try:
        h = studio_get("/health", 5)
    except Exception:
        return {"ok": False, "msg": "VoiceStudio isn't running"}
    st = {"ok": h.get("status") == "ok", "device": h.get("device"), "engine": h.get("engine"),
          "version": h.get("version")}
    try:
        models = studio_get("/models", 15).get("models", [])
        tts = [m for m in models if m.get("role") == "TTS" and m.get("required")]
        st["model_ready"] = bool(tts) and all(m.get("installed") for m in tts)
    except Exception:
        st["model_ready"] = None
    return st


def start_studio() -> None:
    """Start VoiceStudio's backend if it isn't running - its terminal tool
    starts it in the background when a command needs it."""
    if os.path.exists(CLI):
        try:
            subprocess.run([CLI, "voices", "list"], capture_output=True, timeout=180, creationflags=NO_WINDOW)
        except Exception as e:
            log("couldn't start VoiceStudio:", e)


def studio_voices() -> list[dict]:
    out = [{"id": f"rx:{k}", "name": v["name"], "language": v.get("language", "English"), "kind": "ready-made",
            "gender": "male"} for k, v in RECIPES.items()]
    for p in studio_get("/profiles", 15) or []:
        if p.get("name") in KEEP_STUDIO:
            out.append({"id": p.get("id"), "name": p.get("name"), "language": p.get("language"), "kind": p.get("kind")})
    return out


_ffmpeg = None


def ffmpeg() -> str | None:
    global _ffmpeg
    if _ffmpeg and os.path.exists(_ffmpeg):
        return _ffmpeg
    try:
        r = subprocess.run([CLI, "--json", "diagnostics", "media-tools"], capture_output=True, timeout=60,
                           creationflags=NO_WINDOW)
        j = json.loads(r.stdout or b"{}")
        tools = j.get("tools") or {}
        p = ((tools.get("ffmpeg") or {}).get("path")) if isinstance(tools, dict) else None
        if not p:
            for t in (tools if isinstance(tools, list) else tools.values()):
                if isinstance(t, dict) and t.get("tool") == "ffmpeg":
                    p = t.get("path")
        _ffmpeg = p if p and os.path.exists(p) else None
    except Exception as e:
        log("no ffmpeg:", e)
    return _ffmpeg


def to_mp3(wav: bytes, warm: bool = False) -> bytes:
    exe = ffmpeg()
    if not exe:
        raise RuntimeError("VoiceStudio's ffmpeg wasn't found")
    with tempfile.TemporaryDirectory() as d:
        src, dst = os.path.join(d, "in.wav"), os.path.join(d, "out.mp3")
        with open(src, "wb") as f:
            f.write(wav)
        subprocess.run([exe, "-y", "-loglevel", "error", "-i", src, "-ac", "1", *(["-af", WARM] if warm else []),
                        "-codec:a", "libmp3lame", "-b:a", "64k", dst], check=True, capture_output=True, timeout=120, creationflags=NO_WINDOW)
        with open(dst, "rb") as f:
            return f.read()


def _wav_secs(wav: bytes) -> float:
    try:
        import io
        import wave
        with wave.open(io.BytesIO(wav)) as w:
            return w.getnframes() / float(w.getframerate())
    except Exception:
        return 0.0


class Supertonic:
    """supertonic_worker.py kept running (loading the model takes a few
    seconds); one sentence at a time, shared by both slots."""

    def __init__(self):
        self.lock = threading.Lock()
        self.proc = None

    def _start(self):
        snaps = sorted(os.listdir(ST_MODELS)) if os.path.isdir(ST_MODELS) else []
        if not os.path.exists(ST_PY) or not snaps:
            raise RuntimeError("Supertonic-3 isn't installed in VoiceStudio (Settings -> Models)")
        self.proc = subprocess.Popen([ST_PY, "-I", os.path.join(HERE, "supertonic_worker.py"), os.path.join(ST_MODELS, snaps[-1])],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                     text=True, encoding="utf-8", creationflags=NO_WINDOW)
        ready = json.loads(self._line(240) or "{}")
        if not ready.get("ready"):
            raise RuntimeError("Supertonic-3 didn't start")

    def _line(self, secs: float) -> str:
        """The worker's next answer - or, when it goes quiet (it has hung for
        good before, and every book waited behind it), stop it; the next
        sentence starts a fresh one."""
        box: list = []
        t = threading.Thread(target=lambda: box.append(self.proc.stdout.readline()), daemon=True)
        t.start()
        t.join(secs)
        if not box:
            try:
                self.proc.kill()
            except Exception:
                pass
            self.proc = None
            raise RuntimeError(f"Supertonic-3 gave no answer in {int(secs)} s - starting it again")
        return box[0]

    def speak(self, text: str, lang: str, voice: str, speed: float) -> bytes:
        with self.lock:
            if not self.proc or self.proc.poll() is not None:
                self._start()
            with tempfile.TemporaryDirectory() as d:
                out = os.path.join(d, "s.wav")
                self.proc.stdin.write(json.dumps({"text": text, "lang": lang, "voice": voice, "speed": speed,
                                                  "out": out}, ensure_ascii=False) + "\n")
                self.proc.stdin.flush()
                ans = json.loads(self._line(120 + len(text) / 5) or "{}")
                if not ans.get("ok"):
                    raise RuntimeError("Supertonic-3: " + str(ans.get("error") or "no answer"))
                with open(out, "rb") as f:
                    return f.read()


SUPERTONIC = Supertonic()
_profile_ids: dict[str, str] = {}


def profile_id(name: str) -> str:
    """A saved VoiceStudio voice's id, by its name."""
    if name not in _profile_ids:
        for p in studio_get("/profiles", 15) or []:
            _profile_ids[p.get("name")] = p.get("id")
    if not _profile_ids.get(name):
        raise RuntimeError(f"VoiceStudio has no voice called {name}")
    return _profile_ids[name]


def is_warm(voice: str) -> bool:
    return bool(RECIPES.get(voice[3:], {}).get("warm")) if voice.startswith("rx:") else False


def speak(voice: str, text: str, language: str = "Auto") -> bytes:
    """One sentence as WAV from VoiceStudio, in a saved voice or a ready-made one."""
    if voice.startswith("rx:"):
        rc = RECIPES.get(voice[3:])
        if not rc:
            raise RuntimeError(f"Unknown voice {voice}")
        if rc.get("supertonic"):
            return SUPERTONIC.speak(text, rc["lang"], rc["supertonic"], rc.get("speed", 1.0))
        fields = {"text": text, "language": "English"}
        if rc.get("profile"):
            fields["profile_id"] = profile_id(rc["profile"])
        if rc.get("engine"):
            fields["engine"] = rc["engine"]
        if rc.get("preset"):
            fields["preset_voice"] = rc["preset"]
        if rc.get("instruct"):
            fields["instruct"] = rc["instruct"]
        if rc.get("seed") is not None:
            fields["seed"] = str(rc["seed"])
        if rc.get("speed"):
            fields["speed"] = str(rc["speed"])
        if rc.get("slow"):
            fields["duration"] = f"{max(0.8, len(text) / 18.0) * rc['slow']:.2f}"
    else:
        fields = {"text": text, "profile_id": voice, "language": language or "Auto"}
    body, ct = multipart(fields)
    out, rtype = _req("POST", STUDIO + "/generate", body, {"Content-Type": ct}, timeout=1800)
    if rtype.startswith("audio/") or out[:4] == b"RIFF":
        return out
    j = json.loads(out or b"{}")         # some builds answer with where the take is
    for k in ("audio_url", "url", "path", "file"):
        v = j.get(k) if isinstance(j, dict) else None
        if isinstance(v, str) and v:
            if v.startswith("/"):
                return _req("GET", STUDIO + v, timeout=120)[0]
            if os.path.exists(v):
                return open(v, "rb").read()
    raise RuntimeError("VoiceStudio answered without audio: " + out[:200].decode("utf-8", "replace"))


def lang_of(text: str) -> str:
    dev = sum("\u0900" <= ch <= "\u097f" for ch in text)
    return "Hindi" if dev > len(text) * 0.3 else "Auto"


# ------------------------------------------------------------ keeping Windows awake while it works

ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001


def stay_awake(on: bool) -> None:
    try:
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if on else 0))
    except Exception:
        pass


# ------------------------------------------------------------ what the app asks

def do_request(r: dict) -> None:
    rid, kind = r["id"], r["kind"]
    log("request", rid, kind)
    try:
        if kind == "preview":
            wav = speak(r["voice"], r["text"], r.get("language") or lang_of(r["text"]))
            body, ct = multipart({"result": json.dumps({"ok": True})},
                                 {"audio": ("preview.mp3", to_mp3(wav, is_warm(r["voice"])), "audio/mpeg")})
        elif kind == "design":
            d = studio_post("/design/describe", {"description": r["description"]}, 60)
            attrs = {k: v for k, v in (d.get("attrs") or {}).items() if v and v != "Auto"}
            if not attrs:
                raise RuntimeError("No voice traits recognised - try words like male, female, deep, young, elderly, low pitch, British, Indian")
            fields = {"name": r["name"], "kind": "design", "vd_states": json.dumps(d.get("attrs") or {}),
                      "instruct": d.get("instruct") or "", "description": r["description"],
                      "language": r.get("language") or "Auto"}
            body, ct = multipart(fields)
            out, _ = _req("POST", STUDIO + "/profiles", body, {"Content-Type": ct}, timeout=1800)
            prof = json.loads(out or b"{}")
            res = {"ok": True, "voice": prof.get("id"), "name": prof.get("name") or r["name"],
                   "traits": d.get("instruct"), "unmatched": d.get("unmatched") or []}
            files = None
            if r.get("text") and prof.get("id"):
                wav = speak(prof["id"], r["text"], lang_of(r["text"]))
                files = {"audio": ("preview.mp3", to_mp3(wav), "audio/mpeg")}
            body, ct = multipart({"result": json.dumps(res)}, files)
        else:
            body, ct = multipart({"result": json.dumps({"error": f"unknown request {kind}"})})
    except Exception as e:
        log("request failed", rid, e)
        body, ct = multipart({"result": json.dumps({"error": str(e)[:300]})})
    server("POST", f"/laptop/requests/{rid}/done", raw=body, ctype=ct, timeout=120)


# ------------------------------------------------------------ the loop

class Helper:
    """The main thread says hello and answers requests; SLOTS worker threads
    each make one book - the first SLOTS jobs the server lists (the one
    being listened to comes first)."""

    def __init__(self):
        self.lock = threading.Lock()
        self.speed = None
        self.last_hello = 0.0
        self.jobs: list[dict] = []
        self.requests: list[dict] = []
        self.studio: dict = {}
        self.taken: dict[int, int] = {}          # slot -> job id it's making
        self.next_openings = 0.0

    def ready(self) -> bool:
        return bool(self.studio.get("ok")) and self.studio.get("model_ready") is not False

    def hello(self) -> None:
        self.studio = studio_state()
        if not self.studio.get("ok"):
            start_studio()
            self.studio = studio_state()
        voices = []
        if self.studio.get("ok"):
            try:
                voices = studio_voices()
            except Exception as e:
                log("couldn't list voices:", e)
        with self.lock:
            making = list(self.taken.values())
        ans = server("POST", "/laptop/hello", {"studio": self.studio, "voices": voices,
                                               "making": making[0] if making else None, "making_all": making,
                                               "speed": self.speed, "helper": VERSION}, timeout=30)
        with self.lock:
            self.requests += ans.get("requests") or []
            # a job in a voice that's no longer offered waits, untouched; the
            # fast ready-made voices go first (after the one being listened to)
            offered = {v["id"] for v in voices}
            jobs = [j for j in ans.get("jobs") or [] if j.get("voice") in offered]
            self.jobs = sorted(jobs, key=lambda j: (not j.get("live"), not str(j["voice"]).startswith("rx:")))
        self.last_hello = time.time()

    def top(self) -> list[dict]:
        """The one job to make now: the book being listened to (the
        sentences just ahead of the reader), else the one book picked in the
        app to be made - the server keeps only one of those going."""
        live = [j for j in self.jobs if j.get("live")]
        return (live or self.jobs)[:1]

    def wanted(self, job_id: int) -> bool:
        with self.lock:
            return any(j["id"] == job_id for j in self.top())

    def pick(self, slot: int) -> dict | None:
        with self.lock:
            busy = {v for k, v in self.taken.items() if k != slot}
            for j in self.top():
                if j["id"] not in busy:
                    self.taken[slot] = j["id"]
                    return j
            self.taken.pop(slot, None)
            return None

    def run_job(self, job: dict) -> bool:
        """Make the next few sentences of a job; False when there's nothing left."""
        w = server("GET", f"/laptop/work/{job['id']}?n=6", timeout=60)
        items = w.get("items") or []
        if not items:
            return False
        for it in items:
            t0 = time.time()
            try:
                wav = speak(job["voice"], it["text"], lang_of(it["text"]))
            except Exception as e:           # the studio couldn't read it: skip it, the rest goes on
                log("sentence failed", job["id"], it["i"], e)
                try:
                    server("POST", f"/laptop/work/{job['id']}/{it['i']}/fail", {"error": str(e)[:300]})
                except Exception:
                    pass
                continue
            try:
                secs = _wav_secs(wav)
                server("PUT", f"/laptop/work/{job['id']}/{it['i']}", raw=to_mp3(wav, is_warm(job["voice"])),
                       ctype="audio/mpeg", timeout=120)
                if secs:
                    self.speed = round(secs / max(0.1, time.time() - t0), 2)
            except urllib.error.HTTPError as e:
                if e.code in (401, 404):
                    raise
                log("upload failed", job["id"], it["i"], e)
            except Exception as e:
                log("upload failed", job["id"], it["i"], e)
            if not self.wanted(job["id"]):
                break                    # paused, deleted, or another book is being listened to
        return True

    def openings(self) -> None:
        """Nothing to make: the first sentences of books not made yet, so
        pressing play on any of them starts at once. Checked every few
        minutes; stops as soon as a book is asked for."""
        if time.time() < self.next_openings:
            return
        self.next_openings = time.time() + 300
        items = (server("GET", "/laptop/openings", timeout=60) or {}).get("items") or []
        for it in items:
            if self.jobs:
                self.next_openings = 0.0         # back to it once the book is made
                return
            try:
                wav = speak(it["voice"], it["text"], lang_of(it["text"]))
                body, ct = multipart({"voice": it["voice"], "text": it["text"]},
                                     {"audio": ("s.mp3", to_mp3(wav, is_warm(it["voice"])), "audio/mpeg")})
                server("POST", "/laptop/openings", raw=body, ctype=ct, timeout=60)
            except Exception as e:
                log("opening failed:", type(e).__name__, str(e)[:120])
        if items:
            self.next_openings = time.time() + 30   # more may be left - a batch is 30

    def worker(self, slot: int) -> None:
        if slot == 0:
            try:
                SUPERTONIC.speak("Ready.", "en", "M1", 1.0)   # load the model now, not on the first press of play
            except Exception as e:
                log("supertonic warm-up failed:", e)
        while True:
            job = self.pick(slot) if token() and self.ready() else None
            if not job:
                if slot == 0 and token() and self.ready():
                    try:
                        self.openings()
                    except Exception as e:
                        log("openings failed:", type(e).__name__, e)
                time.sleep(1)
                continue
            try:
                while self.wanted(job["id"]) and self.run_job(job):
                    pass
                time.sleep(1)            # done or let go: the next hello says what's next
            except urllib.error.HTTPError as e:
                log("slot", slot, "server said", e.code)
                time.sleep(60 if e.code == 401 else 10)
            except Exception as e:
                log("slot", slot, "failed:", type(e).__name__, e)
                time.sleep(10)
            finally:
                with self.lock:
                    self.taken.pop(slot, None)

    def round(self) -> None:
        self.hello()
        while True:
            with self.lock:
                if not self.requests:
                    break
                r = self.requests.pop(0)
            do_request(r)
        with self.lock:
            busy = bool(self.taken)
        stay_awake(busy)


# ------------------------------------------------------------ your own audiobooks
#
# Folders of MP3s found on this laptop are listed in Laptop studio; a folder
# picked there for a book is listened to (Whisper, in VoiceStudio's Python),
# matched to the book's text and sent as it is - see audiobook_sync.py.

VS_PY = os.path.join(os.environ.get("APPDATA", ""), "VoiceStudio", "runtime", "project", ".venv", "Scripts", "python.exe")
WHISPER = os.path.join(HERE, "whisper-base.en")
BOOKS_CACHE = os.path.join(HERE, "audiobooks")
LOOK_IN = [os.path.join(os.path.expanduser("~"), d) for d in ("Downloads", "Music", "Desktop", "Documents")]
AB_PROGRESS: dict = {}
_ab_folders: list = []
_ab_said = [0.0]


def audio_folders() -> list[dict]:
    """Folders (three levels down at most) holding 3 or more MP3s."""
    out = []
    for top in LOOK_IN:
        for root, dirs, files in os.walk(top):
            if root[len(top):].count(os.sep) >= 3:
                dirs[:] = []
            dirs[:] = [d for d in dirs if not d.startswith(".") and d.lower() not in ("node_modules", "venv", ".venv")]
            mp3 = [f for f in files if f.lower().endswith(".mp3")]
            if len(mp3) >= 3:
                mb = sum(os.path.getsize(os.path.join(root, f)) for f in mp3) / 1e6
                out.append({"path": root, "name": os.path.relpath(root, os.path.expanduser("~")), "files": len(mp3), "mb": mb})
    return out[:60]


def ab_status(force: bool = False) -> None:
    if not force and time.time() - _ab_said[0] < 15:
        return
    _ab_said[0] = time.time()
    try:
        server("POST", "/laptop/audiobook/status", {"folders": _ab_folders, "jobs": AB_PROGRESS})
    except Exception as e:
        log("audiobook status:", e)


def make_audiobook(job: dict) -> None:
    import hashlib
    import re as _re
    import audiobook_sync as ab
    bid, folder = job["book_id"], job["folder"]
    key = str(bid)
    asr = os.path.join(BOOKS_CACHE, hashlib.sha1(folder.lower().encode()).hexdigest()[:12], "asr")
    n_files = len(ab.tracks_in(folder))
    began, spent, heard = time.time(), 0.0, 0

    def say(stage, done, total, note="", eta=None):
        AB_PROGRESS[key] = {"stage": stage, "done": done, "total": total, "note": note, "eta_s": eta, "at": int(time.time())}
        ab_status(force=stage != "listening" and stage != "sending" or done == total)

    log("audiobook: listening to", folder, "for book", bid)
    say("listening", 0, n_files)
    p = subprocess.Popen([VS_PY, "-u", os.path.join(HERE, "audiobook_listen.py"), folder, asr, WHISPER],
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                         errors="replace", creationflags=NO_WINDOW)
    last_check = time.time()
    for line in p.stdout:
        m = _re.match(r"track (\d+)/(\d+) (\d+)", line)
        if m:
            k, n, secs = int(m[1]), int(m[2]), int(m[3])
            if secs:
                spent += secs; heard += 1
            eta = int(spent / heard * (n - k)) if heard else None
            say("listening", k, n, "", eta)
        if time.time() - last_check > 120:       # still wanted? (removed in the app: stop)
            last_check = time.time()
            try:
                if not any(w["book_id"] == bid for w in server("GET", "/laptop/audiobook/wanted")):
                    p.kill(); AB_PROGRESS.pop(key, None); log("audiobook: removed in the app, stopped"); return
            except Exception:
                pass
    if p.wait():
        say("error", 0, 0, "Listening stopped - it carries on next time")
        raise RuntimeError("the listener stopped")
    r = ab.send(bid, folder, asr, say)
    say("done", n_files, n_files, f"{r.get('coverage')}% of the words matched")
    log("audiobook: done", bid, r, "in", int(time.time() - began), "s")


def audiobooks_loop() -> None:
    global _ab_folders
    time.sleep(20)
    while True:
        try:
            if token():
                _ab_folders = audio_folders()
                wanted = server("GET", "/laptop/audiobook/wanted")
                for k in list(AB_PROGRESS):
                    if not any(str(w["book_id"]) == k for w in wanted):
                        AB_PROGRESS.pop(k, None)
                ab_status(force=True)
                job = next((w for w in wanted if not w.get("ready") and os.path.isdir(w["folder"])), None)
                if job and os.path.exists(VS_PY):
                    make_audiobook(job)
                    continue
        except Exception as e:
            log("audiobook failed:", type(e).__name__, e)
        time.sleep(60)


def main() -> None:
    if not token():
        log("no token.txt - link this laptop from Books -> Laptop in the app")
        if "--once" in sys.argv:
            return
    h = Helper()
    log("started", VERSION, "server", SERVER)
    if "--once" not in sys.argv:
        for slot in range(SLOTS):
            threading.Thread(target=h.worker, args=(slot,), daemon=True).start()
        threading.Thread(target=audiobooks_loop, daemon=True).start()
    while True:
        try:
            if token():
                h.round()
        except urllib.error.HTTPError as e:
            log("server said", e.code, e.read()[:200])
            if e.code == 401:
                time.sleep(120)
        except Exception as e:
            log("round failed:", type(e).__name__, e)
        if "--once" in sys.argv:
            return
        time.sleep(EVERY if not h.requests else 1)


if __name__ == "__main__":
    main()

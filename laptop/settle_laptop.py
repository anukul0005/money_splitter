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

VERSION = "1.0"
HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.environ.get("SETTLE_SERVER", "https://www.settle0.in.net/api").rstrip("/")
STUDIO = os.environ.get("VOICESTUDIO_URL", "http://127.0.0.1:3900").rstrip("/")
CLI = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "VoiceStudio", "resources", "cli", "voicestudio.exe")
TOKEN_FILE = os.path.join(HERE, "token.txt")
LOG = os.path.join(HERE, "helper.log")
EVERY = 20                      # seconds between hellos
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
    out = []
    for p in studio_get("/profiles", 15) or []:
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


def to_mp3(wav: bytes) -> bytes:
    exe = ffmpeg()
    if not exe:
        raise RuntimeError("VoiceStudio's ffmpeg wasn't found")
    with tempfile.TemporaryDirectory() as d:
        src, dst = os.path.join(d, "in.wav"), os.path.join(d, "out.mp3")
        with open(src, "wb") as f:
            f.write(wav)
        subprocess.run([exe, "-y", "-loglevel", "error", "-i", src, "-ac", "1", "-codec:a", "libmp3lame",
                        "-b:a", "64k", dst], check=True, capture_output=True, timeout=120, creationflags=NO_WINDOW)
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


def speak(voice: str, text: str, language: str = "Auto") -> bytes:
    """One sentence as WAV from VoiceStudio, in a saved voice."""
    body, ct = multipart({"text": text, "profile_id": voice, "language": language or "Auto"})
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
            body, ct = multipart({"result": json.dumps({"ok": True})}, {"audio": ("preview.mp3", to_mp3(wav), "audio/mpeg")})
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
    def __init__(self):
        self.making = None
        self.speed = None
        self.last_hello = 0.0
        self.jobs: list[dict] = []
        self.requests: list[dict] = []
        self.studio: dict = {}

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
        ans = server("POST", "/laptop/hello", {"studio": self.studio, "voices": voices, "making": self.making,
                                               "speed": self.speed, "helper": VERSION}, timeout=30)
        self.requests += ans.get("requests") or []
        self.jobs = ans.get("jobs") or []
        self.last_hello = time.time()

    def maybe_hello(self) -> None:
        if time.time() - self.last_hello >= EVERY:
            self.hello()

    def run_requests(self) -> None:
        while self.requests:
            do_request(self.requests.pop(0))

    def run_job(self, job: dict) -> bool:
        """Make the next few sentences of a job; False when there's nothing left."""
        w = server("GET", f"/laptop/work/{job['id']}?n=6", timeout=60)
        items = w.get("items") or []
        if not items:
            return False
        self.making = job["id"]
        for it in items:
            t0 = time.time()
            try:
                wav = speak(job["voice"], it["text"], lang_of(it["text"]))
                secs = _wav_secs(wav)
                server("PUT", f"/laptop/work/{job['id']}/{it['i']}", raw=to_mp3(wav), ctype="audio/mpeg", timeout=120)
                if secs:
                    self.speed = round(secs / max(0.1, time.time() - t0), 2)
            except urllib.error.HTTPError as e:
                if e.code in (401, 404):
                    raise
                log("upload failed", job["id"], it["i"], e)
            except Exception as e:
                log("sentence failed", job["id"], it["i"], e)
                try:
                    server("POST", f"/laptop/work/{job['id']}/{it['i']}/fail", {"error": str(e)[:300]})
                except Exception:
                    pass
            self.maybe_hello()
            if self.requests:            # a preview is waiting on someone - do it between sentences
                self.run_requests()
            if not any(j["id"] == job["id"] for j in self.jobs):
                break                    # paused or deleted in the app
        return True

    def round(self) -> None:
        self.hello()
        self.run_requests()
        if not self.studio.get("ok") or self.studio.get("model_ready") is False:
            return
        busy = False
        for job in list(self.jobs):
            while any(j["id"] == job["id"] for j in self.jobs) and self.run_job(job):
                busy = True
                stay_awake(True)
        self.making = None
        if not busy:
            stay_awake(False)


def main() -> None:
    if not token():
        log("no token.txt - link this laptop from Books -> Laptop in the app")
        if "--once" in sys.argv:
            return
    h = Helper()
    log("started", VERSION, "server", SERVER)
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
        time.sleep(EVERY)


if __name__ == "__main__":
    main()

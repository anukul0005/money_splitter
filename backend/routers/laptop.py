"""The owner's laptop as a narrator: a helper on it (laptop/settle_laptop.py)
makes books' audio with the voice studio installed there and uploads it, so
voices too heavy for the server can read books here.

The server can't reach the laptop, so the laptop calls in: every ~20 s it
says hello (its token in X-Laptop-Token) with the studio's state and its
voices, and gets back what's asked of it - previews, voices to design, and
books to read. It's "up" while it has said hello in the last LIVE seconds.

Audio is kept on the server (DATA/laptop, apart from the server's own cache,
which is pruned), so a book made overnight plays when the laptop is off.

Used by books.py too: the laptop's voices join the narrator list as
"lap:<voice id>", and preparing a book in one hands it to the laptop."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth import current_user
from database import get_db
from models import Book, Laptop, LaptopJob, LaptopRequest, User

router = APIRouter(prefix="/laptop", tags=["laptop"])

LIVE = 75                          # seconds since its last hello for the laptop to count as up
DATA = os.path.join(os.environ.get("TTS_DIR") or os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".cache", "tts"), "laptop")
MAX_AUDIO = 8 * 1024 * 1024        # one sentence's MP3
MAX_TEXTS = 30000                  # sentences in one job
STUCK = timedelta(minutes=10)      # a request picked up and never answered is offered again
UNREAD = timedelta(days=60)        # laptop audio of a book not opened this long is cleared, to save space


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(t):
    return t.replace(tzinfo=timezone.utc) if t is not None and t.tzinfo is None else t


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _key(user_id: int, voice: str, text: str) -> str:
    return hashlib.sha1(f"lap|{user_id}|{voice}|{' '.join(text.split())}".encode()).hexdigest()


def audio_path(user_id: int, voice: str, text: str) -> str:
    k = _key(user_id, voice, text)
    return os.path.join(DATA, str(user_id), k[:2], k + ".mp3")


def _preview_path(user_id: int, req_id: int) -> str:
    return os.path.join(DATA, str(user_id), "previews", f"{req_id}.mp3")


def _state(lp: Laptop | None) -> dict:
    try:
        return json.loads(lp.state_json or "{}") if lp else {}
    except ValueError:
        return {}


def is_up(lp: Laptop | None) -> bool:
    seen = _aware(lp.last_seen) if lp else None
    return bool(seen and (_now() - seen).total_seconds() < LIVE)


def _mine(db: Session, me: User) -> Laptop | None:
    return db.query(Laptop).filter(Laptop.user_id == me.id).first()


# ------------------------------------------------------------ for books.py

def _lang_of(language: str | None) -> str:
    l = (language or "").lower()
    return "hi" if l in ("hindi", "hi") else "en" if l in ("english", "en") else "both"


def voices(db: Session, me: User) -> list[dict]:
    """The laptop's voices for the narrator list - kept while it's off, so
    what it has already made still plays."""
    lp = _mine(db, me)
    hidden = hidden_voices(me.id)
    out = []
    for v in _state(lp).get("voices") or []:
        if v.get("id") in hidden:
            continue                     # a ready-made voice left out of the reader in Laptop studio
        out.append({"id": f"lap:{v['id']}", "label": v.get("name") or "Laptop voice", "gender": v.get("gender"),
                    "accent": "", "provider": "Laptop", "bucket": "Laptop",
                    # a voice saved as Hindi (Kathavachak) is offered for Hindi books only,
                    # an English one (the British voices) for English books only
                    "lang": _lang_of(v.get("language")),
                    "up": is_up(lp)})
    return out


def voice_name(db: Session, me: User, voice: str) -> str:
    for v in _state(_mine(db, me)).get("voices") or []:
        if v.get("id") == voice:
            return v.get("name") or voice
    return voice


def _job(db: Session, me: User, book_id: int, voice: str) -> LaptopJob | None:
    return (db.query(LaptopJob).filter(LaptopJob.user_id == me.id, LaptopJob.book_id == book_id,
                                       LaptopJob.voice == voice).order_by(LaptopJob.id.desc()).first())


def _advance(job: LaptopJob, texts: list[str] | None = None) -> None:
    """Move the cursor past every sentence that's made (or failed), counting
    the made ones - so a sentence is counted once, whoever made it."""
    texts = texts if texts is not None else json.loads(job.texts_json)
    failed = set(json.loads(job.failed_json or "[]"))
    while job.cursor < job.total:
        i = job.cursor
        if i in failed:
            pass
        elif os.path.exists(audio_path(job.user_id, job.voice, texts[i])):
            job.done += 1
        else:
            break
        job.cursor += 1
    if job.cursor >= job.total and job.status == "making":
        job.status = "done"


# How fast each job is really going: when its last sentences arrived. Kept
# in memory - after a restart the speed shows again within a few sentences.
_ARRIVED: dict[int, list[float]] = {}


def _arrived(job_id: int) -> None:
    import time
    t = _ARRIVED.setdefault(job_id, [])
    t.append(time.time())
    del t[:-40]


def _pace(job: LaptopJob) -> dict:
    """Sentences a minute over the last few, and the time the rest will take."""
    import time
    t = _ARRIVED.get(job.id) or []
    if len(t) < 2 or time.time() - t[-1] > 900:
        return {"per_min": None, "eta_s": None}
    per_min = (len(t) - 1) / max(1e-6, (t[-1] - t[0]) / 60)
    left = max(0, job.total - job.done - len(json.loads(job.failed_json or "[]")))
    return {"per_min": round(per_min, 2), "eta_s": int(left / per_min * 60) if per_min else None}


def progress(db: Session, me: User, book_id: int, voice: str) -> dict:
    """In the shape tts.progress gives, so the reader shows it the same way."""
    lp = _mine(db, me)
    job = _job(db, me, book_id, voice)
    out = {"status": "ready" if is_up(lp) else "off", "speed": None, "laptop": True, "up": is_up(lp)}
    if job:
        failed = len(json.loads(job.failed_json or "[]"))
        # a skipped line ("( 2 )") counts as finished, so a whole book reaches 100%
        out.update(total=job.total, done=min(job.total, job.done + failed), failed=failed, book=True, job=job.id,
                   whole=job.id in _whole_jobs(me.id), paused=job.status == "paused", stopped=job.status == "stopped",
                   waiting=0 if job.status != "making" else max(0, job.total - job.cursor),
                   error=job.error if job.status != "done" else None, **_pace(job))
    return out


def _whole_jobs(user_id: int) -> set[int]:
    """Jobs the owner asked to make whole (the rest of the book), as against
    the sentences made just ahead while listening - kept in prefs.json."""
    v = voice_prefs(user_id).get("whole")
    return set(v) if isinstance(v, list) else set()


def _mark_whole(user_id: int, job_id: int) -> None:
    whole = _whole_jobs(user_id) | {job_id}
    prefs = voice_prefs(user_id) | {"whole": sorted(whole)}
    os.makedirs(os.path.dirname(_prefs_path(user_id)), exist_ok=True)
    json.dump(prefs, open(_prefs_path(user_id), "w", encoding="utf-8"))


def only_this(db: Session, me: User, job: LaptopJob) -> None:
    """One book is made at a time: the one just started; any other being
    made is paused (the caller commits)."""
    for other in db.query(LaptopJob).filter(LaptopJob.user_id == me.id, LaptopJob.status == "making",
                                            LaptopJob.id != job.id).all():
        other.status, other.updated_at = "paused", _now()


def add_texts(db: Session, me: User, book: Book, voice: str, texts: list[str], only: bool = False) -> dict:
    """Hand the laptop these sentences of the book to read in `voice` - added
    to its job for this book and voice, or a new one."""
    clean = [" ".join(t.split()) for t in texts if t and t.strip()]
    job = _job(db, me, book.id, voice)
    if job:
        have = json.loads(job.texts_json)
        seen = set(have)
        more = [t for t in clean if t not in seen and not seen.add(t)][: max(0, MAX_TEXTS - len(have))]
        if more:
            have += more
            job.texts_json = json.dumps(have, ensure_ascii=False)
            job.total = len(have)
            if job.status == "done":
                job.status = "making"
        _advance(job, have)
    else:
        seen = set()
        uniq = [t for t in clean if t not in seen and not seen.add(t)][:MAX_TEXTS]
        job = LaptopJob(user_id=me.id, book_id=book.id, voice=voice, voice_name=voice_name(db, me, voice),
                        texts_json=json.dumps(uniq, ensure_ascii=False), total=len(uniq), cursor=0, done=0,
                        status="making")
        db.add(job)
        _advance(job, uniq)
    if only:
        if job.status in ("paused", "stopped") and job.cursor < job.total:
            job.status = "making"
        db.flush()
        only_this(db, me, job)
        _mark_whole(me.id, job.id)
    job.updated_at = _now()
    db.commit()
    return progress(db, me, book.id, voice)


# ------------------------------------------------------------ the app

@router.get("")
def overview(db: Session = Depends(get_db), me: User = Depends(current_user)):
    lp = _mine(db, me)
    jobs = (db.query(LaptopJob, Book.title).join(Book, Book.id == LaptopJob.book_id)
            .filter(LaptopJob.user_id == me.id).order_by(LaptopJob.id.desc()).limit(50).all())
    st = _state(lp)
    seen = _aware(lp.last_seen) if lp else None
    reqs = (db.query(LaptopRequest).filter(LaptopRequest.user_id == me.id)
            .order_by(LaptopRequest.id.desc()).limit(10).all())
    return {
        "linked": bool(lp), "up": is_up(lp),
        "last_seen": seen.isoformat() if seen else None,
        "studio": st.get("studio") or {}, "voices": st.get("voices") or [], "making": st.get("making"),
        "speed": st.get("speed"), "helper": st.get("helper"), "making_all": st.get("making_all") or [],
        "shown": sorted(shown_voices(me.id, st.get("voices"))),
        "jobs": [{"id": j.id, "book_id": j.book_id, "title": t, "voice": j.voice, "voice_name": j.voice_name or j.voice,
                  "total": j.total, "done": min(j.total, j.done + len(json.loads(j.failed_json or "[]"))),
                  "failed": len(json.loads(j.failed_json or "[]")),
                  "status": j.status, "error": j.error, **(_pace(j) if j.status == "making" else {}),
                  "updated_at": _aware(j.updated_at).isoformat() if j.updated_at else None} for j, t in jobs],
        "requests": [_req_out(r) for r in reqs],
    }


@router.post("/link")
def link(db: Session = Depends(get_db), me: User = Depends(current_user)):
    """A new token for the laptop's helper, shown once. Replaces any before it."""
    token = "stl_" + secrets.token_urlsafe(32)
    lp = _mine(db, me)
    if lp:
        lp.token_hash, lp.last_seen = _hash(token), None
    else:
        db.add(Laptop(user_id=me.id, token_hash=_hash(token)))
    db.commit()
    return {"token": token}


@router.delete("/link")
def unlink(db: Session = Depends(get_db), me: User = Depends(current_user)):
    lp = _mine(db, me)
    if lp:
        db.delete(lp)
        db.commit()
    return {"ok": True}


class RequestIn(BaseModel):
    kind: str
    voice: str | None = None
    text: str | None = None
    description: str | None = None
    name: str | None = None
    language: str | None = None


def _req_out(r: LaptopRequest) -> dict:
    return {"id": r.id, "kind": r.kind, "status": r.status, "payload": json.loads(r.payload_json),
            "result": json.loads(r.result_json) if r.result_json else None,
            "created_at": _aware(r.created_at).isoformat() if r.created_at else None}


@router.post("/requests")
def ask(payload: RequestIn, db: Session = Depends(get_db), me: User = Depends(current_user)):
    if not _mine(db, me):
        raise HTTPException(400, "Link your laptop first")
    if payload.kind == "preview":
        text = " ".join((payload.text or "").split())
        if not payload.voice or not text:
            raise HTTPException(400, "Pick a voice and a line to hear")
        body = {"voice": payload.voice, "text": text[:300], "language": payload.language or "Auto"}
    elif payload.kind == "design":
        desc, name = " ".join((payload.description or "").split()), " ".join((payload.name or "").split())
        if not desc or not name:
            raise HTTPException(400, "Describe the voice and give it a name")
        body = {"description": desc[:400], "name": name[:60], "language": payload.language or "Auto",
                "text": " ".join((payload.text or "").split())[:300]}
    else:
        raise HTTPException(400, "Unknown request")
    r = LaptopRequest(user_id=me.id, kind=payload.kind, payload_json=json.dumps(body, ensure_ascii=False))
    db.add(r)
    db.commit()
    return _req_out(r)


@router.get("/requests/{req_id}")
def ask_status(req_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    r = db.get(LaptopRequest, req_id)
    if not r or r.user_id != me.id:
        raise HTTPException(404, "Not found")
    return _req_out(r)


@router.get("/requests/{req_id}/audio")
def ask_audio(req_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    r = db.get(LaptopRequest, req_id)
    path = _preview_path(me.id, req_id)
    if not r or r.user_id != me.id or not os.path.exists(path):
        raise HTTPException(404, "No audio")
    return FileResponse(path, media_type="audio/mpeg")


def _own_job(db: Session, me: User, job_id: int) -> LaptopJob:
    job = db.get(LaptopJob, job_id)
    if not job or job.user_id != me.id:
        raise HTTPException(404, "Not found")
    return job


@router.post("/jobs/{job_id}/pause")
def pause_job(job_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    job = _own_job(db, me, job_id)
    if job.status == "making":
        job.status, job.updated_at = "paused", _now()
        db.commit()
    return {"ok": True}


@router.post("/jobs/{job_id}/stop")
def stop_job(job_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    """No more of this book in the background - what's made stays and plays.
    Playing it again doesn't restart it; only "Make the rest" (resume) does."""
    job = _own_job(db, me, job_id)
    if job.status in ("making", "paused"):
        job.status, job.updated_at = "stopped", _now()
        _FIRST.pop(job.id, None)
        db.commit()
    return {"ok": True}


@router.post("/jobs/{job_id}/resume")
def resume_job(job_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    job = _own_job(db, me, job_id)
    if job.status in ("paused", "stopped"):
        job.status, job.updated_at = "making", _now()
        _advance(job)
        only_this(db, me, job)
        db.commit()
    return {"ok": True}


def clear_all(db: Session, user_id: int) -> dict:
    """Every laptop job of this user and every bit of laptop audio made for
    them (sentences, previews); their voice choices (prefs.json) stay."""
    jobs = db.query(LaptopJob).filter(LaptopJob.user_id == user_id).all()
    for job in jobs:
        _remove(db, job)
    files = 0
    root = os.path.join(DATA, str(int(user_id)))
    for dirpath, _dirs, names in os.walk(root):
        for n in names:
            if n != "prefs.json":
                try:
                    os.remove(os.path.join(dirpath, n))
                    files += 1
                except OSError:
                    pass
    db.commit()
    return {"jobs": len(jobs), "files": files}


@router.delete("/jobs")
def delete_all_jobs(db: Session = Depends(get_db), me: User = Depends(current_user)):
    return clear_all(db, me.id)


def _remove(db: Session, job: LaptopJob) -> None:
    """A job and the audio made for it (the caller commits)."""
    for t in json.loads(job.texts_json):
        try:
            os.remove(audio_path(job.user_id, job.voice, t))
        except OSError:
            pass
    _FIRST.pop(job.id, None)
    whole = _whole_jobs(job.user_id)
    if job.id in whole:
        prefs = voice_prefs(job.user_id) | {"whole": sorted(whole - {job.id})}
        json.dump(prefs, open(_prefs_path(job.user_id), "w", encoding="utf-8"))
    db.delete(job)


_pruned: dict[int, datetime] = {}


def prune_unread(db: Session, user_id: int) -> int:
    """Clear the laptop audio of books this user hasn't opened in UNREAD
    (or, never opened, made that long ago) - at most once a day each.
    The book stays; its audio can be made again."""
    if user_id in _pruned and _now() - _pruned[user_id] < timedelta(days=1):
        return 0
    _pruned[user_id] = _now()
    cut = _now() - UNREAD
    gone = 0
    for job, read_at in (db.query(LaptopJob, Book.read_at).join(Book, Book.id == LaptopJob.book_id)
                         .filter(LaptopJob.user_id == user_id).all()):
        last = max(x for x in (_aware(read_at), _aware(job.updated_at), _aware(job.created_at), cut - timedelta(days=1)) if x)
        if last < cut:
            _remove(db, job)
            gone += 1
    return gone


@router.delete("/jobs/{job_id}")
def delete_job(job_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    """The job and the audio made for it."""
    _remove(db, _own_job(db, me, job_id))
    db.commit()
    return {"ok": True}


@router.get("/jobs/{job_id}/download")
def download_job(job_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    """Everything made so far, in reading order, as one MP3 (MP3 frames join
    end to end)."""
    job = _own_job(db, me, job_id)
    texts = json.loads(job.texts_json)
    book = db.get(Book, job.book_id)
    paths = [p for p in (audio_path(me.id, job.voice, t) for t in texts) if os.path.exists(p)]
    if not paths:
        raise HTTPException(404, "Nothing has been made yet")

    def chunks():
        for p in paths:
            with open(p, "rb") as f:
                yield f.read()
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "", (book.title if book else "book")).strip() or "book"
    full = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "", f"{name} - {job.voice_name or 'laptop'}.mp3")
    ascii_name = full.encode("ascii", "ignore").decode().strip(" -") or "book.mp3"
    from urllib.parse import quote
    return StreamingResponse(chunks(), media_type="audio/mpeg", headers={
        "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(full)}"})


# ------------------------------------------------------------ the laptop's helper

def _laptop(db: Session, token: str | None) -> Laptop:
    lp = db.query(Laptop).filter(Laptop.token_hash == _hash(token or "")).first() if token else None
    if not lp:
        raise HTTPException(401, "This laptop isn't linked - link it again from Books → Laptop")
    return lp


class HelloIn(BaseModel):
    studio: dict = {}
    voices: list[dict] = []
    making: int | None = None
    making_all: list[int] = []
    speed: float | None = None
    helper: str | None = None


@router.post("/hello")
def hello(payload: HelloIn, x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    lp = _laptop(db, x_laptop_token)
    voices = [{"id": str(v.get("id"))[:200], "name": str(v.get("name") or "")[:100],
               "language": str(v.get("language") or "")[:30], "kind": str(v.get("kind") or "")[:20],
               "gender": v.get("gender") if v.get("gender") in ("male", "female") else None}
              for v in payload.voices[:200] if v.get("id")]
    lp.state_json = json.dumps({"studio": payload.studio, "voices": voices, "making": payload.making,
                                "making_all": payload.making_all[:4],
                                "speed": payload.speed, "helper": payload.helper}, ensure_ascii=False)
    lp.last_seen = _now()
    prune_unread(db, lp.user_id)
    reqs = (db.query(LaptopRequest).filter(LaptopRequest.user_id == lp.user_id,
                                          LaptopRequest.status.in_(("waiting", "working")))
            .order_by(LaptopRequest.id).all())
    todo = []
    for r in reqs:
        picked = _aware(r.picked_at)
        if r.status == "waiting" or (picked and _now() - picked > STUCK):
            r.status, r.picked_at = "working", _now()
            todo.append({"id": r.id, "kind": r.kind, **json.loads(r.payload_json)})
    # shortest left first: a short story is done in hours, not after a whole novel
    jobs = sorted(db.query(LaptopJob).filter(LaptopJob.user_id == lp.user_id, LaptopJob.status == "making").all(),
                  key=lambda j: (j.total - j.cursor, j.id))
    # Someone is listening to one of them right now: that one first, marked
    # live - the laptop then makes only it (otherwise the first two at a time).
    jobs.sort(key=lambda j: not _FIRST.get(j.id))
    db.commit()
    return {"requests": todo, "jobs": [{"id": j.id, "voice": j.voice, "left": j.total - j.cursor,
                                        "live": bool(_FIRST.get(j.id))} for j in jobs]}


# ------------------------------------------------------------ one voice for all your Hindi stories
# The owner's pick, per language: "hi" -> a laptop voice id. The reader uses it
# for a Hindi book until another voice is chosen there. A small file per user
# (nothing in the database to migrate).

def _prefs_path(user_id: int) -> str:
    return os.path.join(DATA, str(int(user_id)), "prefs.json")


def voice_prefs(user_id: int) -> dict:
    try:
        return json.load(open(_prefs_path(user_id), encoding="utf-8"))
    except (OSError, ValueError):
        return {}


# The ready-made voices (ids "rx:...", laptop/settle_laptop.py RECIPES) that
# show in the reader's narrator list; the owner picks them in Laptop studio.
def hidden_voices(user_id: int) -> set[str]:
    """Ready-made voices the owner took out of the reader. Every other one
    shows - so a voice added later shows too. (An older "shown" list, which
    left new voices out, is ignored.)"""
    v = voice_prefs(user_id).get("hidden")
    return set(v) if isinstance(v, list) else set()


def shown_voices(user_id: int, voices: list[dict] | None = None) -> set[str]:
    hidden = hidden_voices(user_id)
    return {v["id"] for v in voices or [] if str(v.get("id", "")).startswith("rx:") and v["id"] not in hidden}


class ShownIn(BaseModel):
    voice: str
    shown: bool


@router.post("/voices/shown")
def set_shown(payload: ShownIn, me: User = Depends(current_user)):
    if not payload.voice.startswith("rx:") or len(payload.voice) > 60:
        raise HTTPException(400, "Only the ready-made voices can be hidden")
    hidden = hidden_voices(me.id)
    (hidden.discard if payload.shown else hidden.add)(payload.voice)
    prefs = voice_prefs(me.id) | {"hidden": sorted(hidden)}
    os.makedirs(os.path.dirname(_prefs_path(me.id)), exist_ok=True)
    json.dump(prefs, open(_prefs_path(me.id), "w", encoding="utf-8"))
    return {"hidden": prefs["hidden"]}


def _is_hindi_story(b: Book) -> bool:
    sample = (b.body or "")[:4000]
    dev = sum("\u0900" <= ch <= "\u097f" for ch in sample)
    return b.kind == "story" and dev > len(sample) * 0.3


class QueueIn(BaseModel):
    voice: str                      # the studio's voice id (no "lap:")
    add_classics: bool = False      # also add the Hindi classics (Premchand) not in the library yet


@router.post("/queue-hindi-stories")
def queue_hindi_stories(payload: QueueIn, x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    """From the laptop: read every one of the owner's Hindi short stories in
    this one voice - each whole story handed over (in the reader's own
    sentence pieces), and the voice made the reader's choice for Hindi."""
    import narration_split
    lp = _laptop(db, x_laptop_token)
    me = db.get(User, lp.user_id)
    if payload.voice not in {v.get("id") for v in _state(lp).get("voices") or []}:
        raise HTTPException(400, "That voice isn't on the laptop")
    prefs = voice_prefs(me.id) | {"hi": f"lap:{payload.voice}"}
    os.makedirs(os.path.dirname(_prefs_path(me.id)), exist_ok=True)
    json.dump(prefs, open(_prefs_path(me.id), "w", encoding="utf-8"))
    added = []
    if payload.add_classics:
        from routers import books
        for c in books.CLASSICS:
            if c["kind"] == "story" and any("\u0900" <= ch <= "\u097f" for ch in c["title"]) and not books._classic_copy(db, me, c):
                books.add_classic(c["slug"], db=db, me=me)
                added.append(c["title"])
    out = []
    for b in db.query(Book).filter(Book.owner == me.name, Book.kind == "story").order_by(Book.id).all():
        if not _is_hindi_story(b):
            continue
        texts = narration_split.sentences(b.body)
        p = add_texts(db, me, b, payload.voice, texts)
        out.append({"book": b.title, "sentences": len(texts), "total": p.get("total"), "done": p.get("done")})
    return {"queued": out, "added": added, "default_hi": prefs["hi"]}


# Sentences someone is about to hear, made before the rest of the job: job id
# -> their places in it. Kept in memory (the API runs as one worker); losing
# it on a restart only means the laptop goes back to reading in order.
_FIRST: dict[int, list[int]] = {}
_SAYABLE = re.compile(r"[^\W\d_]")      # a letter, in any script


def add_first(db: Session, me: User, book: Book, voice: str, texts: list[str]) -> dict:
    """These sentences are about to be played: add any the job hasn't got,
    and have the laptop make them next, ahead of the rest."""
    clean = [" ".join(t.split()) for t in texts if t and t.strip()][:50]
    add_texts(db, me, book, voice, clean)
    job = _job(db, me, book.id, voice)
    if job:
        at = {t: i for i, t in enumerate(json.loads(job.texts_json))}
        _FIRST[job.id] = [at[t] for t in clean if t in at]
    return progress(db, me, book.id, voice)


@router.get("/work/{job_id}")
def work(job_id: int, n: int = 8, x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    """The next sentences of a job that aren't made yet."""
    lp = _laptop(db, x_laptop_token)
    job = db.get(LaptopJob, job_id)
    if not job or job.user_id != lp.user_id:
        raise HTTPException(404, "No such job")
    texts = json.loads(job.texts_json)
    _advance(job, texts)
    db.commit()
    if job.status != "making":
        return {"status": job.status, "items": []}
    failed = set(json.loads(job.failed_json or "[]"))
    # Nothing to say ("( 2 )", "* * *"): skipped, not sent - the studio
    # errors on these and the job would wait on them for ever.
    mute = {i for i in range(job.cursor, job.total) if i not in failed and not _SAYABLE.search(texts[i])}
    if mute:
        failed |= mute
        job.failed_json = json.dumps(sorted(failed))
        _advance(job, texts)
        db.commit()
    want = max(1, min(n, 50))
    todo = lambda i: i not in failed and not os.path.exists(audio_path(job.user_id, job.voice, texts[i]))
    # What's about to be heard first, then the rest in order
    first = [i for i in _FIRST.get(job.id, []) if i < job.total and todo(i)]
    _FIRST[job.id] = first
    items = [{"i": i, "text": texts[i]} for i in first[:want]]
    taken, i = {x["i"] for x in items}, job.cursor
    while i < job.total and len(items) < want:
        if i not in taken and todo(i):
            items.append({"i": i, "text": texts[i]})
        i += 1
    return {"status": job.status, "voice": job.voice, "items": items}


# ------------------------------------------------------------ the first sentences of every book
# Made while the laptop has nothing else to do, so pressing play on any book
# starts at once - in the voice the reader picks for it by default.

OPENING = 3                         # sentences of each book


def _opening_texts(b: Book) -> list[str]:
    import narration_split
    head = (b.body or "")[:8000]
    if len(b.body or "") > 8000 and "\n\n" in head:
        head = head[:head.rindex("\n\n")]             # whole paragraphs only, as the reader splits them
    return [t for t in narration_split.sentences(head) if _SAYABLE.search(t)][:OPENING]


def _is_hindi(b: Book) -> bool:
    sample = (b.body or "")[:4000]
    return sum("\u0900" <= ch <= "\u097f" for ch in sample) > len(sample) * 0.3


@router.get("/openings")
def openings(x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    """The first sentences of the owner's books not made yet, each in its
    book's default laptop voice (English: Supertonic English; Hindi: the
    Hindi choice)."""
    lp = _laptop(db, x_laptop_token)
    me = db.get(User, lp.user_id)
    offered = {v.get("id") for v in _state(lp).get("voices") or []}
    hi = (voice_prefs(me.id).get("hi") or "")[4:]
    out = []
    for b in db.query(Book).filter(Book.owner == me.name).order_by(Book.id.desc()).all():
        voice = (hi if hi in offered else "rx:st-m1-hi") if _is_hindi(b) else "rx:st-m1-en"
        if voice not in offered:
            continue
        for t in _opening_texts(b):
            t = " ".join(t.split())
            if not os.path.exists(audio_path(me.id, voice, t)):
                out.append({"voice": voice, "text": t})
        if len(out) >= 30:
            break
    return {"items": out}


@router.post("/openings")
async def opening_made(voice: str = Form(...), text: str = Form(...), audio: UploadFile = File(...),
                       x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    lp = _laptop(db, x_laptop_token)
    if voice not in {v.get("id") for v in _state(lp).get("voices") or []} or len(text) > 600:
        raise HTTPException(400, "Not an opening this laptop makes")
    body = await audio.read()
    if not body or len(body) > MAX_AUDIO or not (body[:3] == b"ID3" or body[0] == 0xFF):
        raise HTTPException(400, "Send one sentence as MP3")
    path = audio_path(lp.user_id, voice, " ".join(text.split()))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".part", "wb") as f:
        f.write(body)
    os.replace(path + ".part", path)
    return {"ok": True}


@router.put("/work/{job_id}/{i}")
async def upload(job_id: int, i: int, request: Request, x_laptop_token: str | None = Header(None),
                 db: Session = Depends(get_db)):
    lp = _laptop(db, x_laptop_token)
    job = db.get(LaptopJob, job_id)
    if not job or job.user_id != lp.user_id:
        raise HTTPException(404, "No such job")
    texts = json.loads(job.texts_json)
    if not 0 <= i < len(texts):
        raise HTTPException(400, "No such sentence")
    body = await request.body()
    if not body or len(body) > MAX_AUDIO or not (body[:3] == b"ID3" or body[0] == 0xFF):
        raise HTTPException(400, "Send one sentence as MP3")
    path = audio_path(job.user_id, job.voice, texts[i])
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".part", "wb") as f:
        f.write(body)
    os.replace(path + ".part", path)
    job.error, job.updated_at = None, _now()
    _arrived(job.id)
    _advance(job, texts)
    db.commit()
    return {"done": job.done, "total": job.total, "status": job.status}


class FailIn(BaseModel):
    error: str = ""


@router.post("/work/{job_id}/{i}/fail")
def fail(job_id: int, i: int, payload: FailIn, x_laptop_token: str | None = Header(None),
         db: Session = Depends(get_db)):
    """A sentence the studio couldn't read - skipped, so the rest goes on."""
    lp = _laptop(db, x_laptop_token)
    job = db.get(LaptopJob, job_id)
    if not job or job.user_id != lp.user_id:
        raise HTTPException(404, "No such job")
    failed = set(json.loads(job.failed_json or "[]"))
    if 0 <= i < job.total:
        failed.add(i)
    job.failed_json = json.dumps(sorted(failed))
    job.error, job.updated_at = payload.error[:300] or "A sentence couldn't be made", _now()
    _advance(job)
    db.commit()
    return {"ok": True}


@router.post("/requests/{req_id}/done")
async def answer(req_id: int, result: str = Form("{}"), audio: UploadFile | None = File(None),
                 x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    lp = _laptop(db, x_laptop_token)
    r = db.get(LaptopRequest, req_id)
    if not r or r.user_id != lp.user_id:
        raise HTTPException(404, "No such request")
    try:
        res = json.loads(result)
    except ValueError:
        res = {"error": "unreadable answer"}
    if audio is not None:
        data = await audio.read()
        if data and len(data) <= MAX_AUDIO:
            path = _preview_path(r.user_id, r.id)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as f:
                f.write(data)
            res["audio"] = True
    r.status = "failed" if res.get("error") else "done"
    r.result_json = json.dumps(res, ensure_ascii=False)[:5000]
    db.commit()
    return {"ok": True}

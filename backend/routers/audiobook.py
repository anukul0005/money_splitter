"""Your own audiobook, played with your book.

The laptop helper sends the recording's files as they are (never cut or
re-encoded) and a map of where each part of the book's text is heard in
them. The reader then plays the recording itself, moving the highlight
along the text by that map, and a tap on any word starts the recording
there.

Kept apart from the laptop's made audio (DATA/<uid>), so clearing that
never touches a recording you sent. Only the book's owner can hear it.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import shutil
import time

from fastapi import APIRouter, Depends, File, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from auth import _secret, current_user
from database import get_db
from models import Book, User
from pydantic import BaseModel

from routers.laptop import DATA, _laptop, _mine, is_up

router = APIRouter(tags=["audiobook"])

ROOT = os.path.join(os.path.dirname(DATA), "audiobooks")
MAX_TRACK = 28 * 1024 * 1024       # one file of the recording (the site takes 30 MB at most)
MAX_TRACKS = 2000
KEEP_FREE = 3 * 1024 ** 3          # never fill the server's disk: stop with 3 GB still free
LINK_FOR = 12 * 3600               # how long a track link given to the reader works


def _dir(user_id: int, book_id: int) -> str:
    return os.path.join(ROOT, str(int(user_id)), str(int(book_id)))


def _owned(db: Session, user_id: int, book_id: int) -> Book:
    me = db.get(User, user_id)
    b = db.get(Book, book_id)
    if not b or not me or b.owner != me.name:
        raise HTTPException(404, "No such book")
    return b


def _sig(user_id: int, book_id: int, until: int) -> str:
    msg = f"audiobook|{user_id}|{book_id}|{until}".encode()
    return hmac.new(_secret(), msg, hashlib.sha256).hexdigest()[:32]


def recordings(user_id: int) -> list[dict]:
    """The owner's recordings that are ready: book, narrator, tracks."""
    out, root = [], _udir(user_id)
    for d in (os.listdir(root) if os.path.isdir(root) else []):
        p = os.path.join(root, d, "sync.json")
        if d.isdigit() and os.path.exists(p):
            try:
                j = json.load(open(p, encoding="utf-8"))
                out.append({"book_id": int(d), "narrator": j.get("narrator") or "", "title": j.get("title") or "",
                            "tracks": len(j.get("tracks") or []), "hours": round(sum(t["dur"] for t in j["tracks"]) / 3600, 1)})
            except (OSError, ValueError, KeyError):
                pass
    return out


def remove(user_id: int, book_id: int) -> None:
    shutil.rmtree(_dir(user_id, book_id), ignore_errors=True)


# ------------------------------------------------------------ shared with everyone
#
# ROOT/shared.json: recordings their owner offers to every library, like the
# classics - only ones free to share (e.g. a podcast under Creative Commons),
# each with its credit. Anyone adds the book to their own shelf (their own
# copy and place in it) and it plays the owner's recording.

def _for(x: dict, name: str | None) -> bool:
    """Shared with everyone, or only with the people named ("to") - a name
    matches a user's full name or their first name, case aside."""
    to = [t.strip().lower() for t in (x.get("to") or []) if t.strip()]
    if not to:
        return True
    n = (name or "").strip().lower()
    return bool(n) and (n in to or n.split()[0] in to)


def shared(name: str | None = None) -> list[dict]:
    """Ready recordings offered to this user (by name); all of them if None."""
    p = os.path.join(ROOT, "shared.json")
    try:
        with open(p, encoding="utf-8") as f:
            return [x for x in json.load(f) if (name is None or _for(x, name))
                    and os.path.exists(os.path.join(_dir(x["owner"], x["book_id"]), "sync.json"))]
    except (OSError, ValueError):
        return []


def shared_for(b: Book) -> dict | None:
    """The shared recording a copied book plays - same title, same text,
    and offered to its reader."""
    if b.source != "classic":
        return None
    return next((x for x in shared(b.owner) if x["title"] == b.title and x.get("chars") == b.chars), None)


# ------------------------------------------------------------ what to send (picked in Laptop studio)
#
# ROOT/<uid>/wanted.json: [{"book_id", "folder"}] - picked in the app.
# ROOT/<uid>/laptop.json: what the laptop last said - the folders of MP3s it
# found, and how far it has got with each picked book.

def _udir(user_id: int) -> str:
    return os.path.join(ROOT, str(int(user_id)))


def _read(user_id: int, name: str, empty):
    try:
        return json.load(open(os.path.join(_udir(user_id), name), encoding="utf-8"))
    except (OSError, ValueError):
        return empty


def _write(user_id: int, name: str, data) -> None:
    os.makedirs(_udir(user_id), exist_ok=True)
    p = os.path.join(_udir(user_id), name)
    with open(p + ".part", "w", encoding="utf-8") as f:
        json.dump(data, f)
    os.replace(p + ".part", p)


def _has(user_id: int, book_id: int) -> bool:
    return os.path.exists(os.path.join(_dir(user_id, book_id), "sync.json"))


@router.get("/audiobooks")
def audiobooks(db: Session = Depends(get_db), me: User = Depends(current_user)):
    lp = _mine(db, me)
    said = _read(me.id, "laptop.json", {})
    books = {b.id: b.title for b in db.query(Book).filter(Book.owner == me.name).all()}
    wanted = [w | {"title": books.get(w["book_id"], "?"), "progress": (said.get("jobs") or {}).get(str(w["book_id"])),
                   "ready": _has(me.id, w["book_id"])}
              for w in _read(me.id, "wanted.json", []) if w["book_id"] in books]
    return {"linked": bool(lp), "up": is_up(lp), "folders": said.get("folders") or [], "wanted": wanted,
            "seen": said.get("at")}


class Pick(BaseModel):
    book_id: int
    folder: str


@router.post("/audiobooks")
def pick(payload: Pick, db: Session = Depends(get_db), me: User = Depends(current_user)):
    _owned(db, me.id, payload.book_id)
    folders = {f["path"] for f in _read(me.id, "laptop.json", {}).get("folders") or []}
    if payload.folder not in folders:
        raise HTTPException(400, "That folder isn't one your laptop found")
    wanted = [w for w in _read(me.id, "wanted.json", []) if w["book_id"] != payload.book_id]
    wanted.append({"book_id": payload.book_id, "folder": payload.folder})
    _write(me.id, "wanted.json", wanted)
    return {"ok": True}


@router.delete("/audiobooks/{book_id}")
def unpick(book_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    """Stop sending it and remove what was sent - your files on the laptop stay."""
    _owned(db, me.id, book_id)
    _write(me.id, "wanted.json", [w for w in _read(me.id, "wanted.json", []) if w["book_id"] != book_id])
    remove(me.id, book_id)
    return {"ok": True}


@router.get("/laptop/audiobook/wanted")
def laptop_wanted(x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    lp = _laptop(db, x_laptop_token)
    return [w | {"ready": _has(lp.user_id, w["book_id"])} for w in _read(lp.user_id, "wanted.json", [])]


class Said(BaseModel):
    folders: list[dict] = []
    jobs: dict = {}


@router.post("/laptop/audiobook/status")
def laptop_status(payload: Said, x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    lp = _laptop(db, x_laptop_token)
    folders = [{"path": str(f.get("path"))[:400], "name": str(f.get("name"))[:200], "files": int(f.get("files") or 0),
                "mb": round(float(f.get("mb") or 0), 1), "secs": float(f.get("secs") or 0)} for f in payload.folders[:60]]
    _write(lp.user_id, "laptop.json", {"folders": folders, "jobs": payload.jobs, "at": int(time.time())})
    return {"ok": True}


# ------------------------------------------------------------ from the laptop

@router.get("/laptop/audiobook/books")
def laptop_books(x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    lp = _laptop(db, x_laptop_token)
    me = db.get(User, lp.user_id)
    return [{"id": b.id, "title": b.title, "author": b.author, "chars": b.chars}
            for b in db.query(Book).filter(Book.owner == me.name).order_by(Book.id).all()]


class LaptopBook(BaseModel):
    title: str
    author: str | None = None
    kind: str = "book"
    sections: list[dict]          # [{"title": str | None, "paras": [str, ...]}]
    replace: int | None = None    # this book's id: put the new text in place of its own


@router.post("/laptop/audiobook/book")
def laptop_new_book(payload: LaptopBook, x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    """A book the laptop wrote out from a recording (e.g. a podcast's
    transcripts), kept in the owner's Books - its chapters as given, each
    section's first paragraph its heading. Sent again, the same title is
    kept once, not twice - unless "replace" names it, when the laptop's own
    book (made this way) takes the new text, chapters and a fresh start."""
    from routers.books import _build, _row, _save
    lp = _laptop(db, x_laptop_token)
    me = db.get(User, lp.user_id)
    title = payload.title.strip()[:300]
    old = db.query(Book).filter(Book.owner == me.name, Book.title == title).first()
    sections = [(str(x.get("title") or "").strip() or None,
                 [" ".join(str(t).split()) for t in (x.get("paras") or []) if str(t).strip()]) for x in payload.sections[:2000]]
    if old and payload.replace == old.id and old.source == "txt":
        body, chapters = _build(sections)
        old.body, old.chapters_json = body, json.dumps(chapters) if chapters else None
        old.words, old.chars, old.pos = len(body.split()), len(body), 0
        db.commit()
        remove(lp.user_id, old.id)          # its old map no longer fits
        return _row(old) | {"replaced": True}
    if old:
        return _row(old) | {"existing": True}
    body, chapters = _build(sections)
    return _save(db, me, title, payload.author, payload.kind, "txt", body, chapters)


class Share(BaseModel):
    on: bool = True
    author: str | None = None
    blurb: str = ""
    credit: str = ""              # who made it, its licence, where it's from
    to: list[str] | None = None   # only these people (by name); everyone if empty


@router.post("/laptop/audiobook/{book_id}/share")
def laptop_share(book_id: int, payload: Share, x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    """Offer this recording (and its book) to every library, or stop."""
    lp = _laptop(db, x_laptop_token)
    b = _owned(db, lp.user_id, book_id)
    p = os.path.join(ROOT, "shared.json")
    try:
        with open(p, encoding="utf-8") as f:
            have = json.load(f)
    except (OSError, ValueError):
        have = []
    have = [x for x in have if not (x["owner"] == lp.user_id and x["book_id"] == book_id)]
    if payload.on:
        have.append({"owner": lp.user_id, "book_id": b.id, "title": b.title, "chars": b.chars, "kind": b.kind,
                     "author": (payload.author or b.author or "")[:200], "blurb": payload.blurb[:600],
                     "credit": payload.credit[:600], "to": [t.strip()[:80] for t in (payload.to or []) if t.strip()][:20]})
    os.makedirs(ROOT, exist_ok=True)
    with open(p + ".part", "w", encoding="utf-8") as f:
        json.dump(have, f, ensure_ascii=False)
    os.replace(p + ".part", p)
    return {"ok": True, "shared": len(have)}


@router.get("/laptop/audiobook/{book_id}/text")
def laptop_text(book_id: int, x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    lp = _laptop(db, x_laptop_token)
    b = _owned(db, lp.user_id, book_id)
    return {"id": b.id, "title": b.title, "body": b.body or ""}


@router.get("/laptop/audiobook/{book_id}/have")
def laptop_have(book_id: int, x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    """The tracks already on the server (name -> size), so sending can pick up where it stopped."""
    lp = _laptop(db, x_laptop_token)
    _owned(db, lp.user_id, book_id)
    d = _dir(lp.user_id, book_id)
    have = {f: os.path.getsize(os.path.join(d, f)) for f in os.listdir(d) if f.endswith(".mp3")} if os.path.isdir(d) else {}
    return {"tracks": have, "free": shutil.disk_usage(os.path.dirname(DATA) if os.path.isdir(os.path.dirname(DATA)) else "/").free}


@router.put("/laptop/audiobook/{book_id}/track/{n}")
async def laptop_track(book_id: int, n: int, audio: UploadFile = File(...),
                       x_laptop_token: str | None = Header(None), db: Session = Depends(get_db)):
    lp = _laptop(db, x_laptop_token)
    _owned(db, lp.user_id, book_id)
    if not 1 <= n <= MAX_TRACKS:
        raise HTTPException(400, "Track number out of range")
    body = await audio.read()
    if not body or len(body) > MAX_TRACK or not (body[:3] == b"ID3" or body[0] == 0xFF):
        raise HTTPException(400, "Send one MP3 file of the recording")
    d = _dir(lp.user_id, book_id)
    os.makedirs(d, exist_ok=True)
    if shutil.disk_usage(d).free - len(body) < KEEP_FREE:
        raise HTTPException(507, "The server is nearly full - not keeping more of the recording")
    path = os.path.join(d, f"{n:04d}.mp3")
    with open(path + ".part", "wb") as f:
        f.write(body)
    os.replace(path + ".part", path)
    return {"ok": True, "size": len(body)}


@router.put("/laptop/audiobook/{book_id}/sync")
async def laptop_sync(book_id: int, request: Request, x_laptop_token: str | None = Header(None),
                      db: Session = Depends(get_db)):
    """The map: {"narrator", "tracks": [{"n", "dur"}], "marks": {n: [[char, ms], ...]}}."""
    lp = _laptop(db, x_laptop_token)
    b = _owned(db, lp.user_id, book_id)
    raw = await request.body()
    if len(raw) > 40 * 1024 * 1024:
        raise HTTPException(400, "Map too big")
    try:
        j = json.loads(raw)
        tracks = [{"n": int(t["n"]), "dur": float(t["dur"])} for t in j["tracks"]]
        marks = {str(int(k)): [[int(c), int(ms)] for c, ms in v] for k, v in j["marks"].items()}
    except (ValueError, KeyError, TypeError):
        raise HTTPException(400, "Not a map of the recording")
    d = _dir(lp.user_id, book_id)
    missing = [t["n"] for t in tracks if not os.path.exists(os.path.join(d, f"{t['n']:04d}.mp3"))]
    if missing:
        raise HTTPException(400, f"Send these tracks first: {missing[:10]}")
    out = {"narrator": str(j.get("narrator") or "")[:200], "title": str(j.get("title") or b.title)[:300],
           "chars": b.chars, "tracks": tracks, "marks": marks, "made": int(time.time())}
    with open(os.path.join(d, "sync.json.part"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    os.replace(os.path.join(d, "sync.json.part"), os.path.join(d, "sync.json"))
    return {"ok": True, "tracks": len(tracks), "marks": sum(len(v) for v in marks.values())}


# ------------------------------------------------------------ for the reader

@router.get("/books/{book_id}/audiobook")
def get_audiobook(book_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    b = _owned(db, me.id, book_id)
    uid, bid = me.id, book_id
    p = os.path.join(_dir(uid, bid), "sync.json")
    if not os.path.exists(p):
        x = shared_for(b)                 # a shared book: the owner's recording
        if not x:
            raise HTTPException(404, "No recording for this book")
        uid, bid = x["owner"], x["book_id"]
        p = os.path.join(_dir(uid, bid), "sync.json")
    j = json.load(open(p, encoding="utf-8"))
    until = int(time.time()) + LINK_FOR
    # The audio element can't send the login, so each track's link carries a signed pass.
    j["src"] = f"/audiobook/{uid}/{bid}/{{n}}.mp3?u={until}&k={_sig(uid, bid, until)}"
    return j


@router.get("/audiobook/{user_id}/{book_id}/{name}")
def track(user_id: int, book_id: int, name: str, u: int = 0, k: str = ""):
    if not re.fullmatch(r"\d{1,4}\.mp3", name):
        raise HTTPException(404, "No such track")
    if u < time.time() or not hmac.compare_digest(k, _sig(user_id, book_id, u)):
        raise HTTPException(403, "This link has expired - open the book again")
    path = os.path.join(_dir(user_id, book_id), f"{int(name[:-4]):04d}.mp3")
    if not os.path.exists(path):
        raise HTTPException(404, "No such track")
    return FileResponse(path, media_type="audio/mpeg", headers={"Cache-Control": "private, max-age=86400"})


@router.delete("/books/{book_id}/audiobook")
def delete_audiobook(book_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    _owned(db, me.id, book_id)
    remove(me.id, book_id)
    return {"ok": True}

"""Books: novels and short stories their owner imports to read, and to have
read to them (the narration and its word highlight are in the browser -
pages/BookReader.jsx). Private to the owner.

Import takes a .txt, .epub or .pdf, or pasted text. Every source becomes the
same thing: plain paragraphs split by a blank line, with where each chapter
starts (a character offset), so the reader can page, jump and remember
where it was by one number (`pos`)."""
from __future__ import annotations

import io
import json
import os
import posixpath
import re
import zipfile
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import unquote
from xml.etree import ElementTree as ET

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth import current_user
from database import get_db
from models import Book, User

router = APIRouter(prefix="/books", tags=["books"])

MAX_FILE = 80 * 1024 * 1024       # bytes uploaded (Caddy allows this much on /books/import)
MAX_CHARS = 4_000_000             # text kept - a long novel is ~1-2M
MAX_PDF_PAGES = 2000
KINDS = ("book", "story")


# --------------------------------------------------------------- text tidy

def _paras(text: str) -> list[str]:
    """Paragraphs: split on blank lines, each one's whitespace collapsed."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " ")
    out = []
    for p in re.split(r"\n\s*\n", text):
        p = " ".join(p.split())
        if p:
            out.append(p)
    return out


_CHAPTER = re.compile(
    r"^(chapter|part|book|prologue|epilogue|act)\b[\s\w:.\-–—'’]{0,60}$|^[IVXLC]{1,7}\.?$|^\d{1,3}\.?$",
    re.I,
)


def _txt_chapters(paras: list[str]) -> list[tuple[str, int]]:
    """(title, paragraph index) for lines that look like a heading:
    "Chapter 3", "PART TWO", "IV", "12"."""
    return [(p[:80], i) for i, p in enumerate(paras) if len(p) <= 70 and _CHAPTER.match(p)]


def _build(sections: list[tuple[str | None, list[str]]]) -> tuple[str, list[dict]]:
    """Join sections (title or None, paragraphs) into the body and the
    chapter offsets into it."""
    body, chapters, n = [], [], 0
    for title, paras in sections:
        if not paras:
            continue
        if title:
            chapters.append({"title": title[:120], "start": n})
        for p in paras:
            body.append(p)
            n += len(p) + 2
    text = "\n\n".join(body)
    if len(text) > MAX_CHARS:
        raise HTTPException(400, "That is longer than the app keeps (about 4 million characters) - split it into parts.")
    return text, chapters


# --------------------------------------------------------------- .txt

def _decode(raw: bytes) -> str:
    enc = "utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig"
    try:
        return raw.decode(enc)
    except UnicodeDecodeError:
        return raw.decode("cp1252", errors="replace")


def _from_text(text: str) -> tuple[str, list[dict]]:
    paras = _paras(text)
    # A text with single newlines only (hard-wrapped, no blank lines) is one
    # giant paragraph - read each line break as a paragraph break instead.
    if len(paras) <= 2 and text.count("\n") > 20:
        paras = _paras(re.sub(r"\n", "\n\n", text))
    heads = _txt_chapters(paras)
    if len(heads) < 2:
        return _build([(None, paras)])
    sections = [(None, paras[: heads[0][1]])]
    for k, (title, i) in enumerate(heads):
        end = heads[k + 1][1] if k + 1 < len(heads) else len(paras)
        sections.append((title, paras[i:end]))
    return _build(sections)


# --------------------------------------------------------------- .epub

_BLOCK = {"p", "div", "br", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote",
          "tr", "section", "article", "pre", "hr", "dd", "dt", "figcaption"}


class _Html(HTMLParser):
    """An XHTML chapter as paragraphs, plus its first heading."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.heading: str | None = None
        self._h: list[str] | None = None
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "head"):
            self._skip += 1
        if tag in _BLOCK:
            self.parts.append("\n\n")
        if tag in ("h1", "h2", "h3") and self.heading is None:
            self._h = []

    def handle_endtag(self, tag):
        if tag in ("script", "style", "head"):
            self._skip = max(0, self._skip - 1)
        if tag in _BLOCK:
            self.parts.append("\n\n")
        if tag in ("h1", "h2", "h3") and self._h is not None:
            h = " ".join("".join(self._h).split())
            self.heading = h or None
            self._h = None

    def handle_data(self, data):
        if self._skip:
            return
        self.parts.append(data)
        if self._h is not None:
            self._h.append(data)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _from_epub(raw: bytes) -> tuple[str, list[dict], str | None, str | None]:
    try:
        z = zipfile.ZipFile(io.BytesIO(raw))
        container = ET.fromstring(z.read("META-INF/container.xml"))
        opf_path = next(e.get("full-path") for e in container.iter() if _local(e.tag) == "rootfile")
        opf = ET.fromstring(z.read(opf_path))
    except Exception:
        raise HTTPException(400, "That .epub could not be opened - it may be damaged or locked (DRM).")
    base = posixpath.dirname(opf_path)
    title = author = None
    manifest, spine = {}, []
    for e in opf.iter():
        t = _local(e.tag)
        if t == "title" and not title and (e.text or "").strip():
            title = e.text.strip()
        elif t == "creator" and not author and (e.text or "").strip():
            author = e.text.strip()
        elif t == "item":
            manifest[e.get("id")] = (e.get("href") or "", e.get("media-type") or "")
        elif t == "itemref":
            spine.append(e.get("idref"))
    sections = []
    for idref in spine:
        href, media = manifest.get(idref, ("", ""))
        if not href or "html" not in media and not href.endswith((".html", ".htm", ".xhtml")):
            continue
        path = posixpath.normpath(posixpath.join(base, unquote(href.split("#")[0])))
        try:
            html = z.read(path).decode("utf-8", errors="replace")
        except KeyError:
            continue
        p = _Html()
        try:
            p.feed(html)
        except Exception:
            continue
        paras = _paras("".join(p.parts))
        if paras:
            sections.append((p.heading or (paras[0][:60] if len(paras[0]) <= 60 else None), paras))
    if not sections:
        raise HTTPException(400, "No text was found in that .epub - it may be locked (DRM) or all pictures.")
    body, chapters = _build(sections)
    return body, chapters, title, author


# --------------------------------------------------------------- .pdf

def _from_pdf(raw: bytes) -> tuple[str, list[dict], str | None, str | None]:
    import pdfplumber
    lines_by_page = []
    title = author = None
    try:
        with pdfplumber.open(io.BytesIO(raw)) as pdf:
            meta = pdf.metadata or {}
            title = (meta.get("Title") or "").strip() or None
            author = (meta.get("Author") or "").strip() or None
            for page in pdf.pages[:MAX_PDF_PAGES]:
                lines_by_page.append((page.extract_text() or "").split("\n"))
    except Exception as e:
        raise HTTPException(400, f"Could not open that PDF ({type(e).__name__}) - it may have a password.")
    # A PDF breaks every line, not every paragraph: join lines back up and
    # start a new paragraph only after a short line that ends a sentence.
    # A bare page number on its own line is dropped.
    widths = sorted(len(l.strip()) for pg in lines_by_page for l in pg if l.strip())
    if not widths:
        raise HTTPException(400, "That PDF is scanned pictures with no text in it.")
    full = widths[int(len(widths) * 0.8)]
    paras, cur = [], ""
    for pg in lines_by_page:
        for line in pg:
            s = line.strip()
            if not s or re.fullmatch(r"(page\s*)?\d{1,4}", s, re.I):
                continue
            if cur.endswith("-") and s[:1].islower():
                cur = cur[:-1] + s
            else:
                cur = f"{cur} {s}" if cur else s
            if s[-1:] in '.!?"”’\'' and len(s) < full * 0.8:
                paras.append(cur)
                cur = ""
    if cur:
        paras.append(cur)
    body, chapters = _from_text("\n\n".join(paras))
    return body, chapters, title, author


# --------------------------------------------------------------- endpoints

def _words(text: str) -> int:
    return len(text.split())


def _row(b: Book) -> dict:
    return {
        "id": b.id, "title": b.title, "author": b.author, "kind": b.kind, "source": b.source,
        "has_cover": bool(getattr(b, "cover_type", None)) or bool(b.source == "classic" and _classic_cover(b.title)),
        "trailer": next((c["slug"] for c in CLASSICS if b.source == "classic" and c["title"] == b.title and c.get("trailer")), None),
        "own_trailer": os.path.exists(_trailer_path(b.id)) or bool(_shipped_trailer(b)),
        "words": b.words, "chars": b.chars, "pos": b.pos,
        "progress": round(min(1.0, b.pos / b.chars), 4) if b.chars else 0,
        "created_at": b.created_at.isoformat() if b.created_at else None,
        "read_at": b.read_at.isoformat() if b.read_at else None,
    }


def _save(db: Session, me: User, title: str, author: str | None, kind: str,
          source: str, body: str, chapters: list[dict]) -> dict:
    if not body.strip():
        raise HTTPException(400, "There's no text to keep.")
    kind = kind if kind in KINDS else ("story" if _words(body) < 20000 else "book")
    b = Book(owner=me.name, title=(title or "Untitled")[:300], author=(author or None) and author[:200],
             kind=kind, source=source, body=body, chapters_json=json.dumps(chapters) if chapters else None,
             words=_words(body), chars=len(body), pos=0)
    db.add(b)
    db.commit()
    db.refresh(b)
    return _row(b)


def _mine(db: Session, book_id: int, me: User) -> Book:
    b = db.query(Book).filter(Book.id == book_id, Book.owner == me.name).first()
    if not b:
        raise HTTPException(404, "Book not found")
    return b


@router.get("")
def list_books(db: Session = Depends(get_db), me: User = Depends(current_user)):
    cols = (Book.id, Book.title, Book.author, Book.kind, Book.source, Book.words, Book.chars,
            Book.pos, Book.created_at, Book.read_at, Book.cover_type)
    rows = (db.query(*cols).filter(Book.owner == me.name)
            .order_by(Book.read_at.desc().nullslast(), Book.created_at.desc()).all())
    return [_row(r) for r in rows]


@router.post("/import")
async def import_book(file: UploadFile = File(...), title: str = Form(""), author: str = Form(""),
                      kind: str = Form(""), db: Session = Depends(get_db), me: User = Depends(current_user)):
    raw = await file.read(MAX_FILE + 1)
    if len(raw) > MAX_FILE:
        raise HTTPException(400, "That file is over 80 MB.")
    name = (file.filename or "").lower()
    stem = re.sub(r"[_\-]+", " ", (file.filename or "Untitled").rsplit(".", 1)[0]).strip()
    meta_title = meta_author = None
    if not raw:
        raise HTTPException(400, "That file is empty - if it's in iCloud, download it to the phone first.")
    kind_of = "epub" if (name.endswith(".epub") or raw[:2] == b"PK") else "pdf" if (name.endswith(".pdf") or raw[:5] == b"%PDF-") \
        else "txt" if (raw[:2] in (b"\xff\xfe", b"\xfe\xff") or b"\x00" not in raw[:4000]) else None
    if not kind_of:
        raise HTTPException(400, "Import a .txt, .epub or .pdf file.")
    try:
        if kind_of == "epub":
            body, chapters, meta_title, meta_author = _from_epub(raw)
        elif kind_of == "pdf":
            body, chapters, meta_title, meta_author = _from_pdf(raw)
        else:
            body, chapters = _from_text(_decode(raw))
    except HTTPException:
        raise
    except Exception as e:     # a file the reader can't make sense of - say so, rather than a bare error
        import logging
        logging.getLogger(__name__).exception("import failed: %s", file.filename)
        raise HTTPException(400, f"That {kind_of} couldn't be read ({type(e).__name__}: {str(e)[:120]}).")
    source = kind_of
    return _save(db, me, title.strip() or meta_title or stem, author.strip() or meta_author,
                 kind, source, body, chapters)


class PasteIn(BaseModel):
    title: str
    author: str | None = None
    kind: str | None = None
    text: str


@router.post("")
def paste_book(payload: PasteIn, db: Session = Depends(get_db), me: User = Depends(current_user)):
    if len(payload.text) > MAX_CHARS:
        raise HTTPException(400, "That is longer than the app keeps - split it into parts.")
    body, chapters = _from_text(payload.text)
    return _save(db, me, payload.title.strip(), (payload.author or "").strip() or None,
                 payload.kind or "", "paste", body, chapters)


# ------------------------------------------------------------- narrator voices

class SpeakIn(BaseModel):
    voice: str
    text: str


@router.get("/voices")
def list_voices(db: Session = Depends(get_db), me: User = Depends(current_user)):
    import tts
    from routers import laptop
    return {"voices": tts.voices() + laptop.voices(db, me), "default": None,
            "default_hi": laptop.voice_prefs(me.id).get("hi"),
            "status": tts.state["status"], "speed": tts.state["speed"]}


@router.get("/voices/all")
def all_voices(db: Session = Depends(get_db), me: User = Depends(current_user)):
    """Every voice there is, for the Voices page: the cloud ones whether
    they're set up or not (with what it takes), the laptop's, and your
    own recordings."""
    import tts_cloud
    from routers import audiobook, laptop
    cloud = []
    for k, (label, provider, name, code, gender, accent, lang, bucket) in tts_cloud.VOICES.items():
        title, free, per = tts_cloud.BUCKETS[bucket]
        on = tts_cloud.configured(provider)
        cloud.append({"id": k, "label": label, "provider": tts_cloud.PROVIDER_NAME[provider], "voice": name,
                      "code": code, "gender": gender, "accent": accent, "lang": lang, "tier": title,
                      "free": free, "per": per, "ready": on, "left": tts_cloud.left(bucket) if on else None})
    return {"cloud": cloud, "laptop": laptop.voices(db, me), "recordings": audiobook.recordings(me.id),
            "keys": {p: tts_cloud.configured(p) for p in ("google", "azure", "polly", "eleven")}}


def _laptop_speak(me: User, voice: str, text: str) -> Response:
    """A sentence in one of the owner's laptop voices - made there ahead
    (routers/laptop.py); one it hasn't made yet is read by a cloud voice, if
    one is set up with some allowance left - else the reader uses the device's."""
    import tts
    from routers import laptop
    path = laptop.audio_path(me.id, voice[4:], text)
    headers = {"Cache-Control": "private, max-age=604800", "X-Voice-Used": voice}
    if not os.path.exists(path):
        sub = tts.stand_in(text)
        if not sub:
            raise HTTPException(503, "This part isn't made on your laptop yet.")
        try:
            path, sub = tts.speak_any(sub, text, who=me.id)
        except tts.Unavailable:
            raise HTTPException(503, "This part isn't made on your laptop yet.")
        headers = {"Cache-Control": "no-store", "X-Voice-Used": sub,
                   "X-Voice-Why": "this part isn't made on your laptop yet"}
    with open(path, "rb") as f:
        return Response(f.read(), media_type="audio/mpeg" if path.endswith(".mp3") else "audio/wav", headers=headers)


@router.get("/usage")
def narrator_usage(me: User = Depends(current_user)):
    """Each free allowance this month - used, left, by you, how fast it's going -
    and what you've listened to (tts_cloud.summary)."""
    import tts_cloud
    return tts_cloud.summary(me.id)


@router.post("/tts")
def speak(payload: SpeakIn, me: User = Depends(current_user)):
    """One sentence in one of the cloud narrator voices, as MP3 (tts.py)."""
    import tts
    text = " ".join(payload.text.split())
    if not text:
        raise HTTPException(400, "Nothing to say")
    if len(text) > 600:
        raise HTTPException(400, "Send at most a few sentences at a time")
    if payload.voice.startswith("lap:"):
        return _laptop_speak(me, payload.voice, text)
    try:
        path, used = tts.speak_any(payload.voice, text, who=me.id)
    except (ValueError, KeyError):
        raise HTTPException(400, "No such voice")
    except tts.Unavailable as e:
        raise HTTPException(503, f"The narrator voice isn't available - {e}.")
    media = "audio/mpeg" if path.endswith(".mp3") else "audio/wav"
    headers = {"Cache-Control": "private, max-age=604800", "X-Voice-Used": used}
    if used != payload.voice:
        # A cloud voice past its free allowance (or failing): say why, ASCII only
        headers["X-Voice-Why"] = (tts.state.get("cloud_error") or "").encode("ascii", "replace").decode()[:200]
    with open(path, "rb") as f:
        return Response(f.read(), media_type=media, headers=headers)


class PrepareIn(BaseModel):
    voice: str
    texts: list[str]
    mode: str = "ahead"          # ahead: about to be heard, first in line; book: the rest, in advance


@router.post("/{book_id}/prepare")
def prepare_audio(book_id: int, payload: PrepareIn, db: Session = Depends(get_db), me: User = Depends(current_user)):
    """Have the server make these sentences of the book now, before they're
    played (tts.prepare) - the reader sends them as it will ask for them."""
    import tts
    book = _mine(db, book_id, me)
    if len(payload.texts) > 1000 or any(len(t) > 600 for t in payload.texts):
        raise HTTPException(400, "Send at most 1000 sentences at a time")
    if payload.voice.startswith("lap:"):
        # The owner's laptop makes these, when it's on (routers/laptop.py): the
        # whole book in order, and what's about to be heard ahead of the rest.
        from routers import laptop
        if payload.mode == "book":
            return laptop.add_texts(db, me, book, payload.voice[4:], payload.texts, only=True)
        return laptop.add_first(db, me, book, payload.voice[4:], payload.texts)
    try:
        return tts.prepare((me.id, book_id, payload.voice), payload.voice, payload.texts,
                           "book" if payload.mode == "book" else "ahead")
    except ValueError:
        raise HTTPException(400, "No such voice")


@router.get("/{book_id}/prepare")
def prepare_progress(book_id: int, voice: str, db: Session = Depends(get_db), me: User = Depends(current_user)):
    import tts
    _mine(db, book_id, me)
    if voice.startswith("lap:"):
        from routers import laptop
        return laptop.progress(db, me, book_id, voice[4:])
    return tts.progress((me.id, book_id, voice))


# Famous stories old enough to be free to everyone, kept with the app
# (backend/classics/): listed in every library, and copied into one when
# its owner first opens it.
CLASSICS = [
    {"slug": "tell-tale-heart", "title": "The Tell-Tale Heart", "author": "Edgar Allan Poe",
     "kind": "story", "file": "tell_tale_heart.txt", "year": 1843,
     "blurb": "A man swears he is not mad as he tells how he killed the old man - and what he heard afterwards."},
    # Premchand (1880-1936), out of copyright; texts from Hindi Wikisource
    {"slug": "idgah", "title": "ईदगाह", "author": "प्रेमचंद", "kind": "story", "file": "hi_idgah.txt", "year": None,
     "blurb": "ईद के मेले में चार पैसे लेकर गया नन्हा हामिद अपनी दादी के लिए चिमटा ले आता है।"},
    {"slug": "poos-ki-raat", "title": "पूस की रात", "author": "प्रेमचंद", "kind": "story", "file": "hi_poos_ki_raat.txt", "year": None,
     "blurb": "कड़ाके की ठंड में खेत की रखवाली करता किसान हल्कू और उसका कुत्ता जबरा।"},
    {"slug": "bade-bhai-sahab", "title": "बड़े भाई साहब", "author": "प्रेमचंद", "kind": "story", "file": "hi_bade_bhai_sahab.txt", "year": None,
     "blurb": "पढ़ाई में डूबे रहने वाले बड़े भाई और खेलों के शौकीन छोटे भाई की कहानी।"},
    {"slug": "namak-ka-daroga", "title": "नमक का दारोगा", "author": "प्रेमचंद", "kind": "story", "file": "hi_namak_ka_daroga.txt", "year": None,
     "blurb": "ईमानदार दारोगा वंशीधर और धनी अलोपीदीन - धर्म और धन की टक्कर।"},
    # Project Gutenberg #1399, Constance Garnett's translation; "Part One — Chapter 1"
    # headings because every part starts its chapters again at 1
    {"slug": "anna-karenina", "title": "Anna Karenina", "author": "Leo Tolstoy", "kind": "book",
     "file": "anna_karenina.txt", "year": 1878, "cover": "anna_karenina.svg", "trailer": "anna_karenina.mp4",
     "synopsis": "Russia, in the eighteen-seventies. A winter of snow and steam. At a Moscow station, Anna Karenina steps down from the train. There she meets Count Vronsky, a young officer. Neither of them looks away. Anna has a husband, a son, and a place in the highest society. Vronsky offers her a love that society will never forgive. Far away, in the countryside, Levin works the land, searching for a life that means something. Two stories. Two roads. One question: what does it cost to follow your heart?",
     "blurb": "A married woman in Petersburg society falls for a young officer, and pays for it - beside her, Levin looks for a life that means something."},
]
_CLASSICS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "classics")


def _classic_copy(db: Session, me: User, c: dict) -> Book | None:
    return (db.query(Book).filter(Book.owner == me.name, Book.source == "classic", Book.title == c["title"])
            .order_by(Book.id).first())


@router.get("/classics")
def list_classics(db: Session = Depends(get_db), me: User = Depends(current_user)):
    out = []
    for c in CLASSICS:
        b = _classic_copy(db, me, c)
        out.append({k: c[k] for k in ("slug", "title", "author", "kind", "year", "blurb")}
                   | {"book_id": b.id if b else None, "cover": bool(c.get("cover")), "trailer": bool(c.get("trailer"))})
    # Recordings shared with everyone (a free podcast and its book), with their credit
    from routers import audiobook
    for x in audiobook.shared(me.name):
        if any(c["title"] == x["title"] for c in CLASSICS):
            continue                      # a classic already listed: its copy simply plays the recording
        mine = x["book_id"] if x["owner"] == me.id else getattr(_classic_copy(db, me, x), "id", None)
        out.append({"slug": f"rec-{x['owner']}-{x['book_id']}", "title": x["title"], "author": x["author"],
                    "kind": x["kind"], "year": None, "blurb": " · ".join(t for t in (x["blurb"], x["credit"]) if t),
                    "book_id": mine, "cover": False, "trailer": False, "recording": True})
    return out


@router.get("/classics/{slug}/cover")
def classic_cover(slug: str, me: User = Depends(current_user)):
    c = next((x for x in CLASSICS if x["slug"] == slug and x.get("cover")), None)
    if not c:
        raise HTTPException(404, "No cover")
    return _cover_file(os.path.join(_COVERS_DIR, c["cover"]))


@router.get("/classics/{slug}/trailer")
def classic_trailer(slug: str):
    """A classic's short teaser video (classics/trailers) - made for the app,
    of a public-domain book, so open to anyone: a <video> can't send the
    sign-in header. FileResponse answers Range requests, which phones need."""
    c = next((x for x in CLASSICS if x["slug"] == slug and x.get("trailer")), None)
    path = os.path.join(_CLASSICS_DIR, "trailers", c["trailer"]) if c else None
    if not path or not os.path.exists(path):
        raise HTTPException(404, "No trailer")
    return FileResponse(path, media_type="video/mp4", headers={"Cache-Control": "public, max-age=604800"})


@router.post("/classics/{slug}")
def add_classic(slug: str, db: Session = Depends(get_db), me: User = Depends(current_user)):
    c = next((x for x in CLASSICS if x["slug"] == slug), None)
    if not c and slug.startswith("rec-"):
        from routers import audiobook
        x = next((x for x in audiobook.shared(me.name) if slug == f"rec-{x['owner']}-{x['book_id']}"), None)
        src = db.get(Book, x["book_id"]) if x else None
        if not src or src.chars != x.get("chars"):
            raise HTTPException(404, "That book is no longer shared")
        if x["owner"] == me.id:
            return _row(src)
        b = _classic_copy(db, me, x)
        if b:
            return _row(b)
        return _save(db, me, x["title"], x["author"] or None, x["kind"], "classic", src.body,
                     json.loads(src.chapters_json) if src.chapters_json else [])
    if not c:
        raise HTTPException(404, "No such story")
    b = _classic_copy(db, me, c)
    if b:
        return _row(b)
    with open(os.path.join(_CLASSICS_DIR, c["file"]), encoding="utf-8") as f:
        body, chapters = _from_text(f.read())
    return _save(db, me, c["title"], c["author"], c["kind"], "classic", body, chapters)


# --------------------------------------------------------------- covers
# The owner's own image for a book, or the one a classic comes with
# (classics/covers). Shown as an <img> from a blob, so an SVG's scripts never
# run; served with a CSP that forbids them anyway.

_COVERS_DIR = os.path.join(_CLASSICS_DIR, "covers")
COVER_TYPES = {"image/png", "image/jpeg", "image/webp", "image/svg+xml"}
MAX_COVER = 2 * 1024 * 1024
_SAFE = {"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
         "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400"}


def _classic_cover(title: str) -> str | None:
    c = next((x for x in CLASSICS if x["title"] == title and x.get("cover")), None)
    path = os.path.join(_COVERS_DIR, c["cover"]) if c else None
    return path if path and os.path.exists(path) else None


def _cover_file(path: str) -> Response:
    with open(path, "rb") as f:
        data = f.read()
    return Response(data, media_type="image/svg+xml" if path.endswith(".svg") else "image/png", headers=_SAFE)


def _sniff(data: bytes) -> str | None:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    head = data[:512].lstrip().lower()
    if head.startswith(b"<svg") or (head.startswith(b"<?xml") and b"<svg" in data[:2048].lower()):
        return "image/svg+xml"
    return None


@router.get("/{book_id}/cover")
def get_cover(book_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    b = _mine(db, book_id, me)
    if b.cover and b.cover_type:
        return Response(b.cover, media_type=b.cover_type, headers=_SAFE)
    path = _classic_cover(b.title) if b.source == "classic" else None
    if not path:
        raise HTTPException(404, "No cover")
    return _cover_file(path)


@router.post("/{book_id}/cover")
async def set_cover(book_id: int, file: UploadFile = File(...), db: Session = Depends(get_db),
                    me: User = Depends(current_user)):
    b = _mine(db, book_id, me)
    data = await file.read(MAX_COVER + 1)
    if len(data) > MAX_COVER:
        raise HTTPException(400, "That image is over 2 MB.")
    kind = _sniff(data)
    if kind not in COVER_TYPES:
        raise HTTPException(400, "Use a PNG, JPEG, WebP or SVG image.")
    if kind == "image/svg+xml" and re.search(rb"<script|\son\w+\s*=|javascript:", data, re.I):
        raise HTTPException(400, "That SVG has scripts in it.")
    b.cover, b.cover_type = data, kind
    db.commit()
    return _row(b)


# --------------------------------------------------------------- your book's trailer
# One that comes with the app (classics/trailers), matched to a book you
# imported by its title. (`_TRAILERS` is where an older build kept uploaded
# ones - still played, and cleared with the book.) Played from a blob, so it
# needs the owner's sign-in like the book itself.
_TRAILERS = os.path.join(os.environ.get("TTS_DIR") or os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".cache", "tts"), "trailers")


def _trailer_path(book_id: int) -> str:
    return os.path.join(_TRAILERS, f"{int(book_id)}.mp4")


# Trailers that come with the app for a book you import yourself, matched by
# its title (and author, to be sure it's the same book): title words, author or
# title words, the file in classics/trailers.
_SHIPPED = [
    (re.compile(r"\bbelonging\b", re.I), re.compile(r"journey of love|sonia", re.I), "belonging.mp4"),
]
# ... and the story its trailer tells, for the book's page
_SHIPPED_SYNOPSIS = {"belonging.mp4": "What does it take for a girl from a small Italian town to become one of the most influential women in Indian politics? She was born Sonia Maino, in a small town in Italy. In Cambridge, she met a young Indian student, Rajiv Gandhi, and she fell in love. Marriage brought her into the Nehru-Gandhi family, and to a new home in India. But life also brought unimaginable tragedy: the assassinations of Indira Gandhi, and of Rajiv. Years later, she emerged as a central figure in Indian politics, leading the Congress party, and helping to form the UPA government. A story of love, loss, identity, and power."}


def _shipped_trailer(b: Book) -> str | None:
    if b.source == "classic":
        return None
    for title, also, name in _SHIPPED:
        if title.search(b.title or "") and also.search(f"{b.title or ''} {b.author or ''}"):
            path = os.path.join(_CLASSICS_DIR, "trailers", name)
            return path if os.path.exists(path) else None
    return None


def _synopsis(b: Book) -> str | None:
    if b.source == "classic":
        c = next((x for x in CLASSICS if x["title"] == b.title), None)
        return (c.get("synopsis") or c.get("blurb")) if c else None
    path = _shipped_trailer(b)
    return _SHIPPED_SYNOPSIS.get(os.path.basename(path)) if path else None


@router.get("/{book_id}/about")
def book_about(book_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    """The book's own page: its row, the story in short, and how much of it
    has audio made in the background (by the laptop), out of the whole book."""
    from models import LaptopJob
    from routers import laptop
    b = _mine(db, book_id, me)
    lp = laptop._mine(db, me)
    audio = []
    for job in db.query(LaptopJob).filter(LaptopJob.book_id == b.id, LaptopJob.user_id == me.id).order_by(LaptopJob.id).all():
        texts = json.loads(job.texts_json)
        made = sum(len(t) for t in texts if os.path.exists(laptop.audio_path(me.id, job.voice, t)))
        queued = sum(len(t) for t in texts)
        audio.append({
            "job": job.id, "voice": f"lap:{job.voice}", "voice_name": job.voice_name or "Laptop voice", "where": "laptop",
            "status": job.status, "sentences": job.total, "made_sentences": job.done,
            # how much of the whole book's text has audio, and of what was handed over
            "book_pct": round(min(100.0, 100 * made / b.chars), 1) if b.chars else 0,
            "queue_pct": round(100 * made / queued, 1) if queued else 0,
            "queued_pct": round(min(100.0, 100 * queued / b.chars), 1) if b.chars else 0,
            "complete": bool(b.chars) and made >= 0.97 * b.chars,
            "laptop_up": laptop.is_up(lp),
        })
    return _row(b) | {"synopsis": _synopsis(b), "audio": audio,
                      "progress_pct": round(100 * min(1.0, b.pos / b.chars), 1) if b.chars else 0}


@router.get("/{book_id}/trailer")
def get_trailer(book_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    b = _mine(db, book_id, me)
    path = _trailer_path(b.id)
    if not os.path.exists(path):
        path = _shipped_trailer(b)       # yours, else one that comes with the app for this book
    if not path:
        raise HTTPException(404, "No trailer")
    return FileResponse(path, media_type="video/mp4", headers={"Cache-Control": "private, max-age=86400"})


@router.delete("/{book_id}/cover")
def clear_cover(book_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    b = _mine(db, book_id, me)
    b.cover, b.cover_type = None, None
    db.commit()
    return _row(b)


@router.get("/{book_id}")
def get_book(book_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    b = _mine(db, book_id, me)
    out = _row(b)
    out["body"] = b.body
    out["chapters"] = json.loads(b.chapters_json) if b.chapters_json else []
    return out


class BookEdit(BaseModel):
    title: str | None = None
    author: str | None = None
    kind: str | None = None
    pos: int | None = None


@router.patch("/{book_id}")
def edit_book(book_id: int, payload: BookEdit, db: Session = Depends(get_db), me: User = Depends(current_user)):
    b = _mine(db, book_id, me)
    if payload.title is not None and payload.title.strip():
        b.title = payload.title.strip()[:300]
    if payload.author is not None:
        b.author = payload.author.strip()[:200] or None
    if payload.kind in KINDS:
        b.kind = payload.kind
    if payload.pos is not None:
        b.pos = max(0, min(payload.pos, b.chars))
        b.read_at = datetime.now(timezone.utc)
    db.commit()
    return _row(b)


@router.delete("/{book_id}")
def delete_book(book_id: int, db: Session = Depends(get_db), me: User = Depends(current_user)):
    b = _mine(db, book_id, me)
    from models import LaptopJob
    from routers import laptop
    for job in db.query(LaptopJob).filter(LaptopJob.book_id == b.id).all():
        laptop._remove(db, job)          # its laptop audio goes with it
    from routers import audiobook
    audiobook.remove(me.id, b.id)        # and a recording sent for it
    try:
        os.remove(_trailer_path(b.id))   # and its trailer
    except OSError:
        pass
    db.delete(b)
    db.commit()
    return {"ok": True}

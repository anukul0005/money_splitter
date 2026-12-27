"""Your own audiobook, matched to the book's text and sent to Settle.

Run by the laptop helper for a book picked in Laptop studio:
1. audiobook_listen.py (Whisper) writes the words heard in each track.
2. Here they're matched to the book's words: runs of three words that occur
   at most a few times in the book are paired, the longest chain of pairs
   that keeps both in order is kept (so an introduction or credits not in
   the text drop out), the gaps are filled word by word, and what's left -
   mostly names misheard - letter by letter.
3. Every track is sent as it is - not cut, not re-encoded - then the map of
   (character in the book, millisecond in the track) marks.
"""
from __future__ import annotations

import bisect
import difflib
import json
import os
import re
import subprocess
import time
from collections import defaultdict

WORD = re.compile(r"[A-Za-z0-9]+(?:['’][A-Za-z]+)*")
NUM = {"0": "zero", "1": "one", "2": "two", "3": "three", "4": "four", "5": "five", "6": "six", "7": "seven",
       "8": "eight", "9": "nine", "10": "ten", "11": "eleven", "12": "twelve"}


ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()


def say_number(n: int) -> list[str]:
    """34 -> thirty four, 1872 -> eighteen seventy two (as a year is read)."""
    if n < 20:
        return [ONES[n]]
    if n < 100:
        return [TENS[n // 10]] + ([ONES[n % 10]] if n % 10 else [])
    if 1100 <= n < 2000 and n % 100:
        return say_number(n // 100) + say_number(n % 100)
    if n < 1000:
        return [ONES[n // 100], "hundred"] + (say_number(n % 100) if n % 100 else [])
    if n < 1000000:
        return say_number(n // 1000) + ["thousand"] + (say_number(n % 1000) if n % 1000 else [])
    return [str(n)]


def tracks_in(folder: str) -> list[str]:
    """The folder's MP3s in reading order (2 before 10)."""
    key = lambda f: [int(x) if x.isdigit() else x.lower() for x in re.split(r"(\d+)", f)]
    return sorted((f for f in os.listdir(folder) if f.lower().endswith(".mp3")), key=key)


def norm(w: str) -> str:
    w = w.lower().replace("’", "").replace("'", "")
    return NUM.get(w, w)


def book_words(body: str):
    return [(norm(m.group()), m.start()) for m in WORD.finditer(body)]


def heard_words(asr_dir: str):
    tracks, out = [], []
    for f in sorted(x for x in os.listdir(asr_dir) if re.fullmatch(r"\d+\.json", x)):
        j = json.load(open(os.path.join(asr_dir, f), encoding="utf-8"))
        n = int(f[:-5])
        tracks.append({"n": n, "dur": j["dur"], "file": j["file"]})
        for text, st, _en in j["words"]:
            for m in WORD.finditer(text):
                w = m.group()
                for x in (say_number(int(w)) if w.isdigit() and len(w) < 7 else [norm(w)]):
                    out.append((x, n, int(st * 1000)))
    return tracks, out


def chain(pairs):
    """Longest chain of (i, j) with both strictly rising."""
    pairs.sort(key=lambda p: (p[0], -p[1]))
    tails, tail_at, prev = [], [], [-1] * len(pairs)
    for k, (_i, j) in enumerate(pairs):
        x = bisect.bisect_left(tails, j)
        if x == len(tails):
            tails.append(j); tail_at.append(k)
        else:
            tails[x] = j; tail_at[x] = k
        prev[k] = tail_at[x - 1] if x else -1
    out, k = [], tail_at[-1] if tail_at else -1
    while k != -1:
        out.append(pairs[k]); k = prev[k]
    out.reverse()
    # The same heard word can't stand for two book words
    clean, last_i = [], -1
    for i, j in out:
        if i > last_i:
            clean.append((i, j)); last_i = i
    return clean


def match(bw, hw):
    b = [w for w, _ in bw]
    h = [w for w, _, _ in hw]
    idx = defaultdict(list)
    for j in range(len(b) - 2):
        idx[(b[j], b[j + 1], b[j + 2])].append(j)
    pairs = []
    for i in range(len(h) - 2):
        js = idx.get((h[i], h[i + 1], h[i + 2]))
        if js and len(js) <= 4:
            pairs.extend((i + d, j + d) for j in js for d in range(3))
    pairs = list(set(pairs))
    anchors = chain(pairs)
    # Fill between anchors word by word
    full = []
    prev_i, prev_j = -1, -1
    for i, j in anchors + [(len(h), len(b))]:
        gi, gj = i - prev_i - 1, j - prev_j - 1
        if 0 < gi < 4000 and 0 < gj < 4000:
            sm = difflib.SequenceMatcher(None, h[prev_i + 1:i], b[prev_j + 1:j], autojunk=False)
            for blk in sm.get_matching_blocks():
                for d in range(blk.size):
                    full.append((prev_i + 1 + blk.a + d, prev_j + 1 + blk.b + d))
        if i < len(h):
            full.append((i, j))
        prev_i, prev_j = i, j
    return anchors, by_letters(h, b, full)


def by_letters(h, b, full):
    """Words still unmatched between two matches - mostly names misheard
    ("Step on her cottage" for "Stepan Arkadyevitch") - matched by their
    letters: each book word takes the heard word its letters line up with."""
    full = sorted(set(full))
    out = list(full)
    for (i1, j1), (i2, j2) in zip(full, full[1:]):
        hi_, bj = range(i1 + 1, i2), range(j1 + 1, j2)
        if not hi_ or not bj or len(hi_) > 40 or len(bj) > 40:
            continue
        hs, owner = "", []
        for i in hi_:
            hs += h[i]; owner += [i] * len(h[i])
        bs, starts = "", []
        for j in bj:
            starts.append(len(bs)); bs += b[j]
        sm = difflib.SequenceMatcher(None, bs, hs, autojunk=False)
        at = {}
        for blk in sm.get_matching_blocks():
            for d in range(blk.size):
                at.setdefault(blk.a + d, owner[blk.b + d])
        last = i1
        for j, st in zip(bj, starts):
            hit = next((at[c] for c in range(st, st + len(b[j])) if c in at), None)
            if hit is not None and hit >= last:
                out.append((hit, j)); last = hit
    return sorted(set(out), key=lambda p: p[1])


def marks_of(bw, hw, full, gap_ms=250):
    marks = defaultdict(list)
    for i, j in full:
        _w, n, ms = hw[i]
        m = marks[n]
        c = bw[j][1]
        if m and (ms - m[-1][1] < gap_ms or c <= m[-1][0] or ms < m[-1][1]):
            continue
        m.append([c, ms])
    return {str(k): v for k, v in marks.items()}


def coverage(bw, full) -> float:
    """Share of the book's words read aloud that were matched - stretches of
    12+ words with no match (a licence, a contents list) count as not read."""
    js = sorted({j for _, j in full})
    if not js:
        return 0.0
    total, missed = js[-1] - js[0] + 1, 0
    for a, b in zip(js, js[1:]):
        gap = b - a - 1
        if gap >= 12:
            total -= gap
        else:
            missed += gap
    return 100 * (total - missed) / max(1, total)


def narrator_of(ffmpeg: str | None, path: str) -> str:
    if not ffmpeg:
        return ""
    try:
        r = subprocess.run([ffmpeg, "-hide_banner", "-i", path], capture_output=True, timeout=30,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        err = r.stderr.decode("utf-8", "replace")
        m = re.search(r"^\s*(?:NARRATEDBY|narrated_by|composer)\s*:\s*(.+)$", err, re.M | re.I)
        return m.group(1).strip()[:120] if m else ""
    except Exception:
        return ""


def send(book_id: int, folder: str, asr_dir: str, say=print) -> dict:
    """Match, send every track (those not on the server yet), then the map.
    `say(stage, done, total, note)` reports progress."""
    import settle_laptop as s
    body = s.server("GET", f"/laptop/audiobook/{book_id}/text")["body"]
    bw = book_words(body)
    tracks, hw = heard_words(asr_dir)
    say("matching", 0, 1, "")
    _anchors, full = match(bw, hw)
    marks = marks_of(bw, hw, full)
    cov = coverage(bw, full)
    s.log(f"audiobook {book_id}: {cov:.1f}% of the words read aloud matched, {sum(len(v) for v in marks.values())} marks")
    have = s.server("GET", f"/laptop/audiobook/{book_id}/have")["tracks"]
    for k, tr in enumerate(tracks, 1):
        data = open(os.path.join(folder, tr["file"]), "rb").read()
        if have.get(f"{tr['n']:04d}.mp3") != len(data):
            body_, ct = s.multipart({}, {"audio": (f"{tr['n']:04d}.mp3", data, "audio/mpeg")})
            for attempt in range(6):
                try:
                    s.server("PUT", f"/laptop/audiobook/{book_id}/track/{tr['n']}", raw=body_, ctype=ct, timeout=600)
                    break
                except Exception as e:
                    s.log("audiobook: sending track", tr["n"], "again:", e)
                    time.sleep(15 * (attempt + 1))
            else:
                raise RuntimeError(f"couldn't send track {tr['n']}")
        say("sending", k, len(tracks), f"{cov:.1f}% matched")
    narrator = narrator_of(s.ffmpeg(), os.path.join(folder, tracks[0]["file"])) if tracks else ""
    r = s.server("PUT", f"/laptop/audiobook/{book_id}/sync",
                 data={"narrator": narrator, "tracks": [{"n": t["n"], "dur": t["dur"]} for t in tracks], "marks": marks},
                 timeout=300)
    return {"coverage": round(cov, 1), **r}

"""Send your own audiobook to Settle, matched to the book's text.

    python audiobook_sync.py "<folder of the recording's mp3s>" <asr folder> [book id] [--narrator=NAME] [--dry]

1. The words heard in each track (asr/NNN.json, written by asr_all.py with
   Whisper) are matched to the book's words: runs of three words that occur
   at most a few times in the book are paired up, the longest chain of pairs
   that keeps both in order is kept (so an introduction or credits not in
   the text drop out), and the gaps between are filled word by word.
2. Every track is sent as it is - not cut, not re-encoded - then the map of
   (character in the book, millisecond in the track) marks.

Uses the laptop helper's link (token.txt beside settle_laptop.py).
"""
from __future__ import annotations

import bisect
import difflib
import glob
import json
import os
import re
import sys
import time
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.environ.get("SETTLE_LAPTOP") or r"C:\Users\KPMG\settle-laptop")
import settle_laptop as s  # noqa: E402

WORD = re.compile(r"[A-Za-z0-9]+(?:['’][A-Za-z]+)*")
NUM = {"0": "zero", "1": "one", "2": "two", "3": "three", "4": "four", "5": "five", "6": "six", "7": "seven",
       "8": "eight", "9": "nine", "10": "ten", "11": "eleven", "12": "twelve"}


def norm(w: str) -> str:
    w = w.lower().replace("’", "").replace("'", "")
    return NUM.get(w, w)


def book_words(body: str):
    return [(norm(m.group()), m.start()) for m in WORD.finditer(body)]


def heard_words(asr_dir: str):
    tracks, out = [], []
    for f in sorted(glob.glob(os.path.join(asr_dir, "*.json"))):
        j = json.load(open(f, encoding="utf-8"))
        n = int(os.path.basename(f)[:3])
        tracks.append({"n": n, "dur": j["dur"], "file": j["file"]})
        for text, st, _en in j["words"]:
            for m in WORD.finditer(text):
                out.append((norm(m.group()), n, int(st * 1000)))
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
    return anchors, full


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


def main():
    src, asr_dir = sys.argv[1], sys.argv[2]
    book_id = int(sys.argv[3]) if len(sys.argv) > 3 else None
    if book_id is None:
        books = s.server("GET", "/laptop/audiobook/books")
        for b in books:
            print(b["id"], b["title"], "-", b.get("author") or "")
        return
    body = s.server("GET", f"/laptop/audiobook/{book_id}/text")["body"]
    bw = book_words(body)
    tracks, hw = heard_words(asr_dir)
    t = time.time()
    anchors, full = match(bw, hw)
    print(f"book {len(bw)} words, heard {len(hw)} words; {len(anchors)} sure matches, "
          f"{len(full)} in all ({100 * len(full) / max(1, len(bw)):.1f}% of the book's words) in {time.time() - t:.0f}s")
    marks = marks_of(bw, hw, full)
    first = min(full)[1] if full else 0
    last = max(full)[1] if full else 0
    print(f"covers book words {first}..{last} of {len(bw)}; {sum(len(v) for v in marks.values())} marks")
    if "--dry" in sys.argv:
        json.dump(marks, open(os.path.join(asr_dir, "..", "marks.json"), "w"))
        return
    have = s.server("GET", f"/laptop/audiobook/{book_id}/have")["tracks"]
    for k, tr in enumerate(tracks, 1):
        path = os.path.join(src, tr["file"])
        data = open(path, "rb").read()
        name = f"{tr['n']:04d}.mp3"
        if have.get(name) == len(data):
            continue
        body_, ct = s.multipart({}, {"audio": (tr["file"], data, "audio/mpeg")})
        for attempt in range(5):
            try:
                s.server("PUT", f"/laptop/audiobook/{book_id}/track/{tr['n']}", raw=body_, ctype=ct, timeout=600)
                break
            except Exception as e:
                print("retry", tr["n"], e); time.sleep(10 * (attempt + 1))
        else:
            raise SystemExit(f"Couldn't send track {tr['n']}")
        print(f"sent {k}/{len(tracks)}", flush=True)
    narrator = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--narrator=")), "")
    r = s.server("PUT", f"/laptop/audiobook/{book_id}/sync",
                 data={"narrator": narrator, "tracks": [{"n": t["n"], "dur": t["dur"]} for t in tracks], "marks": marks},
                 timeout=300)
    print("map sent:", r)


if __name__ == "__main__":
    main()

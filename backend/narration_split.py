"""The reader's sentence pieces (frontend/src/pages/BookReader.jsx: MARK, ABBR,
pieceEnd with whole=true, tokens, sentencesFrom), in Python - so the server can
hand the laptop a whole book in exactly the pieces the reader will ask for
(laptop audio is found by each piece's text). Keep the two in step."""
import re

# JS: /([,])["'”’)\]]*(?=\s)|([;:—–]|\.\.\.|…)["'”’)\]]*|([.!?।॥])["'”’)\]]*(?=\s|$)/g
MARK = re.compile(r"""([,])["'”’)\]]*(?=\s)|([;:—–]|\.\.\.|…)["'”’)\]]*|([.!?।॥])["'”’)\]]*(?=\s|\Z)""")
# JS \b is ASCII-only (no u flag)
ABBR = re.compile(r"\b(mr|mrs|ms|dr|st|jr|sr|vs|no|mt|prof|capt|col|gen|lt|sgt|rev|etc|e\.g|i\.e)\Z", re.I | re.A)
TOKEN = re.compile(r"[^\s—–]+[—–]?|[—–]+")


def piece_end(text: str, frm: int) -> int:
    """Where the sentence read from `frm` ends (pieceEnd(text, from, true).end)."""
    pos = min(len(text), frm + 4)
    m = None
    while True:
        m = MARK.search(text, pos)
        if not m or m.start() >= frm + 320:
            break
        pos = m.end() if m.end() > m.start() else m.start() + 1
        if not m.group(3):
            continue
        if m.group(3) == "." and ABBR.search(text[max(frm, m.start() - 5):m.start()]):
            continue
        end = m.end()
        while end < len(text) and text[end] == " ":
            end += 1
        if end >= len(text):
            break
        return end
    if not m or m.start() >= frm + 320:
        if len(text) - frm > 320:
            sp = text.rfind(" ", 0, frm + 260 + 1)
            if sp > frm + 40:
                return sp + 1
    return len(text)


def sentences(body: str) -> list[str]:
    """Every piece of the book, in order, as the reader's voice asks for them."""
    out = []
    for para in body.split("\n\n"):
        starts = [m.start() for m in TOKEN.finditer(para)]
        pos = 0
        for s in starts:
            if s < pos:
                continue
            e = piece_end(para, s)
            t = para[s:e].strip()
            if t:
                out.append(t)
            pos = e
    return out

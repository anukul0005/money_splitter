"""Builds the SQL practice dataset (sql_lab/atp.sqlite.gz) from the tennis
knowledge base - the ATP men's tour, 2000 to now.

    python sql_lab/build.py ../Tennis_scraper/tennis_kb.sqlite

Shaped for learning rather than copied as is:
  * normalised - players, countries, tournaments, matches, match_stats and
    two small lookups (levels, rounds) - so joins are needed, plus one view
    (v_matches) with the names filled in for the early levels;
  * dates as ISO text ('2024-01-15') so SQLite's date functions work;
  * real NULLs kept (unknown height, hand, birth date, minutes, rank, seed,
    stats) - they are what makes COUNT(col) vs COUNT(*), COALESCE and
    LEFT JOINs worth learning;
  * a little real mess kept on purpose: entry codes 'Alt' / 'ALT', scores as
    text with RET and W/O, a country code (AHO, a former country) missing
    from countries.
Match data: Jeff Sackmann / Tennis Abstract (tennis_atp, CC BY-NC-SA 4.0), plus
ESPN and TheSportsDB for the seasons after it.
The practice questions (questions.py) are checked by running their solution
on this same file, so a rebuild never makes an answer wrong.
"""
from __future__ import annotations

import gzip
import re
import shutil
import sqlite3
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "atp.sqlite"

SCHEMA = """
CREATE TABLE levels (
    code TEXT PRIMARY KEY,            -- G, M, F, A, D, O
    name TEXT NOT NULL,
    prestige INTEGER NOT NULL          -- 1 = biggest (Grand Slam)
);
CREATE TABLE rounds (
    code TEXT PRIMARY KEY,            -- R128 ... F, RR, BR
    name TEXT NOT NULL,
    stage INTEGER NOT NULL             -- order in a draw: R128 = 1 ... F = 8; RR = 0
);
CREATE TABLE countries (
    code TEXT PRIMARY KEY,            -- IOC code, e.g. ESP
    name TEXT NOT NULL,
    continent TEXT NOT NULL
);
CREATE TABLE players (
    player_id INTEGER PRIMARY KEY,
    first_name TEXT,
    last_name TEXT,
    full_name TEXT NOT NULL,
    hand TEXT,                         -- R, L, A (both); NULL = not known
    birth_date TEXT,                   -- 'YYYY-MM-DD'; NULL = not known
    country_code TEXT,                 -- IOC code (may be missing from countries)
    height_cm INTEGER                  -- NULL = not known
);
CREATE TABLE tournaments (
    tourney_id TEXT PRIMARY KEY,       -- one edition, e.g. '2024-580'
    name TEXT NOT NULL,
    level TEXT REFERENCES levels(code),
    surface TEXT,                      -- Hard, Clay, Grass, Carpet
    draw_size INTEGER,
    start_date TEXT NOT NULL,          -- 'YYYY-MM-DD'
    year INTEGER NOT NULL
);
CREATE TABLE matches (
    match_id INTEGER PRIMARY KEY,
    tourney_id TEXT NOT NULL REFERENCES tournaments(tourney_id),
    match_num INTEGER,
    round TEXT REFERENCES rounds(code),
    best_of INTEGER,                   -- 3 or 5
    winner_id INTEGER NOT NULL REFERENCES players(player_id),
    loser_id INTEGER NOT NULL REFERENCES players(player_id),
    score TEXT,                        -- '6-4 3-6 7-6(5)', 'W/O', '6-2 3-0 RET'
    minutes INTEGER,                   -- NULL = not recorded
    winner_seed INTEGER, winner_entry TEXT,   -- entry: Q, WC, LL, PR, SE, ALT ...
    winner_rank INTEGER, winner_rank_points INTEGER, winner_age REAL,
    loser_seed INTEGER, loser_entry TEXT,
    loser_rank INTEGER, loser_rank_points INTEGER, loser_age REAL
);
CREATE TABLE match_stats (
    match_id INTEGER PRIMARY KEY REFERENCES matches(match_id),
    w_ace INTEGER, w_df INTEGER, w_svpt INTEGER, w_1st_in INTEGER, w_1st_won INTEGER,
    w_2nd_won INTEGER, w_sv_gms INTEGER, w_bp_saved INTEGER, w_bp_faced INTEGER,
    l_ace INTEGER, l_df INTEGER, l_svpt INTEGER, l_1st_in INTEGER, l_1st_won INTEGER,
    l_2nd_won INTEGER, l_sv_gms INTEGER, l_bp_saved INTEGER, l_bp_faced INTEGER
);
CREATE INDEX ix_matches_tourney ON matches(tourney_id);
CREATE INDEX ix_matches_winner ON matches(winner_id);
CREATE INDEX ix_matches_loser ON matches(loser_id);
CREATE INDEX ix_tournaments_year ON tournaments(year);
CREATE VIEW v_matches AS
SELECT m.match_id, t.start_date AS tourney_date, t.year, t.name AS tourney_name, t.level, t.surface,
       m.round, m.best_of, w.full_name AS winner_name, l.full_name AS loser_name,
       m.winner_rank, m.loser_rank, m.score, m.minutes
FROM matches m
JOIN tournaments t ON t.tourney_id = m.tourney_id
JOIN players w ON w.player_id = m.winner_id
JOIN players l ON l.player_id = m.loser_id;
"""

LEVELS = [("G", "Grand Slam", 1), ("F", "Tour Finals", 2), ("M", "Masters 1000", 3),
          ("O", "Olympics", 4), ("A", "ATP 250 / 500", 5), ("D", "Davis Cup", 6)]
ROUNDS = [("R128", "Round of 128", 1), ("R64", "Round of 64", 2), ("R32", "Round of 32", 3),
          ("R16", "Round of 16", 4), ("QF", "Quarterfinal", 5), ("SF", "Semifinal", 6),
          ("F", "Final", 8), ("BR", "Bronze medal match", 7), ("RR", "Round robin", 0)]
# thesportsdb names its rounds from the start; the draw size says which they are
NAMED = {"Final": "F", "Semifinals": "SF", "Quarterfinals": "QF", "Round Robin": "RR"}
NTH = {"1st Round": 0, "2nd Round": 1, "3rd Round": 2, "4th Round": 3}

EUR, ASI, AFR, NAM, SAM, OCE = "Europe", "Asia", "Africa", "North America", "South America", "Oceania"
COUNTRIES = {
    "ESP": ("Spain", EUR), "USA": ("United States", NAM), "FRA": ("France", EUR), "ARG": ("Argentina", SAM),
    "GER": ("Germany", EUR), "RUS": ("Russia", EUR), "ITA": ("Italy", EUR), "AUS": ("Australia", OCE),
    "SRB": ("Serbia", EUR), "CZE": ("Czechia", EUR), "SUI": ("Switzerland", EUR), "CRO": ("Croatia", EUR),
    "GBR": ("Great Britain", EUR), "SWE": ("Sweden", EUR), "BEL": ("Belgium", EUR), "CAN": ("Canada", NAM),
    "AUT": ("Austria", EUR), "CHI": ("Chile", SAM), "NED": ("Netherlands", EUR), "BRA": ("Brazil", SAM),
    "JPN": ("Japan", ASI), "SVK": ("Slovakia", EUR), "RSA": ("South Africa", AFR), "KAZ": ("Kazakhstan", ASI),
    "ROU": ("Romania", EUR), "FIN": ("Finland", EUR), "POL": ("Poland", EUR), "BUL": ("Bulgaria", EUR),
    "UKR": ("Ukraine", EUR), "POR": ("Portugal", EUR), "BLR": ("Belarus", EUR), "GRE": ("Greece", EUR),
    "COL": ("Colombia", SAM), "DEN": ("Denmark", EUR), "KOR": ("South Korea", ASI), "NOR": ("Norway", EUR),
    "MAR": ("Morocco", AFR), "CYP": ("Cyprus", EUR), "HUN": ("Hungary", EUR), "THA": ("Thailand", ASI),
    "SLO": ("Slovenia", EUR), "URU": ("Uruguay", SAM), "ECU": ("Ecuador", SAM), "LAT": ("Latvia", EUR),
    "TPE": ("Chinese Taipei", ASI), "ISR": ("Israel", ASI), "PER": ("Peru", SAM), "UZB": ("Uzbekistan", ASI),
    "LUX": ("Luxembourg", EUR), "CHN": ("China", ASI), "BIH": ("Bosnia and Herzegovina", EUR),
    "GEO": ("Georgia", EUR), "IND": ("India", ASI), "LTU": ("Lithuania", EUR), "MEX": ("Mexico", NAM),
    "MON": ("Monaco", EUR), "DOM": ("Dominican Republic", NAM), "PAR": ("Paraguay", SAM),
    "MDA": ("Moldova", EUR), "PHI": ("Philippines", ASI), "TUN": ("Tunisia", AFR), "VEN": ("Venezuela", SAM),
    "NZL": ("New Zealand", OCE), "ARM": ("Armenia", EUR), "ZIM": ("Zimbabwe", AFR), "INA": ("Indonesia", ASI),
    "PAK": ("Pakistan", ASI), "JAM": ("Jamaica", NAM), "TUR": ("Turkey", EUR), "HKG": ("Hong Kong", ASI),
    "IRL": ("Ireland", EUR), "EST": ("Estonia", EUR), "EGY": ("Egypt", AFR), "BOL": ("Bolivia", SAM),
    "ESA": ("El Salvador", NAM), "KUW": ("Kuwait", ASI), "BAR": ("Barbados", NAM), "LIB": ("Lebanon", ASI),
    "LBN": ("Lebanon", ASI), "GUA": ("Guatemala", NAM), "CRC": ("Costa Rica", NAM), "IRI": ("Iran", ASI),
    "ALG": ("Algeria", AFR), "SRI": ("Sri Lanka", ASI), "PUR": ("Puerto Rico", NAM),
    "CIV": ("Ivory Coast", AFR), "MKD": ("North Macedonia", EUR), "CUB": ("Cuba", NAM),
    "BAH": ("Bahamas", NAM), "MAS": ("Malaysia", ASI), "VIE": ("Vietnam", ASI),
    "SOL": ("Solomon Islands", OCE), "SYR": ("Syria", ASI), "HAI": ("Haiti", NAM), "GHA": ("Ghana", AFR),
    "MAD": ("Madagascar", AFR), "JOR": ("Jordan", ASI), "TOG": ("Togo", AFR), "TGO": ("Togo", AFR),
    "MHL": ("Marshall Islands", OCE), "SAM": ("Samoa", OCE), "OMA": ("Oman", ASI), "BEN": ("Benin", AFR),
    "AND": ("Andorra", EUR), "TJK": ("Tajikistan", ASI), "NMI": ("Northern Mariana Islands", OCE),
    "MNE": ("Montenegro", EUR), "GUM": ("Guam", OCE), "QAT": ("Qatar", ASI), "UAE": ("United Arab Emirates", ASI),
    "KSA": ("Saudi Arabia", ASI), "SIN": ("Singapore", ASI), "NGR": ("Nigeria", AFR), "KEN": ("Kenya", AFR),
    "ISL": ("Iceland", EUR), "MLT": ("Malta", EUR), "ALB": ("Albania", EUR), "AZE": ("Azerbaijan", EUR),
    "KGZ": ("Kyrgyzstan", ASI), "TKM": ("Turkmenistan", ASI), "MGL": ("Mongolia", ASI), "BRN": ("Bahrain", ASI),
    "PAN": ("Panama", NAM), "HON": ("Honduras", NAM), "NCA": ("Nicaragua", NAM), "TTO": ("Trinidad and Tobago", NAM),
    "FIJ": ("Fiji", OCE), "PNG": ("Papua New Guinea", OCE), "SEN": ("Senegal", AFR), "ZAM": ("Zambia", AFR),
    "BOT": ("Botswana", AFR), "NAM": ("Namibia", AFR), "UGA": ("Uganda", AFR), "RWA": ("Rwanda", AFR),
    "BDI": ("Burundi", AFR), "CMR": ("Cameroon", AFR), "MRI": ("Mauritius", AFR), "LIE": ("Liechtenstein", EUR),
    "SMR": ("San Marino", EUR), "KOS": ("Kosovo", EUR), "BAN": ("Bangladesh", ASI), "NEP": ("Nepal", ASI),
}
# AHO (Netherlands Antilles, dissolved 2010) is left out on purpose: a player
# whose country isn't in `countries` is what LEFT JOIN / anti-join questions use.


def _date(n) -> str | None:
    if not n:
        return None
    s = str(int(n))
    if len(s) != 8 or s[4:6] == "00" or s[6:] == "00":
        return None
    return f"{s[:4]}-{s[4:6]}-{s[6:]}"


def _round(r: str | None, draw: int | None) -> str | None:
    if r in dict((c, 1) for c, *_ in ROUNDS):
        return r
    if r == "R8":
        return "QF"
    if r in NAMED:
        return NAMED[r]
    if r in NTH and draw:
        size = draw >> NTH[r]
        return f"R{size}" if size >= 16 else {8: "QF", 4: "SF", 2: "F"}.get(size)
    return None


# One name per Grand Slam, Masters event and Finals, whatever a source called it
CANON = [("G", r"australian", "Australian Open"), ("G", r"roland|french", "Roland Garros"),
         ("G", r"us open", "US Open"), ("G", r"wimbledon", "Wimbledon"),
         ("M", r"monte", "Monte Carlo Masters"), ("M", r"rome|internazionali|italia", "Rome Masters"),
         ("M", r"bnp paribas open|indian wells", "Indian Wells Masters"), ("M", r"paris", "Paris Masters"),
         ("M", r"cincinnati|western", "Cincinnati Masters"), ("M", r"miami", "Miami Masters"),
         ("M", r"canad|national bank|toronto|montreal", "Canada Masters"), ("M", r"madrid", "Madrid Masters"),
         ("M", r"shanghai", "Shanghai Masters"), ("M", r"hamburg", "Hamburg Masters"),
         ("M", r"stuttgart", "Stuttgart Masters"),
         ("F", r"next ?gen", "Next Gen Finals"), ("F", r".", "Tour Finals")]


def _name(level: str, name: str) -> str:
    low = (name or "").lower()
    for lv, pat, canon in CANON:
        if lv == level and re.search(pat, low):
            return canon
    return (name or "").strip()


def _regroup(rows: list[dict]) -> None:
    """thesportsdb files every 2025 match as its own event: put each
    tournament's matches back together (year + name), starting on its first
    day, and name its 'Nth Round's from how many rounds it had."""
    groups: dict = {}
    for r in rows:
        if r["source"] == "thesportsdb":
            r["tourney_name"] = _name(r["tourney_level"], r["tourney_name"])
            groups.setdefault((str(r["tourney_date"])[:4], r["tourney_name"]), []).append(r)
    for (year, name), rs in groups.items():
        tid = f"{year}-tsdb-" + re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        start = min(r["tourney_date"] for r in rs)
        nth = [NTH[r["round"]] for r in rs if r["round"] in NTH]
        draw = 2 ** (max(nth) + 4) if nth else None
        for r in rs:
            r["tourney_id"], r["tourney_date"], r["draw_size"] = tid, start, draw


def _int(x):
    try:
        return int(x)
    except (TypeError, ValueError):
        return None


def build(src_path: str) -> None:
    src = sqlite3.connect(f"file:{src_path}?mode=ro", uri=True)
    src.row_factory = sqlite3.Row
    if OUT.exists():
        OUT.unlink()
    db = sqlite3.connect(OUT)
    db.executescript(SCHEMA)
    db.executemany("INSERT INTO levels VALUES (?,?,?)", LEVELS)
    db.executemany("INSERT INTO rounds VALUES (?,?,?)", ROUNDS)

    rows = src.execute("""SELECT m.*, s.w_ace, s.w_df, s.w_svpt, s.w_1stIn, s.w_1stWon, s.w_2ndWon, s.w_SvGms,
                                 s.w_bpSaved, s.w_bpFaced, s.l_ace, s.l_df, s.l_svpt, s.l_1stIn, s.l_1stWon,
                                 s.l_2ndWon, s.l_SvGms, s.l_bpSaved, s.l_bpFaced, s.match_id AS has_stats
                          FROM tennis_matches m LEFT JOIN tennis_match_stats s USING (match_id)
                          WHERE m.tour = 'ATP'
                          ORDER BY m.tourney_date, m.tourney_id, m.match_num, m.match_id""").fetchall()
    rows = [dict(r) for r in rows]
    _regroup(rows)
    rows.sort(key=lambda r: (r["tourney_date"], r["tourney_id"], r["match_num"] or 0, r["match_id"]))
    tourneys, matches, stats, seen_players = {}, [], [], set()
    dropped = 0
    for r in rows:
        rnd = _round(r["round"], r["draw_size"])
        start = _date(r["tourney_date"])
        if not rnd or not start or r["winner_id"] is None or r["loser_id"] is None or r["tourney_level"] not in "GMFAOD":
            dropped += 1
            continue
        tid = r["tourney_id"]
        if tid not in tourneys:
            tourneys[tid] = (tid, _name(r["tourney_level"], r["tourney_name"]), r["tourney_level"], r["surface"], r["draw_size"], start, int(start[:4]))
        mid = len(matches) + 1
        matches.append((mid, tid, r["match_num"], rnd, r["best_of"], r["winner_id"], r["loser_id"], r["score"],
                        r["minutes"] if (r["minutes"] or 0) > 0 else None,
                        _int(r["winner_seed"]), r["winner_entry"], r["winner_rank"], r["winner_rank_points"],
                        round(r["winner_age"], 1) if r["winner_age"] else None,
                        _int(r["loser_seed"]), r["loser_entry"], r["loser_rank"], r["loser_rank_points"],
                        round(r["loser_age"], 1) if r["loser_age"] else None))
        seen_players.update((r["winner_id"], r["loser_id"]))
        if r["has_stats"] and r["w_svpt"] is not None:
            stats.append((mid,) + tuple(r[k] for k in ("w_ace", "w_df", "w_svpt", "w_1stIn", "w_1stWon", "w_2ndWon",
                                                          "w_SvGms", "w_bpSaved", "w_bpFaced", "l_ace", "l_df", "l_svpt",
                                                          "l_1stIn", "l_1stWon", "l_2ndWon", "l_SvGms", "l_bpSaved",
                                                          "l_bpFaced")))

    players = []
    names = {}
    for r in rows:   # a name for players the players table doesn't know
        names.setdefault(r["winner_id"], (r["winner_name"], r["winner_ioc"]))
        names.setdefault(r["loser_id"], (r["loser_name"], r["loser_ioc"]))
    known = {p["player_id"]: p for p in src.execute("SELECT * FROM tennis_players WHERE tour = 'ATP'")}
    for pid in sorted(seen_players):
        p = known.get(pid)
        nm, ioc = names[pid]
        if p is not None:
            full = (p["name"] or f"{p['first_name'] or ''} {p['last_name'] or ''}".strip() or nm)
            players.append((pid, p["first_name"] or None, p["last_name"] or None, full,
                            p["hand"] if p["hand"] in ("R", "L", "A") else None, _date(p["dob"]),
                            p["ioc"] or ioc, p["height"] if (p["height"] or 0) > 120 else None))
        else:
            first, _, last = (nm or "").partition(" ")
            players.append((pid, first or None, last or None, nm, None, None, ioc, None))

    used = {p[6] for p in players if p[6]}
    db.executemany("INSERT INTO countries VALUES (?,?,?)",
                   sorted((c, n, k) for c, (n, k) in COUNTRIES.items() if c in used))
    db.executemany("INSERT INTO players VALUES (?,?,?,?,?,?,?,?)", players)
    db.executemany("INSERT INTO tournaments VALUES (?,?,?,?,?,?,?)", tourneys.values())
    db.executemany(f"INSERT INTO matches VALUES ({','.join('?' * 19)})", matches)
    db.executemany(f"INSERT INTO match_stats VALUES ({','.join('?' * 19)})", stats)
    db.commit()
    db.execute("ANALYZE")
    db.commit()
    db.execute("VACUUM")
    db.close()
    with open(OUT, "rb") as f, gzip.open(str(OUT) + ".gz", "wb", compresslevel=9) as g:
        shutil.copyfileobj(f, g)
    print(f"players {len(players):,}  tournaments {len(tourneys):,}  matches {len(matches):,}  "
          f"match_stats {len(stats):,}  dropped {dropped}  -> {OUT.stat().st_size / 1e6:.1f} MB, "
          f"gz {Path(str(OUT) + '.gz').stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    build(sys.argv[1])

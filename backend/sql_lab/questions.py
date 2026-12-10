"""The 500 SQL practice questions on the ATP dataset (atp.sqlite), ten levels
of fifty, from SELECT ... WHERE to gaps-and-islands and recursive CTEs.

Each question carries its solution. An answer is marked right when it returns
the same rows as the solution (column names don't matter; numbers are
compared to one decimal; row order only when the question asks for one) -
so any correct query passes, not just the one written here.
"""
from __future__ import annotations

from .questions_hard import add_hard

LEVELS = [
    (1, "First queries", "SELECT, WHERE, AND / OR, comparisons - one table at a time."),
    (2, "Sorting and shaping", "ORDER BY, LIMIT / OFFSET, DISTINCT, aliases, arithmetic, LIKE, IN, BETWEEN, IS NULL."),
    (3, "Aggregates", "COUNT, SUM, AVG, MIN, MAX, GROUP BY and HAVING."),
    (4, "CASE and NULLs", "CASE, COALESCE, NULLIF, conditional aggregation and pivots."),
    (5, "Joins", "INNER and LEFT joins, joining a table twice, anti-joins, CROSS JOIN."),
    (6, "Subqueries", "Scalar, IN, EXISTS, correlated subqueries and derived tables."),
    (7, "CTEs and set operations", "WITH, UNION / UNION ALL, INTERSECT, EXCEPT - and turning winner/loser into one row per player."),
    (8, "Window functions", "ROW_NUMBER, RANK, DENSE_RANK, running totals, LAG / LEAD, NTILE, frames."),
    (9, "Dates and strings", "strftime, julianday, substr, instr, replace, GROUP_CONCAT, printf - and reading the score text."),
    (10, "Advanced analytics", "Streaks (gaps and islands), recursive CTEs, cohorts, head-to-heads, pivots and data checks."),
]

GLOSSARY = [
    ("Title", "winning a final: a match with round = 'F' at any level except Davis Cup (level 'D')."),
    ("Grand Slam / Slam", "level = 'G': Australian Open, Roland Garros, Wimbledon, US Open."),
    ("Masters", "level = 'M' (Masters 1000)."),
    ("Year", "the year the tournament started: tournaments.year (also v_matches.year)."),
    ("Win %", "wins * 100.0 / matches played, rounded to 1 decimal unless the question says otherwise."),
    ("Upset", "the winner was ranked worse (a bigger number) than the loser; both ranks known."),
    ("v_matches", "a view: every match with tournament name, level, surface, year and both players' names."),
    ("Order", "a player's matches in time order: tournaments.start_date, then matches.match_id."),
]

QS: list[dict] = []
_lv = 0


def level(n: int) -> None:
    global _lv
    _lv = n


def q(text: str, sql: str, ordered: bool = False, hint: str = "") -> None:
    QS.append({"level": _lv, "text": text, "sql": sql.strip(), "ordered": ordered, "hint": hint})


BIG = {"Roger Federer": 103819, "Rafael Nadal": 104745, "Novak Djokovic": 104925, "Andy Murray": 104918,
       "Carlos Alcaraz": 207989, "Jannik Sinner": 206173}
SLAMS = ["Australian Open", "Roland Garros", "Wimbledon", "US Open"]
TITLE = "round = 'F' AND level <> 'D'"
# one row per player per match - used from level 7 on
PM = """pm AS (
  SELECT m.match_id, t.start_date, t.year, t.surface, t.level, t.name AS tourney_name, m.round,
         m.winner_id AS player_id, m.loser_id AS opp_id, 1 AS won
  FROM matches m JOIN tournaments t USING (tourney_id)
  UNION ALL
  SELECT m.match_id, t.start_date, t.year, t.surface, t.level, t.name, m.round,
         m.loser_id, m.winner_id, 0
  FROM matches m JOIN tournaments t USING (tourney_id))"""

# ───────────────────────────── Level 1 ─────────────────────────────
level(1)
q("Show every column of the levels table.", "SELECT * FROM levels")
q("List each round's code and name from the rounds table.", "SELECT code, name FROM rounds")
q("List every country's name and continent.", "SELECT name, continent FROM countries")
for c, nm in [("ESP", "Spain"), ("FRA", "France"), ("USA", "the United States"), ("ARG", "Argentina"), ("SUI", "Switzerland")]:
    q(f"Full name and height of every player from {nm} (country_code '{c}').",
      f"SELECT full_name, height_cm FROM players WHERE country_code = '{c}'")
q("Full names of all left-handed players (hand = 'L').", "SELECT full_name FROM players WHERE hand = 'L'")
q("Full names of the players listed as playing with both hands (hand = 'A').", "SELECT full_name FROM players WHERE hand = 'A'")
for h in (200, 205, 208):
    q(f"Players taller than {h} cm: full name and height.",
      f"SELECT full_name, height_cm FROM players WHERE height_cm > {h}")
for d in ("2003-01-01", "2005-01-01"):
    q(f"Players born on or after {d}: full name and birth date.",
      f"SELECT full_name, birth_date FROM players WHERE birth_date >= '{d}'")
for y in (2001, 2012, 2024):
    q(f"Every tournament of {y}: name, level, surface and start date.",
      f"SELECT name, level, surface, start_date FROM tournaments WHERE year = {y}")
for y in (2010, 2020):
    q(f"Names of the clay-court Masters tournaments (level 'M', surface 'Clay') of {y}.",
      f"SELECT name FROM tournaments WHERE level = 'M' AND surface = 'Clay' AND year = {y}")
for m in (300, 330):
    q(f"Matches that lasted more than {m} minutes: match_id, score and minutes.",
      f"SELECT match_id, score, minutes FROM matches WHERE minutes > {m}")
for p, y in [("Roger Federer", 2006), ("Rafael Nadal", 2010), ("Novak Djokovic", 2015), ("Carlos Alcaraz", 2023), ("Jannik Sinner", 2024)]:
    q(f"Using the v_matches view: every match {p} won in {y} - tournament name, round, loser's name and score.",
      f"SELECT tourney_name, round, loser_name, score FROM v_matches WHERE winner_name = '{p}' AND year = {y}",
      hint="v_matches already has the names - filter on winner_name and year.")
for s in SLAMS:
    q(f"Every {s} final in v_matches: year, winner, loser and score.",
      f"SELECT year, winner_name, loser_name, score FROM v_matches WHERE tourney_name = '{s}' AND round = 'F'")
q("Matches where a player ranked worse than 100 beat a top-10 player (from the matches table): match_id, winner_rank, loser_rank.",
  "SELECT match_id, winner_rank, loser_rank FROM matches WHERE winner_rank > 100 AND loser_rank <= 10")
q("Matches decided by a walkover (score exactly 'W/O'): match_id, tourney_id and round.",
  "SELECT match_id, tourney_id, round FROM matches WHERE score = 'W/O'")
q("Left-handed players from Australia: full name.", "SELECT full_name FROM players WHERE country_code = 'AUS' AND hand = 'L'")
q("Tournaments with a 128-player draw: name and year.", "SELECT name, year FROM tournaments WHERE draw_size = 128")
q("Tournaments played on carpet: name and year.", "SELECT name, year FROM tournaments WHERE surface = 'Carpet'")
q("Best-of-five matches that took less than 90 minutes: match_id, score, minutes.",
  "SELECT match_id, score, minutes FROM matches WHERE best_of = 5 AND minutes < 90")
q("Players whose last name is 'Murray': full name and country.", "SELECT full_name, country_code FROM players WHERE last_name = 'Murray'")
q("First-round matches (round 'R128') won by the No. 1 seed: match_id and tourney_id.",
  "SELECT match_id, tourney_id FROM matches WHERE winner_seed = 1 AND round = 'R128'")
for n in (40, 50):
    q(f"From match_stats: matches where the winner hit at least {n} aces - match_id and w_ace.",
      f"SELECT match_id, w_ace FROM match_stats WHERE w_ace >= {n}")
q("From match_stats: matches where the loser hit at least 20 more aces than the winner - match_id, l_ace, w_ace.",
  "SELECT match_id, l_ace, w_ace FROM match_stats WHERE l_ace - w_ace >= 20",
  hint="You can do arithmetic inside WHERE.")
q("Levels with a prestige of 3 or better (3 or less): code and name.", "SELECT code, name FROM levels WHERE prestige <= 3")
q("Rounds from the quarterfinal on (stage 5 or more): code and name.", "SELECT code, name FROM rounds WHERE stage >= 5")
q("Every edition of the 'Monte Carlo Masters': year and start date.", "SELECT year, start_date FROM tournaments WHERE name = 'Monte Carlo Masters'")
q("Matches in v_matches where the loser was ranked No. 1: year, tournament, round, winner and loser.",
  "SELECT year, tourney_name, round, winner_name, loser_name FROM v_matches WHERE loser_rank = 1")
q("Matches won by a player younger than 18 (winner_age): match_id, winner_age.", "SELECT match_id, winner_age FROM matches WHERE winner_age < 18")
q("Matches won by a player older than 36: match_id, winner_age.", "SELECT match_id, winner_age FROM matches WHERE winner_age > 36")
q("Tournaments of 2010 whose surface is not 'Hard': name and surface. (Think about what happens to a NULL surface.)",
  "SELECT name, surface FROM tournaments WHERE year = 2010 AND surface <> 'Hard'",
  hint="A comparison with NULL is never true, so NULL surfaces drop out of this filter.")
q("From match_stats: matches where the winner served 20 or more double faults - match_id, w_df.",
  "SELECT match_id, w_df FROM match_stats WHERE w_df >= 20")

# ───────────────────────────── Level 2 ─────────────────────────────
level(2)
q("The 10 tallest players: full name and height, tallest first (ties by name A-Z).",
  "SELECT full_name, height_cm FROM players WHERE height_cm IS NOT NULL ORDER BY height_cm DESC, full_name LIMIT 10", True)
q("The 10 shortest players whose height is known: full name and height, shortest first (ties by name).",
  "SELECT full_name, height_cm FROM players WHERE height_cm IS NOT NULL ORDER BY height_cm, full_name LIMIT 10", True)
q("The 10 youngest players (latest birth date first): full name and birth date (ties by name).",
  "SELECT full_name, birth_date FROM players WHERE birth_date IS NOT NULL ORDER BY birth_date DESC, full_name LIMIT 10", True)
q("The 5 oldest players by birth date (earliest first), ignoring unknown birth dates.",
  "SELECT full_name, birth_date FROM players WHERE birth_date IS NOT NULL ORDER BY birth_date, full_name LIMIT 5", True)
q("The distinct surfaces tournaments are played on (leave out NULL).", "SELECT DISTINCT surface FROM tournaments WHERE surface IS NOT NULL")
q("The distinct values of winner_entry in matches (including NULL).", "SELECT DISTINCT winner_entry FROM matches")
q("The distinct continents in countries, A-Z.", "SELECT DISTINCT continent FROM countries ORDER BY continent", True)
q("Every year that has tournaments, oldest first (each year once).", "SELECT DISTINCT year FROM tournaments ORDER BY year", True)
q("Players whose last name starts with 'Mc': full name.", "SELECT full_name FROM players WHERE last_name LIKE 'Mc%'")
q("Players with 'van' anywhere in their full name (any case): full name.", "SELECT full_name FROM players WHERE full_name LIKE '%van%'",
  hint="SQLite's LIKE ignores case for plain letters.")
q("Players whose first name ends in 'o': full name.", "SELECT full_name FROM players WHERE first_name LIKE '%o'")
q("Players whose last name has exactly 5 letters: full name.", "SELECT full_name FROM players WHERE last_name LIKE '_____'",
  hint="Each underscore matches exactly one character.")
q("Left-handed players from Spain, Argentina or Chile: full name and country (use IN).",
  "SELECT full_name, country_code FROM players WHERE hand = 'L' AND country_code IN ('ESP', 'ARG', 'CHI')")
q("Players from Switzerland or Austria: full name and country.", "SELECT full_name, country_code FROM players WHERE country_code IN ('SUI', 'AUT')")
q("Players between 170 and 175 cm tall (inclusive): full name and height.", "SELECT full_name, height_cm FROM players WHERE height_cm BETWEEN 170 AND 175")
q("Players born in 1990: full name and birth date (use BETWEEN on the date text).",
  "SELECT full_name, birth_date FROM players WHERE birth_date BETWEEN '1990-01-01' AND '1990-12-31'")
q("Players whose height is unknown: full name.", "SELECT full_name FROM players WHERE height_cm IS NULL",
  hint="= NULL never matches - use IS NULL.")
q("Players whose hand AND height are both unknown: full name.", "SELECT full_name FROM players WHERE hand IS NULL AND height_cm IS NULL")
q("Players whose birth date is unknown: full name and country.", "SELECT full_name, country_code FROM players WHERE birth_date IS NULL")
q("Grand Slam matches of 2015 with no recorded length (minutes): tournament, round, winner, loser.",
  "SELECT tourney_name, round, winner_name, loser_name FROM v_matches WHERE level = 'G' AND year = 2015 AND minutes IS NULL")
q("The 10 longest matches: year, tournament, winner, loser and minutes, longest first (ties by match_id).",
  "SELECT year, tourney_name, winner_name, loser_name, minutes FROM v_matches WHERE minutes IS NOT NULL ORDER BY minutes DESC, match_id LIMIT 10", True)
for s in ("Wimbledon", "Roland Garros"):
    q(f"The 5 longest matches at {s}: year, winner, loser, minutes, longest first (ties by match_id).",
      f"SELECT year, winner_name, loser_name, minutes FROM v_matches WHERE tourney_name = '{s}' AND minutes IS NOT NULL ORDER BY minutes DESC, match_id LIMIT 5", True)
q("The 5 shortest best-of-five matches that were completed (score not containing 'RET', 'W/O' or 'DEF'): year, tournament, winner, loser, score, minutes - shortest first, ties by match_id.",
  "SELECT year, tourney_name, winner_name, loser_name, score, minutes FROM v_matches WHERE best_of = 5 AND minutes IS NOT NULL "
  "AND score NOT LIKE '%RET%' AND score NOT LIKE '%W/O%' AND score NOT LIKE '%DEF%' ORDER BY minutes, match_id LIMIT 5", True)
q("From match_stats: for the 10 matches with the most winner service points (w_svpt, ties by match_id), show match_id, w_svpt and the winner's first-serve-in percentage (w_1st_in * 100.0 / w_svpt, 1 decimal), most service points first.",
  "SELECT match_id, w_svpt, ROUND(w_1st_in * 100.0 / w_svpt, 1) AS first_in_pct FROM match_stats ORDER BY w_svpt DESC, match_id LIMIT 10", True,
  hint="Multiply by 100.0 (not 100) so the division isn't done in whole numbers.")
q("Swiss players with known height: name as `player` and height in metres as `height_m` (height_cm / 100.0), tallest first, ties by name.",
  "SELECT full_name AS player, height_cm / 100.0 AS height_m FROM players WHERE country_code = 'SUI' AND height_cm IS NOT NULL ORDER BY height_cm DESC, full_name", True)
q("John Isner's and Ivo Karlovic's heights in feet (height_cm / 30.48, rounded to 2 decimals): full name and feet.",
  "SELECT full_name, ROUND(height_cm / 30.48, 2) AS feet FROM players WHERE full_name IN ('John Isner', 'Ivo Karlovic')")
q("Finals of 2024 tournaments (tourney_id starts with '2024-' and round 'F'): match_id and the ranking-points gap winner_rank_points - loser_rank_points as `gap`, biggest gap first (leave out unknown points, ties by match_id).",
  "SELECT match_id, winner_rank_points - loser_rank_points AS gap FROM matches WHERE tourney_id LIKE '2024-%' AND round = 'F' "
  "AND winner_rank_points IS NOT NULL AND loser_rank_points IS NOT NULL ORDER BY gap DESC, match_id", True)
q("The 11th to 20th tallest players (skip the first 10): full name and height, tallest first, ties by name.",
  "SELECT full_name, height_cm FROM players WHERE height_cm IS NOT NULL ORDER BY height_cm DESC, full_name LIMIT 10 OFFSET 10", True)
q("Page 3 (rows 21-30) of the 2019 tournaments listed by start date then name: name and start date.",
  "SELECT name, start_date FROM tournaments WHERE year = 2019 ORDER BY start_date, name LIMIT 10 OFFSET 20", True)
q("The 2023 Masters tournaments ordered by surface (A-Z) and then start date: name, surface, start date.",
  "SELECT name, surface, start_date FROM tournaments WHERE year = 2023 AND level = 'M' ORDER BY surface, start_date", True)
q("Wimbledon matches that ended with a retirement (score contains 'RET'): year, round, winner, loser, score.",
  "SELECT year, round, winner_name, loser_name, score FROM v_matches WHERE tourney_name = 'Wimbledon' AND score LIKE '%RET%'")
q("Grand Slam finals that had a tie-break where the loser of the tie-break reached double figures (the score has two digits in brackets, like '(10)'): year, tournament, winner, score.",
  "SELECT year, tourney_name, winner_name, score FROM v_matches WHERE level = 'G' AND round = 'F' AND score LIKE '%(__)%'")
q("Grand Slam finals with a 6-0 set in the score: year, tournament, winner, loser, score.",
  "SELECT year, tourney_name, winner_name, loser_name, score FROM v_matches WHERE level = 'G' AND round = 'F' AND (score LIKE '%6-0%' OR score LIKE '%0-6%')")
q("Players whose hand is neither 'R' nor 'L' using NOT IN: full name and hand. Notice who is missing from the answer.",
  "SELECT full_name, hand FROM players WHERE hand NOT IN ('R', 'L')",
  hint="NOT IN never matches NULL - players with an unknown hand aren't returned.")
q("Serbian players whose hand, birth date and height are all known: full name.",
  "SELECT full_name FROM players WHERE country_code = 'SRB' AND hand IS NOT NULL AND birth_date IS NOT NULL AND height_cm IS NOT NULL")
q("Each distinct (level, surface) pair in tournaments, ordered by level then surface.",
  "SELECT DISTINCT level, surface FROM tournaments ORDER BY level, surface", True)
q("The distinct round codes that appear in Grand Slam matches.", "SELECT DISTINCT round FROM v_matches WHERE level = 'G'")
q("The 5 most recent tournaments: name and start date, latest first (ties by name).",
  "SELECT name, start_date FROM tournaments ORDER BY start_date DESC, name LIMIT 5", True)
q("The first 5 Grand Slams in the data: name and start date, earliest first.",
  "SELECT name, start_date FROM tournaments WHERE level = 'G' ORDER BY start_date LIMIT 5", True)
q("Carlos Alcaraz's first match in the data (won or lost): date, tournament, winner and loser.",
  "SELECT tourney_date, tourney_name, winner_name, loser_name FROM v_matches WHERE 'Carlos Alcaraz' IN (winner_name, loser_name) ORDER BY tourney_date, match_id LIMIT 1", True,
  hint="'x' IN (col1, col2) is a short way to say col1 = 'x' OR col2 = 'x'.")
q("Novak Djokovic's 10 most recent wins: date, tournament, round, loser - latest first (ties by match_id, highest first).",
  "SELECT tourney_date, tourney_name, round, loser_name FROM v_matches WHERE winner_name = 'Novak Djokovic' ORDER BY tourney_date DESC, match_id DESC LIMIT 10", True)
q("The 3 longest matches Rafael Nadal lost: year, tournament, winner, minutes, longest first.",
  "SELECT year, tourney_name, winner_name, minutes FROM v_matches WHERE loser_name = 'Rafael Nadal' AND minutes IS NOT NULL ORDER BY minutes DESC, match_id LIMIT 3", True)
q("The 10 matches with the most aces by the winner: match_id, w_ace, w_svpt and the winner's ace rate w_ace * 1.0 / w_svpt rounded to 3 decimals - most aces first, ties by match_id.",
  "SELECT match_id, w_ace, w_svpt, ROUND(w_ace * 1.0 / w_svpt, 3) AS ace_rate FROM match_stats ORDER BY w_ace DESC, match_id LIMIT 10", True,
  hint="w_ace / w_svpt divides two integers and gives 0 - multiply by 1.0 first.")
q("Tournaments of 2015 whose draw size is known and isn't 32: name and draw size.",
  "SELECT name, draw_size FROM tournaments WHERE year = 2015 AND draw_size IS NOT NULL AND draw_size <> 32")
q("Matches of 2024 where the winner had no ranking (winner_rank unknown): tournament, round, winner, loser.",
  "SELECT tourney_name, round, winner_name, loser_name FROM v_matches WHERE year = 2024 AND winner_rank IS NULL")
q("The last carpet tournament in the data: name and start date.",
  "SELECT name, start_date FROM tournaments WHERE surface = 'Carpet' ORDER BY start_date DESC LIMIT 1")
for c, nm in [("USA", "American"), ("CRO", "Croatian"), ("FRA", "French")]:
    q(f"The 5 tallest {nm} players ('{c}'): full name and height, tallest first, ties by name.",
      f"SELECT full_name, height_cm FROM players WHERE country_code = '{c}' AND height_cm IS NOT NULL ORDER BY height_cm DESC, full_name LIMIT 5", True)

# ───────────────────────────── Level 3 ─────────────────────────────
level(3)
q("How many players are there?", "SELECT COUNT(*) FROM players")
q("How many players have a known height? Return COUNT(*) and COUNT(height_cm) side by side.",
  "SELECT COUNT(*), COUNT(height_cm) FROM players", hint="COUNT(column) skips NULLs; COUNT(*) counts rows.")
q("The average height of players (known heights only), rounded to 1 decimal.", "SELECT ROUND(AVG(height_cm), 1) FROM players")
q("The earliest and latest birth dates among players.", "SELECT MIN(birth_date), MAX(birth_date) FROM players")
q("How many different countries are players from?", "SELECT COUNT(DISTINCT country_code) FROM players")
q("Number of matches per year, oldest year first.", "SELECT year, COUNT(*) FROM v_matches GROUP BY year ORDER BY year", True)
q("Number of matches per surface (NULL surface as its own group).", "SELECT surface, COUNT(*) FROM v_matches GROUP BY surface")
q("Number of tournaments per level.", "SELECT level, COUNT(*) FROM tournaments GROUP BY level")
q("The 10 countries with the most players: country code and count, most first (ties by code).",
  "SELECT country_code, COUNT(*) AS n FROM players GROUP BY country_code ORDER BY n DESC, country_code LIMIT 10", True)
q("Countries with at least 50 players: code and count.", "SELECT country_code, COUNT(*) FROM players GROUP BY country_code HAVING COUNT(*) >= 50",
  hint="WHERE filters rows before grouping; HAVING filters the groups.")
q("Number of players per hand value (NULL included).", "SELECT hand, COUNT(*) FROM players GROUP BY hand")
for y in (2006, 2015, 2023):
    q(f"The 10 players with the most wins in {y}: name and wins, most first (ties by name).",
      f"SELECT winner_name, COUNT(*) AS wins FROM v_matches WHERE year = {y} GROUP BY winner_name ORDER BY wins DESC, winner_name LIMIT 10", True)
q(f"The 10 players with the most titles (see glossary): name and titles, most first (ties by name).",
  f"SELECT winner_name, COUNT(*) AS titles FROM v_matches WHERE {TITLE} GROUP BY winner_name ORDER BY titles DESC, winner_name LIMIT 10", True)
q("Players with 3 or more Grand Slam titles: name and number, most first (ties by name).",
  "SELECT winner_name, COUNT(*) AS slams FROM v_matches WHERE level = 'G' AND round = 'F' GROUP BY winner_name HAVING COUNT(*) >= 3 ORDER BY slams DESC, winner_name", True)
q("Average match length (minutes, 1 decimal) per round at Grand Slams, longest average first.",
  "SELECT round, ROUND(AVG(minutes), 1) AS avg_min FROM v_matches WHERE level = 'G' GROUP BY round ORDER BY avg_min DESC", True)
q("Average length (minutes, 1 decimal) of best-of-three matches per year, oldest first.",
  "SELECT year, ROUND(AVG(minutes), 1) FROM v_matches WHERE best_of = 3 GROUP BY year ORDER BY year", True)
q("The longest match (max minutes) on each surface (leave out a NULL surface).",
  "SELECT surface, MAX(minutes) FROM v_matches WHERE surface IS NOT NULL GROUP BY surface")
q("Matches per year with no recorded length: year and count, using COUNT(*) - COUNT(minutes). Oldest first.",
  "SELECT year, COUNT(*) - COUNT(minutes) AS missing FROM v_matches GROUP BY year ORDER BY year", True)
q("Years with more than 3,000 matches: year and count.", "SELECT year, COUNT(*) FROM v_matches GROUP BY year HAVING COUNT(*) > 3000")
q("Tournaments of 2010 per level and surface: level, surface, count.",
  "SELECT level, surface, COUNT(*) FROM tournaments WHERE year = 2010 GROUP BY level, surface")
q("How many different surfaces each level has been played on (NULL surfaces don't count).",
  "SELECT level, COUNT(DISTINCT surface) FROM tournaments GROUP BY level")
q("Number of different match winners each year, oldest first.",
  "SELECT year, COUNT(DISTINCT winner_name) FROM v_matches GROUP BY year ORDER BY year", True)
q("Number of different title winners each year, oldest first.",
  f"SELECT year, COUNT(DISTINCT winner_name) FROM v_matches WHERE {TITLE} GROUP BY year ORDER BY year", True)
for p in ("Roger Federer", "Rafael Nadal", "Novak Djokovic", "Andy Murray", "Carlos Alcaraz"):
    q(f"{p}'s wins per surface: surface and wins.", f"SELECT surface, COUNT(*) FROM v_matches WHERE winner_name = '{p}' GROUP BY surface")
for p in ("Roger Federer", "Rafael Nadal"):
    q(f"{p}'s losses per year, oldest first.", f"SELECT year, COUNT(*) FROM v_matches WHERE loser_name = '{p}' GROUP BY year ORDER BY year", True)
q("In Grand Slam finals: the average winner rank and the average loser rank (1 decimal each).",
  "SELECT ROUND(AVG(winner_rank), 1), ROUND(AVG(loser_rank), 1) FROM v_matches WHERE level = 'G' AND round = 'F'")
q("Tournament editions with at least 127 matches: tournament name and year.",
  "SELECT tourney_name, year FROM v_matches GROUP BY tourney_name, year HAVING COUNT(*) >= 127")
q("The 5 most common scores in finals (all levels): score and count, most first (ties by score).",
  "SELECT score, COUNT(*) AS n FROM v_matches WHERE round = 'F' GROUP BY score ORDER BY n DESC, score LIMIT 5", True)
q("The 10 most common scores overall: score and count, most first (ties by score).",
  "SELECT score, COUNT(*) AS n FROM v_matches GROUP BY score ORDER BY n DESC, score LIMIT 10", True)
q("Players with at least 500 wins: name and wins, most first.",
  "SELECT winner_name, COUNT(*) AS wins FROM v_matches GROUP BY winner_name HAVING COUNT(*) >= 500 ORDER BY wins DESC", True)
q("Players with at least 30 titles: name and titles.",
  f"SELECT winner_name, COUNT(*) FROM v_matches WHERE {TITLE} GROUP BY winner_name HAVING COUNT(*) >= 30")
q("Number of countries per continent.", "SELECT continent, COUNT(*) FROM countries GROUP BY continent")
q("Countries with at least 10 players of known height: code and average height (1 decimal) - the 10 tallest averages, tallest first (ties by code).",
  "SELECT country_code, ROUND(AVG(height_cm), 1) AS avg_h FROM players GROUP BY country_code HAVING COUNT(height_cm) >= 10 ORDER BY avg_h DESC, country_code LIMIT 10", True)
q("Total minutes played at Wimbledon 2019.", "SELECT SUM(minutes) FROM v_matches WHERE tourney_name = 'Wimbledon' AND year = 2019")
q("Total minutes played at each Grand Slam in 2019.", "SELECT tourney_name, SUM(minutes) FROM v_matches WHERE level = 'G' AND year = 2019 GROUP BY tourney_name")
for s in SLAMS:
    q(f"How many different players have won {s}?",
      f"SELECT COUNT(DISTINCT winner_name) FROM v_matches WHERE tourney_name = '{s}' AND round = 'F'")
q("Matches per round at Masters events (level 'M'): round and count.", "SELECT round, COUNT(*) FROM v_matches WHERE level = 'M' GROUP BY round")
q("From the matches table only: the youngest and the oldest winner_age in finals (round 'F').",
  "SELECT MIN(winner_age), MAX(winner_age) FROM matches WHERE round = 'F'")
q("From matches: number of wins per winner_entry value (NULL included).", "SELECT winner_entry, COUNT(*) FROM matches GROUP BY winner_entry")
q("From matches: number of matches per best_of value.", "SELECT best_of, COUNT(*) FROM matches GROUP BY best_of")

add_hard(q, level, BIG, SLAMS, TITLE, PM)

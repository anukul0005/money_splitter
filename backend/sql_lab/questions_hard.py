"""Levels 4-10 of the SQL practice questions (see questions.py)."""
from __future__ import annotations

DONE = "score NOT LIKE '%RET%' AND score NOT LIKE '%W/O%' AND score NOT LIKE '%DEF%' AND score NOT LIKE '%ABD%'"
SETS = "(LENGTH(score) - LENGTH(REPLACE(score, ' ', '')) + 1)"
# serving numbers, one row per player per match with stats
PS = """ps AS (
  SELECT m.match_id, m.winner_id AS player_id, t.surface, t.year, s.w_ace AS ace, s.w_df AS df, s.w_svpt AS svpt,
         s.w_1st_in AS first_in, s.w_1st_won AS first_won, s.w_2nd_won AS second_won, s.w_sv_gms AS sv_gms,
         s.w_bp_saved AS bp_saved, s.w_bp_faced AS bp_faced,
         s.l_svpt AS opp_svpt, s.l_1st_won AS opp_first_won, s.l_2nd_won AS opp_second_won
  FROM match_stats s JOIN matches m USING (match_id) JOIN tournaments t USING (tourney_id)
  UNION ALL
  SELECT m.match_id, m.loser_id, t.surface, t.year, s.l_ace, s.l_df, s.l_svpt, s.l_1st_in, s.l_1st_won, s.l_2nd_won,
         s.l_sv_gms, s.l_bp_saved, s.l_bp_faced, s.w_svpt, s.w_1st_won, s.w_2nd_won
  FROM match_stats s JOIN matches m USING (match_id) JOIN tournaments t USING (tourney_id))"""


def add_hard(q, level, BIG, SLAMS, TITLE, PM):
    big4 = "('Roger Federer', 'Rafael Nadal', 'Novak Djokovic', 'Andy Murray')"
    big3 = "('Roger Federer', 'Rafael Nadal', 'Novak Djokovic')"
    MT = "matches m JOIN tournaments t USING (tourney_id)"
    MTITLE = "m.round = 'F' AND t.level <> 'D'"

    # ───────────────────────────── Level 4 ─────────────────────────────
    level(4)
    q("Count players by height band: 'unknown' (NULL), 'short' (under 180), 'medium' (180-189), 'tall' (190+).",
      "SELECT CASE WHEN height_cm IS NULL THEN 'unknown' WHEN height_cm < 180 THEN 'short' WHEN height_cm < 190 THEN 'medium' "
      "ELSE 'tall' END AS band, COUNT(*) FROM players GROUP BY band",
      hint="Put the IS NULL test first - CASE stops at the first true branch.")
    q("Count players by hand, labelled 'Right', 'Left', 'Both' (A) and 'Unknown' (NULL).",
      "SELECT CASE hand WHEN 'R' THEN 'Right' WHEN 'L' THEN 'Left' WHEN 'A' THEN 'Both' ELSE 'Unknown' END AS h, COUNT(*) "
      "FROM players GROUP BY h")
    q("Spanish players with their hand, showing '?' when it is unknown: full name and hand.",
      "SELECT full_name, COALESCE(hand, '?') FROM players WHERE country_code = 'ESP'")
    q("Average player height two ways, 1 decimal each: AVG(height_cm), and AVG with unknown heights counted as 0. Why do they differ?",
      "SELECT ROUND(AVG(height_cm), 1), ROUND(AVG(COALESCE(height_cm, 0)), 1) FROM players",
      hint="AVG ignores NULLs; COALESCE turns them into zeros that drag the average down.")
    q("In match_stats: how many rows have w_svpt = 0, and the average winner ace rate (w_ace / w_svpt, 3 decimals) over all rows - using NULLIF so a zero doesn't break the division.",
      "SELECT SUM(w_svpt = 0), ROUND(AVG(w_ace * 1.0 / NULLIF(w_svpt, 0)), 3) FROM match_stats",
      hint="NULLIF(x, 0) is NULL when x is 0, and dividing by NULL gives NULL, which AVG skips.")
    q("For each year: matches with a recorded length and matches without one (two columns, using SUM(CASE ...)), oldest first.",
      "SELECT year, SUM(CASE WHEN minutes IS NULL THEN 0 ELSE 1 END), SUM(CASE WHEN minutes IS NULL THEN 1 ELSE 0 END) "
      "FROM v_matches GROUP BY year ORDER BY year", True)
    for p in BIG:
        q(f"{p}'s career in one row: wins, losses and win % (1 decimal).",
          f"SELECT SUM(winner_name = '{p}'), SUM(loser_name = '{p}'), ROUND(100.0 * SUM(winner_name = '{p}') / COUNT(*), 1) "
          f"FROM v_matches WHERE '{p}' IN (winner_name, loser_name)",
          hint="In SQLite a comparison is 1 or 0, so SUM(winner_name = '...') counts wins.")
    q("Rafael Nadal on clay, per year: wins and losses, oldest first.",
      "SELECT year, SUM(winner_name = 'Rafael Nadal'), SUM(loser_name = 'Rafael Nadal') FROM v_matches "
      "WHERE surface = 'Clay' AND 'Rafael Nadal' IN (winner_name, loser_name) GROUP BY year ORDER BY year", True)
    q("Upsets per level (both ranks known): number of upsets and upset % (1 decimal).",
      "SELECT level, SUM(winner_rank > loser_rank), ROUND(100.0 * SUM(winner_rank > loser_rank) / COUNT(*), 1) FROM v_matches "
      "WHERE winner_rank IS NOT NULL AND loser_rank IS NOT NULL GROUP BY level")
    q("Upset % (1 decimal) per round at Grand Slams (both ranks known).",
      "SELECT round, ROUND(100.0 * SUM(winner_rank > loser_rank) / COUNT(*), 1) FROM v_matches "
      "WHERE level = 'G' AND winner_rank IS NOT NULL AND loser_rank IS NOT NULL GROUP BY round")
    q("From matches: finals (round 'F') won by unseeded players and by seeded players - two numbers in one row.",
      "SELECT SUM(winner_seed IS NULL), SUM(winner_seed IS NOT NULL) FROM matches WHERE round = 'F'")
    q("Finals (from matches, round 'F') won per entry type, labelled 'Qualifier' (Q), 'Wild card' (WC), 'Lucky loser' (LL), everything else 'Other / direct'.",
      "SELECT CASE winner_entry WHEN 'Q' THEN 'Qualifier' WHEN 'WC' THEN 'Wild card' WHEN 'LL' THEN 'Lucky loser' ELSE 'Other / direct' END AS e, "
      "COUNT(*) FROM matches WHERE round = 'F' GROUP BY e")
    q("winner_entry has both 'Alt' and 'ALT'. Count wins per entry code after fixing the case (leave out NULL).",
      "SELECT UPPER(winner_entry), COUNT(*) FROM matches WHERE winner_entry IS NOT NULL GROUP BY UPPER(winner_entry)")
    q("Wins in 2024 tournaments (tourney_id starting '2024-') by winner age band: 'under 21', '21-24', '25-29', '30+', 'unknown'.",
      "SELECT CASE WHEN winner_age IS NULL THEN 'unknown' WHEN winner_age < 21 THEN 'under 21' WHEN winner_age < 25 THEN '21-24' "
      "WHEN winner_age < 30 THEN '25-29' ELSE '30+' END AS band, COUNT(*) FROM matches WHERE tourney_id LIKE '2024-%' GROUP BY band")
    q("Pivot: for 2000-2010, one row per year with the number of matches on Hard, Clay, Grass and Carpet as four columns. Oldest first.",
      "SELECT year, SUM(surface = 'Hard'), SUM(surface = 'Clay'), SUM(surface = 'Grass'), SUM(surface = 'Carpet') FROM v_matches "
      "WHERE year BETWEEN 2000 AND 2010 GROUP BY year ORDER BY year", True)
    q(f"Pivot: Grand Slam titles of Federer, Nadal, Djokovic and Murray - one row each with columns for the Australian Open, Roland Garros, Wimbledon and US Open (in that order).",
      f"SELECT winner_name, SUM(tourney_name = 'Australian Open'), SUM(tourney_name = 'Roland Garros'), SUM(tourney_name = 'Wimbledon'), "
      f"SUM(tourney_name = 'US Open') FROM v_matches WHERE level = 'G' AND round = 'F' AND winner_name IN {big4} GROUP BY winner_name")
    q("Pivot: players with 40+ titles, with their titles per level as columns G, M, F, A, O (in that order).",
      f"SELECT winner_name, SUM(level = 'G'), SUM(level = 'M'), SUM(level = 'F'), SUM(level = 'A'), SUM(level = 'O') FROM v_matches "
      f"WHERE {TITLE} GROUP BY winner_name HAVING COUNT(*) >= 40")
    q("Grand Slam matches with a known length: how many were 'marathon' (over 180 minutes) and how many 'normal'? Use iif().",
      "SELECT iif(minutes > 180, 'marathon', 'normal') AS kind, COUNT(*) FROM v_matches WHERE level = 'G' AND minutes IS NOT NULL GROUP BY kind")
    q("List round codes with F first, then SF, then QF, then the rest by stage from highest to lowest.",
      "SELECT code FROM rounds ORDER BY CASE code WHEN 'F' THEN 1 WHEN 'SF' THEN 2 WHEN 'QF' THEN 3 ELSE 4 END, stage DESC", True)
    q("All American players, tallest first, players with unknown height at the end (ties by name): full name and height.",
      "SELECT full_name, height_cm FROM players WHERE country_code = 'USA' ORDER BY height_cm IS NULL, height_cm DESC, full_name", True,
      hint="height_cm IS NULL is 0 or 1 - sorting on it first pushes the NULLs last.")
    q("A NULL report for players in one row: how many rows have hand, birth_date, height_cm and country_code missing.",
      "SELECT SUM(hand IS NULL), SUM(birth_date IS NULL), SUM(height_cm IS NULL), SUM(country_code IS NULL) FROM players")
    q("A NULL report for matches in one row: missing minutes, winner_rank, loser_rank and winner_seed.",
      "SELECT SUM(minutes IS NULL), SUM(winner_rank IS NULL), SUM(loser_rank IS NULL), SUM(winner_seed IS NULL) FROM matches")
    q("Years that have tournaments with an unknown draw size: year and how many.",
      "SELECT year, SUM(draw_size IS NULL) FROM tournaments GROUP BY year HAVING SUM(draw_size IS NULL) > 0")
    q("Best-of-five finals (matches table: round 'F', best_of 5): match_id and the winner's seed as text, or 'unseeded'.",
      "SELECT match_id, COALESCE(CAST(winner_seed AS TEXT), 'unseeded') FROM matches WHERE round = 'F' AND best_of = 5")
    q("For each level: number of best-of-3 and best-of-5 matches as two columns.",
      "SELECT level, SUM(best_of = 3), SUM(best_of = 5) FROM v_matches GROUP BY level")
    q("Matches with both ranks known, grouped as 'favourite won' (winner ranked better), 'upset by up to 50 places' and 'upset by more than 50': label and count.",
      "SELECT CASE WHEN winner_rank < loser_rank THEN 'favourite won' WHEN winner_rank - loser_rank <= 50 THEN 'upset by up to 50 places' "
      "ELSE 'upset by more than 50' END AS kind, COUNT(*) FROM v_matches WHERE winner_rank IS NOT NULL AND loser_rank IS NOT NULL GROUP BY kind")
    q("Per year: number of Grand Slam titles decided, and how many went to Federer, Nadal or Djokovic. Oldest first.",
      f"SELECT year, COUNT(*), SUM(winner_name IN {big3}) FROM v_matches WHERE level = 'G' AND round = 'F' GROUP BY year ORDER BY year", True)
    q("Per decade ('2000s', '2010s', '2020s'): number of matches and average minutes (1 decimal).",
      "SELECT CASE WHEN year < 2010 THEN '2000s' WHEN year < 2020 THEN '2010s' ELSE '2020s' END AS decade, COUNT(*), ROUND(AVG(minutes), 1) "
      "FROM v_matches GROUP BY decade")
    q("Countries with at least 30 players of known hand: code and % left-handed among those (1 decimal).",
      "SELECT country_code, ROUND(100.0 * SUM(hand = 'L') / COUNT(hand), 1) FROM players GROUP BY country_code HAVING COUNT(hand) >= 30")
    q("Countries with at least 50 players: code and % of their players whose height is known (1 decimal).",
      "SELECT country_code, ROUND(100.0 * COUNT(height_cm) / COUNT(*), 1) FROM players GROUP BY country_code HAVING COUNT(*) >= 50")
    q("From matches, for best-of-3 and best-of-5 separately: % of matches (both ages known) won by the younger player (1 decimal).",
      "SELECT best_of, ROUND(100.0 * SUM(winner_age < loser_age) / COUNT(*), 1) FROM matches "
      "WHERE winner_age IS NOT NULL AND loser_age IS NOT NULL GROUP BY best_of")
    q("Per year: % of matches (both ranks known) won by the better-ranked player (1 decimal), oldest first.",
      "SELECT year, ROUND(100.0 * SUM(winner_rank < loser_rank) / COUNT(*), 1) FROM v_matches "
      "WHERE winner_rank IS NOT NULL AND loser_rank IS NOT NULL GROUP BY year ORDER BY year", True)
    q("Per surface: % of matches (both ranks known) won by the better-ranked player (1 decimal).",
      "SELECT surface, ROUND(100.0 * SUM(winner_rank < loser_rank) / COUNT(*), 1) FROM v_matches "
      "WHERE winner_rank IS NOT NULL AND loser_rank IS NOT NULL GROUP BY surface")
    for p in ("Roger Federer", "Rafael Nadal", "Novak Djokovic"):
        q(f"{p} per level: wins and losses.",
          f"SELECT level, SUM(winner_name = '{p}'), SUM(loser_name = '{p}') FROM v_matches WHERE '{p}' IN (winner_name, loser_name) GROUP BY level")
    q("Per year: matches ended by retirement (score contains 'RET') and walkovers (score = 'W/O') as two columns, oldest first.",
      "SELECT year, SUM(score LIKE '%RET%'), SUM(score = 'W/O') FROM v_matches GROUP BY year ORDER BY year", True)
    q("Per level: average minutes of best-of-3 and of best-of-5 matches as two columns (1 decimal; NULL where there are none).",
      "SELECT level, ROUND(AVG(CASE WHEN best_of = 3 THEN minutes END), 1), ROUND(AVG(CASE WHEN best_of = 5 THEN minutes END), 1) "
      "FROM v_matches GROUP BY level", hint="CASE without ELSE gives NULL, which AVG ignores.")
    q("British players: full name and 'above', 'below' or 'equal' to 185 cm, or 'unknown'.",
      "SELECT full_name, CASE WHEN height_cm IS NULL THEN 'unknown' WHEN height_cm > 185 THEN 'above' WHEN height_cm < 185 THEN 'below' "
      "ELSE 'equal' END FROM players WHERE country_code = 'GBR'")
    q("Count players by birth decade: 'before 1970', '1970s', '1980s', '1990s', '2000s', 'unknown' (compare the date text).",
      "SELECT CASE WHEN birth_date IS NULL THEN 'unknown' WHEN birth_date < '1970' THEN 'before 1970' WHEN birth_date < '1980' THEN '1970s' "
      "WHEN birth_date < '1990' THEN '1980s' WHEN birth_date < '2000' THEN '1990s' ELSE '2000s' END AS d, COUNT(*) FROM players GROUP BY d",
      hint="Text compares character by character, so '1985-03-01' < '1990' is true.")
    q("For each Grand Slam: % of its matches with a recorded length (1 decimal).",
      "SELECT tourney_name, ROUND(100.0 * COUNT(minutes) / COUNT(*), 1) FROM v_matches WHERE level = 'G' GROUP BY tourney_name")
    q("2019 by surface: wins of Nadal, Djokovic and Federer as three columns (in that order).",
      "SELECT surface, SUM(winner_name = 'Rafael Nadal'), SUM(winner_name = 'Novak Djokovic'), SUM(winner_name = 'Roger Federer') "
      "FROM v_matches WHERE year = 2019 GROUP BY surface")
    q("The 2020 tournaments with their level spelled out by CASE (G 'Grand Slam', M 'Masters 1000', F 'Tour Finals', A 'ATP 250 / 500', D 'Davis Cup', O 'Olympics'): name and level name.",
      "SELECT name, CASE level WHEN 'G' THEN 'Grand Slam' WHEN 'M' THEN 'Masters 1000' WHEN 'F' THEN 'Tour Finals' WHEN 'A' THEN 'ATP 250 / 500' "
      "WHEN 'D' THEN 'Davis Cup' WHEN 'O' THEN 'Olympics' END FROM tournaments WHERE year = 2020")
    q("Per year, among titles: how many champions were ranked outside the top 20 and how many had no rank. Oldest first.",
      f"SELECT year, SUM(winner_rank > 20), SUM(winner_rank IS NULL) FROM v_matches WHERE {TITLE} GROUP BY year ORDER BY year", True)
    q("2023 Grand Slam matches (loser rank known), treating an unknown winner rank as 2000: the 5 biggest upsets by winner rank minus loser rank - winner, loser, winner rank (after the fix), loser rank, gap. Biggest first, ties by match_id.",
      "SELECT winner_name, loser_name, COALESCE(winner_rank, 2000) AS wr, loser_rank, COALESCE(winner_rank, 2000) - loser_rank AS gap "
      "FROM v_matches WHERE level = 'G' AND year = 2023 AND loser_rank IS NOT NULL ORDER BY gap DESC, match_id LIMIT 5", True)

    # ───────────────────────────── Level 5 ─────────────────────────────
    level(5)
    q("Swiss players with their country's name (join players to countries): full name and country name.",
      "SELECT p.full_name, c.name FROM players p JOIN countries c ON c.code = p.country_code WHERE p.country_code = 'SUI'")
    q("Players whose country code is not in the countries table: full name and code (LEFT JOIN, then keep the misses).",
      "SELECT p.full_name, p.country_code FROM players p LEFT JOIN countries c ON c.code = p.country_code WHERE c.code IS NULL",
      hint="After a LEFT JOIN, the right side's columns are NULL where nothing matched.")
    q("Number of players per continent.", "SELECT c.continent, COUNT(*) FROM players p JOIN countries c ON c.code = p.country_code GROUP BY c.continent")
    q("Without v_matches: the 2008 Wimbledon final - winner name, loser name and score (join players twice).",
      "SELECT w.full_name, l.full_name, m.score FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id "
      "WHERE t.name = 'Wimbledon' AND t.year = 2008 AND m.round = 'F'",
      hint="players appears twice, under two aliases: one for the winner, one for the loser.")
    for p in ("Roger Federer", "Rafael Nadal", "Novak Djokovic"):
        q(f"Without v_matches: {p}'s wins per surface (his player_id is {BIG[p]}).",
          f"SELECT t.surface, COUNT(*) FROM {MT} WHERE m.winner_id = {BIG[p]} GROUP BY t.surface")
    q("Titles per surface for Federer, Nadal and Djokovic: name, surface, titles (from the base tables).",
      f"SELECT p.full_name, t.surface, COUNT(*) FROM {MT} JOIN players p ON p.player_id = m.winner_id "
      f"WHERE {MTITLE} AND p.full_name IN {big3} GROUP BY p.full_name, t.surface")
    q("Total aces (winner + loser) per year, oldest first.",
      "SELECT t.year, SUM(s.w_ace + s.l_ace) FROM match_stats s JOIN matches m USING (match_id) JOIN tournaments t USING (tourney_id) "
      "GROUP BY t.year ORDER BY t.year", True)
    q("The 10 players with the most aces in matches they won: name and aces, most first (ties by name).",
      "SELECT p.full_name, SUM(s.w_ace) AS aces FROM match_stats s JOIN matches m USING (match_id) JOIN players p ON p.player_id = m.winner_id "
      "GROUP BY p.player_id ORDER BY aces DESC, p.full_name LIMIT 10", True)
    q("Average aces per match (both players together, 1 decimal) by surface.",
      "SELECT t.surface, ROUND(AVG(s.w_ace + s.l_ace), 1) FROM match_stats s JOIN matches m USING (match_id) JOIN tournaments t USING (tourney_id) GROUP BY t.surface")
    for p in ("Roger Federer", "Novak Djokovic"):
        q(f"{p}'s first-serve-in % (sum of w_1st_in * 100 / sum of w_svpt, 1 decimal) in the matches he won, by surface.",
          f"SELECT t.surface, ROUND(100.0 * SUM(s.w_1st_in) / SUM(s.w_svpt), 1) FROM match_stats s JOIN matches m USING (match_id) "
          f"JOIN tournaments t USING (tourney_id) WHERE m.winner_id = {BIG[p]} GROUP BY t.surface")
    q("Matches where the winner faced 20 or more break points: winner, loser, break points faced and saved.",
      "SELECT w.full_name, l.full_name, s.w_bp_faced, s.w_bp_saved FROM match_stats s JOIN matches m USING (match_id) "
      "JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id WHERE s.w_bp_faced >= 20")
    q("The 10 countries with the most titles: country code and titles, most first (ties by code).",
      f"SELECT p.country_code, COUNT(*) AS n FROM {MT} JOIN players p ON p.player_id = m.winner_id WHERE {MTITLE} "
      f"GROUP BY p.country_code ORDER BY n DESC, p.country_code LIMIT 10", True)
    q("Grand Slam titles per country, by country name.",
      "SELECT c.name, COUNT(*) FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id "
      "JOIN countries c ON c.code = p.country_code WHERE t.level = 'G' AND m.round = 'F' GROUP BY c.name")
    q("How many matches did Spanish players win against Argentine players?",
      "SELECT COUNT(*) FROM matches m JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id "
      "WHERE w.country_code = 'ESP' AND l.country_code = 'ARG'")
    q("Left vs right: in one row, wins by a left-hander over a right-hander, and wins by a right-hander over a left-hander.",
      "SELECT SUM(w.hand = 'L' AND l.hand = 'R'), SUM(w.hand = 'R' AND l.hand = 'L') FROM matches m "
      "JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id")
    q("When both heights are known and different: % of matches won by the taller player (1 decimal).",
      "SELECT ROUND(100.0 * SUM(w.height_cm > l.height_cm) / COUNT(*), 1) FROM matches m JOIN players w ON w.player_id = m.winner_id "
      "JOIN players l ON l.player_id = m.loser_id WHERE w.height_cm IS NOT NULL AND l.height_cm IS NOT NULL AND w.height_cm <> l.height_cm")
    q("The same, per surface: % of matches won by the taller player (1 decimal).",
      "SELECT t.surface, ROUND(100.0 * SUM(w.height_cm > l.height_cm) / COUNT(*), 1) FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id "
      "WHERE w.height_cm IS NOT NULL AND l.height_cm IS NOT NULL AND w.height_cm <> l.height_cm GROUP BY t.surface")
    q("Per year: % of matches that have a match_stats row (1 decimal), oldest first.",
      "SELECT t.year, ROUND(100.0 * COUNT(s.match_id) / COUNT(*), 1) FROM matches m JOIN tournaments t USING (tourney_id) "
      "LEFT JOIN match_stats s USING (match_id) GROUP BY t.year ORDER BY t.year", True,
      hint="COUNT(s.match_id) counts only the matches the LEFT JOIN found stats for.")
    q("How many 2019 Grand Slam matches have no match_stats row?",
      "SELECT COUNT(*) FROM matches m JOIN tournaments t USING (tourney_id) LEFT JOIN match_stats s USING (match_id) "
      "WHERE t.level = 'G' AND t.year = 2019 AND s.match_id IS NULL")
    q("Pairs of players from the same country born on the same day (self-join, each pair once): both names and the date.",
      "SELECT a.full_name, b.full_name, a.birth_date FROM players a JOIN players b ON a.birth_date = b.birth_date "
      "AND a.country_code = b.country_code AND a.player_id < b.player_id",
      hint="a.player_id < b.player_id keeps each pair once and stops a player pairing with himself.")
    q("Matches per level, showing the level's name, ordered by prestige (biggest first).",
      "SELECT l.name, COUNT(*) FROM matches m JOIN tournaments t USING (tourney_id) JOIN levels l ON l.code = t.level "
      "GROUP BY l.code ORDER BY l.prestige", True)
    q("Average minutes per round at Grand Slams, showing the round's name, in draw order (rounds.stage).",
      "SELECT r.name, ROUND(AVG(m.minutes), 1) FROM matches m JOIN tournaments t USING (tourney_id) JOIN rounds r ON r.code = m.round "
      "WHERE t.level = 'G' GROUP BY r.code ORDER BY r.stage", True)
    for p in ("Roger Federer", "Rafael Nadal", "Novak Djokovic", "Andy Murray"):
        pid = BIG[p]
        q(f"Every Grand Slam final {p} played, in date order: year, tournament, opponent, and 'won' or 'lost'.",
          f"SELECT t.year, t.name, CASE WHEN m.winner_id = {pid} THEN l.full_name ELSE w.full_name END, "
          f"CASE WHEN m.winner_id = {pid} THEN 'won' ELSE 'lost' END FROM {MT} "
          f"JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id "
          f"WHERE t.level = 'G' AND m.round = 'F' AND {pid} IN (m.winner_id, m.loser_id) ORDER BY t.start_date", True)
    for a, b in [("Roger Federer", "Rafael Nadal"), ("Novak Djokovic", "Rafael Nadal"), ("Novak Djokovic", "Roger Federer"),
                 ("Carlos Alcaraz", "Jannik Sinner")]:
        q(f"Every {a} v {b} match in date order (ties by match_id): year, tournament, round, winner's name.",
          f"SELECT t.year, t.name, m.round, w.full_name FROM {MT} JOIN players w ON w.player_id = m.winner_id "
          f"WHERE (m.winner_id = {BIG[a]} AND m.loser_id = {BIG[b]}) OR (m.winner_id = {BIG[b]} AND m.loser_id = {BIG[a]}) "
          f"ORDER BY t.start_date, m.match_id", True)
    q("Matches between two players from the same country, per level.",
      "SELECT t.level, COUNT(*) FROM matches m JOIN tournaments t USING (tourney_id) JOIN players w ON w.player_id = m.winner_id "
      "JOIN players l ON l.player_id = m.loser_id WHERE w.country_code = l.country_code GROUP BY t.level")
    q("Grand Slam titles per continent.",
      "SELECT c.continent, COUNT(*) FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id "
      "JOIN countries c ON c.code = p.country_code WHERE t.level = 'G' AND m.round = 'F' GROUP BY c.continent")
    q("Players who never lost a match in the data (LEFT JOIN matches on loser_id): full name.",
      "SELECT p.full_name FROM players p LEFT JOIN matches m ON m.loser_id = p.player_id WHERE m.match_id IS NULL")
    q("How many players never won a match?",
      "SELECT COUNT(*) FROM players p LEFT JOIN matches m ON m.winner_id = p.player_id WHERE m.match_id IS NULL")
    q("Average height (1 decimal) of Grand Slam champions, counting once per title.",
      "SELECT ROUND(AVG(p.height_cm), 1) FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id "
      "WHERE t.level = 'G' AND m.round = 'F'")
    q("The 2023 Masters champions: tournament and champion.",
      f"SELECT t.name, p.full_name FROM {MT} JOIN players p ON p.player_id = m.winner_id WHERE t.year = 2023 AND t.level = 'M' AND m.round = 'F'")
    for y in (2008, 2016, 2024):
        q(f"Champions of {y} at Grand Slam, Masters and Tour Finals level: tournament, level, champion.",
          f"SELECT t.name, t.level, p.full_name FROM {MT} JOIN players p ON p.player_id = m.winner_id "
          f"WHERE t.year = {y} AND t.level IN ('G', 'M', 'F') AND m.round = 'F'")
    q("Matches where the loser hit more than 30 aces and more than the winner: winner, loser, loser's aces, winner's aces.",
      "SELECT w.full_name, l.full_name, s.l_ace, s.w_ace FROM match_stats s JOIN matches m USING (match_id) "
      "JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id WHERE s.l_ace > 30 AND s.l_ace > s.w_ace")
    q("In Grand Slam finals: average double faults of the winner and of the loser (1 decimal each).",
      "SELECT ROUND(AVG(s.w_df), 1), ROUND(AVG(s.l_df), 1) FROM match_stats s JOIN matches m USING (match_id) "
      "JOIN tournaments t USING (tourney_id) WHERE t.level = 'G' AND m.round = 'F'")
    q("Losses while ranked No. 1, per player: name and count.",
      "SELECT l.full_name, COUNT(*) FROM matches m JOIN players l ON l.player_id = m.loser_id WHERE m.loser_rank = 1 GROUP BY l.full_name")
    q("Every level x surface combination (surfaces that exist, NULL left out) with its number of tournaments - including 0 where there are none. Use CROSS JOIN then LEFT JOIN.",
      "SELECT l.code, s.surface, COUNT(t.tourney_id) FROM levels l CROSS JOIN (SELECT DISTINCT surface FROM tournaments WHERE surface IS NOT NULL) s "
      "LEFT JOIN tournaments t ON t.level = l.code AND t.surface = s.surface GROUP BY l.code, s.surface")
    q("Countries in the countries table whose players never won a match: country name.",
      "SELECT c.name FROM countries c LEFT JOIN players p ON p.country_code = c.code LEFT JOIN matches m ON m.winner_id = p.player_id "
      "GROUP BY c.code HAVING COUNT(m.match_id) = 0")
    q("Countries with at least 50 players: code, number of players, and number of those players who won a title.",
      "SELECT p.country_code, COUNT(DISTINCT p.player_id), COUNT(DISTINCT CASE WHEN t.tourney_id IS NOT NULL THEN p.player_id END) "
      "FROM players p LEFT JOIN matches m ON m.winner_id = p.player_id AND m.round = 'F' "
      "LEFT JOIN tournaments t ON t.tourney_id = m.tourney_id AND t.level <> 'D' "
      "GROUP BY p.country_code HAVING COUNT(DISTINCT p.player_id) >= 50",
      hint="Put the final / level conditions in the ON clauses - in WHERE they'd throw away players with no title.")
    q("Titles won by wild cards (winner_entry 'WC'): year, tournament, champion.",
      f"SELECT t.year, t.name, p.full_name FROM {MT} JOIN players p ON p.player_id = m.winner_id WHERE {MTITLE} AND m.winner_entry = 'WC'")
    q("Grand Slam match wins by Asian players per year, oldest first.",
      "SELECT t.year, COUNT(*) FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id "
      "JOIN countries c ON c.code = p.country_code WHERE c.continent = 'Asia' AND t.level = 'G' GROUP BY t.year ORDER BY t.year", True)

    # ───────────────────────────── Level 6 ─────────────────────────────
    level(6)
    TW = f"SELECT m.winner_id FROM {MT} WHERE"
    q("Players taller than the average player: full name and height.",
      "SELECT full_name, height_cm FROM players WHERE height_cm > (SELECT AVG(height_cm) FROM players)",
      hint="A scalar subquery returns one value you can compare with.")
    q("Tournament editions with more matches than the average edition: name, year, matches.",
      "SELECT t.name, t.year, COUNT(*) FROM matches m JOIN tournaments t USING (tourney_id) GROUP BY t.tourney_id "
      "HAVING COUNT(*) > (SELECT AVG(n) FROM (SELECT COUNT(*) AS n FROM matches GROUP BY tourney_id))")
    q("Per level: how many matches lasted longer than the average for their best_of (use a derived table of averages per best_of).",
      "SELECT t.level, COUNT(*) FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN (SELECT best_of, AVG(minutes) AS a FROM matches GROUP BY best_of) b ON b.best_of = m.best_of "
      "WHERE m.minutes > b.a GROUP BY t.level")
    q("Wimbledon champions (IN with a subquery): full name.",
      f"SELECT full_name FROM players WHERE player_id IN ({TW} t.name = 'Wimbledon' AND m.round = 'F')")
    q("Players who won all four Grand Slams: full name.",
      f"SELECT p.full_name FROM players p WHERE (SELECT COUNT(DISTINCT t.name) FROM {MT} "
      f"WHERE m.winner_id = p.player_id AND t.level = 'G' AND m.round = 'F') = 4")
    q("Players who won a Grand Slam but never a Masters title: full name.",
      f"SELECT full_name FROM players WHERE player_id IN ({TW} t.level = 'G' AND m.round = 'F') "
      f"AND player_id NOT IN ({TW} t.level = 'M' AND m.round = 'F')")
    q("Players with titles on hard, clay and grass: full name.",
      f"SELECT full_name FROM players WHERE player_id IN (SELECT m.winner_id FROM {MT} WHERE {MTITLE} "
      f"AND t.surface IN ('Hard', 'Clay', 'Grass') GROUP BY m.winner_id HAVING COUNT(DISTINCT t.surface) = 3)")
    q("Players who reached a Grand Slam final but never won one: full name.",
      f"SELECT full_name FROM players WHERE player_id IN (SELECT m.loser_id FROM {MT} WHERE t.level = 'G' AND m.round = 'F') "
      f"AND player_id NOT IN ({TW} t.level = 'G' AND m.round = 'F')")
    q("Countries (by name) with at least one Grand Slam champion - use EXISTS.",
      f"SELECT c.name FROM countries c WHERE EXISTS (SELECT 1 FROM players p JOIN matches m ON m.winner_id = p.player_id "
      f"JOIN tournaments t ON t.tourney_id = m.tourney_id WHERE p.country_code = c.code AND t.level = 'G' AND m.round = 'F')")
    q("For players with at least 100 wins: full name and their longest win in minutes (correlated subqueries).",
      "SELECT p.full_name, (SELECT MAX(minutes) FROM matches m WHERE m.winner_id = p.player_id) FROM players p "
      "WHERE (SELECT COUNT(*) FROM matches m WHERE m.winner_id = p.player_id) >= 100")
    q("Per level: the average number of titles per champion (1 decimal) - count titles per (level, player) in a derived table first.",
      f"SELECT level, ROUND(AVG(n), 1) FROM (SELECT t.level, m.winner_id, COUNT(*) AS n FROM {MT} WHERE {MTITLE} "
      f"GROUP BY t.level, m.winner_id) GROUP BY level")
    q("The longest match of each year (all of them if tied): year, tournament, winner, loser, minutes - by year, then match_id. Use a derived table of each year's maximum.",
      "SELECT v.year, v.tourney_name, v.winner_name, v.loser_name, v.minutes FROM v_matches v "
      "JOIN (SELECT year, MAX(minutes) AS mx FROM v_matches GROUP BY year) b ON b.year = v.year AND v.minutes = b.mx ORDER BY v.year, v.match_id", True)
    q("The youngest champion of each Grand Slam (by winner_age in matches): tournament, champion, age.",
      "SELECT t.name, p.full_name, m.winner_age FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id "
      "WHERE t.level = 'G' AND m.round = 'F' AND m.winner_age = (SELECT MIN(m2.winner_age) FROM matches m2 "
      "JOIN tournaments t2 USING (tourney_id) WHERE t2.name = t.name AND m2.round = 'F')")
    q("The player(s) with the most wins each year: year, name, wins - by year then name.",
      "SELECT a.year, a.winner_name, a.n FROM (SELECT year, winner_name, COUNT(*) AS n FROM v_matches GROUP BY year, winner_name) a "
      "JOIN (SELECT year, MAX(n) AS mx FROM (SELECT year, winner_name, COUNT(*) AS n FROM v_matches GROUP BY year, winner_name) GROUP BY year) b "
      "ON a.year = b.year AND a.n = b.mx ORDER BY a.year, a.winner_name", True)
    q("Players who won a match while ranked No. 1: full name.",
      "SELECT full_name FROM players WHERE player_id IN (SELECT winner_id FROM matches WHERE winner_rank = 1)")
    q(f"Federer, Nadal, Djokovic and Murray: name, wins, and their share of all match wins in the data (%, 2 decimals) using a scalar subquery.",
      f"SELECT p.full_name, COUNT(*), ROUND(100.0 * COUNT(*) / (SELECT COUNT(*) FROM matches), 2) FROM matches m "
      f"JOIN players p ON p.player_id = m.winner_id WHERE p.full_name IN {big4} GROUP BY p.full_name")
    for p in ("Andy Murray", "Andy Roddick", "Lleyton Hewitt"):
        q(f"Players with more wins than {p}: name and wins.",
          f"SELECT winner_name, COUNT(*) FROM v_matches GROUP BY winner_name "
          f"HAVING COUNT(*) > (SELECT COUNT(*) FROM v_matches WHERE winner_name = '{p}')")
    q("2024 finals that lasted longer than the 2024 Wimbledon final: tournament and minutes.",
      "SELECT tourney_name, minutes FROM v_matches WHERE year = 2024 AND round = 'F' AND minutes > "
      "(SELECT minutes FROM v_matches WHERE tourney_name = 'Wimbledon' AND year = 2024 AND round = 'F')")
    for p in ("Roger Federer", "Rafael Nadal", "Novak Djokovic"):
        pid = BIG[p]
        q(f"Opponents {p} beat at least 3 times and never lost to: name and wins over them.",
          f"SELECT l.full_name, COUNT(*) FROM matches m JOIN players l ON l.player_id = m.loser_id WHERE m.winner_id = {pid} "
          f"AND m.loser_id NOT IN (SELECT winner_id FROM matches WHERE loser_id = {pid}) GROUP BY m.loser_id HAVING COUNT(*) >= 3")
    for p in ("Rafael Nadal", "Roger Federer", "Novak Djokovic"):
        q(f"Tournaments {p} won more than 5 times: name and titles.",
          f"SELECT tourney_name, COUNT(*) FROM v_matches WHERE winner_name = '{p}' AND {TITLE} GROUP BY tourney_name HAVING COUNT(*) > 5")
    for y in (2010, 2018, 2023):
        q(f"Players whose first title came in {y}: full name.",
          f"SELECT p.full_name FROM players p WHERE (SELECT MIN(t.year) FROM {MT} WHERE m.winner_id = p.player_id AND {MTITLE}) = {y}")
    q("Players whose first ever match win came at a Grand Slam: full name.",
      "SELECT p.full_name FROM players p WHERE (SELECT t.level FROM matches m JOIN tournaments t USING (tourney_id) "
      "WHERE m.winner_id = p.player_id ORDER BY t.start_date, m.match_id LIMIT 1) = 'G'")
    q("Wimbledon finals with the same winner and loser as that year's Roland Garros final (use a row value: (a, b, c) IN (SELECT ...)): year, winner, loser.",
      "SELECT year, winner_name, loser_name FROM v_matches WHERE tourney_name = 'Wimbledon' AND round = 'F' "
      "AND (year, winner_name, loser_name) IN (SELECT year, winner_name, loser_name FROM v_matches WHERE tourney_name = 'Roland Garros' AND round = 'F')")
    q("Countries with at least 5 players of known height whose average height beats the overall average: code and average (1 decimal).",
      "SELECT country_code, ROUND(AVG(height_cm), 1) FROM players GROUP BY country_code "
      "HAVING COUNT(height_cm) >= 5 AND AVG(height_cm) > (SELECT AVG(height_cm) FROM players)")
    q("Surfaces where Rafael Nadal's win % beats his overall win %: surface and win % (1 decimal).",
      "SELECT surface, ROUND(100.0 * SUM(winner_name = 'Rafael Nadal') / COUNT(*), 1) FROM v_matches "
      "WHERE 'Rafael Nadal' IN (winner_name, loser_name) GROUP BY surface HAVING 1.0 * SUM(winner_name = 'Rafael Nadal') / COUNT(*) > "
      "(SELECT 1.0 * SUM(winner_name = 'Rafael Nadal') / COUNT(*) FROM v_matches WHERE 'Rafael Nadal' IN (winner_name, loser_name))")
    q("Levels whose average match is longer than the overall average: level and average minutes (1 decimal).",
      "SELECT level, ROUND(AVG(minutes), 1) FROM v_matches GROUP BY level HAVING AVG(minutes) > (SELECT AVG(minutes) FROM matches)")
    q("Players who beat a world No. 1 but never played a match while ranked No. 1 themselves: full name.",
      "SELECT full_name FROM players WHERE player_id IN (SELECT winner_id FROM matches WHERE loser_rank = 1) "
      "AND player_id NOT IN (SELECT winner_id FROM matches WHERE winner_rank = 1) "
      "AND player_id NOT IN (SELECT loser_id FROM matches WHERE loser_rank = 1)")
    q("Title winners grouped by how many titles they have: '1', '2-5', '6-20', '21+' and how many players in each.",
      f"SELECT CASE WHEN n = 1 THEN '1' WHEN n <= 5 THEN '2-5' WHEN n <= 20 THEN '6-20' ELSE '21+' END AS b, COUNT(*) "
      f"FROM (SELECT m.winner_id, COUNT(*) AS n FROM {MT} WHERE {MTITLE} GROUP BY m.winner_id) GROUP BY b")
    q("For countries whose players have at least 1,000 wins in total: the country's player with the most wins - code, name, wins.",
      "SELECT a.country_code, a.full_name, a.n FROM "
      "(SELECT p.country_code, p.full_name, COUNT(*) AS n FROM matches m JOIN players p ON p.player_id = m.winner_id GROUP BY p.player_id) a "
      "JOIN (SELECT country_code, MAX(n) AS mx, SUM(n) AS tot FROM (SELECT p.country_code, COUNT(*) AS n FROM matches m "
      "JOIN players p ON p.player_id = m.winner_id GROUP BY p.player_id) GROUP BY country_code) b "
      "ON a.country_code = b.country_code AND a.n = b.mx WHERE b.tot >= 1000")
    q("Players who won a title in at least 10 different years: name and number of years.",
      f"SELECT winner_name, COUNT(DISTINCT year) FROM v_matches WHERE {TITLE} GROUP BY winner_name HAVING COUNT(DISTINCT year) >= 10")
    q("The second-longest match length in minutes (one number).",
      "SELECT MAX(minutes) FROM matches WHERE minutes < (SELECT MAX(minutes) FROM matches)")
    q("The tournament edition with the highest average match length, among editions with at least 20 timed matches: name, year, average (1 decimal).",
      "SELECT name, year, ROUND(a, 1) FROM (SELECT t.name, t.year, AVG(m.minutes) AS a, COUNT(m.minutes) AS c FROM matches m "
      "JOIN tournaments t USING (tourney_id) GROUP BY t.tourney_id) WHERE c >= 20 ORDER BY a DESC LIMIT 1")
    q("Players who played at least one Grand Slam final and never lost one: full name.",
      f"SELECT p.full_name FROM players p WHERE p.player_id IN ({TW} t.level = 'G' AND m.round = 'F') "
      f"AND NOT EXISTS (SELECT 1 FROM {MT} WHERE t.level = 'G' AND m.round = 'F' AND m.loser_id = p.player_id)")
    q("The year(s) with the most different Masters champions: year and number.",
      "SELECT year, n FROM (SELECT year, COUNT(DISTINCT winner_name) AS n FROM v_matches WHERE level = 'M' AND round = 'F' GROUP BY year) "
      "WHERE n = (SELECT MAX(n) FROM (SELECT COUNT(DISTINCT winner_name) AS n FROM v_matches WHERE level = 'M' AND round = 'F' GROUP BY year))")
    q("The last year Roger Federer won a title.", f"SELECT MAX(year) FROM v_matches WHERE winner_name = 'Roger Federer' AND {TITLE}")
    q("Players who beat Federer, Nadal and Djokovic (each at least once): full name.",
      "SELECT full_name FROM players WHERE player_id IN (SELECT winner_id FROM matches WHERE loser_id = 103819) "
      "AND player_id IN (SELECT winner_id FROM matches WHERE loser_id = 104745) AND player_id IN (SELECT winner_id FROM matches WHERE loser_id = 104925)")
    q("Players who beat Federer at least once but never beat Nadal: full name.",
      "SELECT full_name FROM players WHERE player_id IN (SELECT winner_id FROM matches WHERE loser_id = 103819) "
      "AND player_id NOT IN (SELECT winner_id FROM matches WHERE loser_id = 104745)")
    q("Per year: the average winner age (1 decimal) next to the all-time average winner age (1 decimal), oldest first.",
      "SELECT t.year, ROUND(AVG(m.winner_age), 1), ROUND((SELECT AVG(winner_age) FROM matches), 1) FROM matches m "
      "JOIN tournaments t USING (tourney_id) GROUP BY t.year ORDER BY t.year", True)
    q("Tournament names played in 2000 that never appear after 2010.",
      "SELECT DISTINCT name FROM tournaments WHERE year = 2000 AND name NOT IN (SELECT name FROM tournaments WHERE year > 2010)")
    q("Tournament names first played in 2020 or later (they don't appear before 2020).",
      "SELECT DISTINCT name FROM tournaments WHERE year >= 2020 AND name NOT IN (SELECT name FROM tournaments WHERE year < 2020)")
    for s in ("Wimbledon", "US Open"):
        q(f"Players who won {s} exactly once: name.",
          f"SELECT winner_name FROM v_matches WHERE tourney_name = '{s}' AND round = 'F' GROUP BY winner_name HAVING COUNT(*) = 1")

    # ───────────────────────────── Level 7 ─────────────────────────────
    level(7)
    q("How many different players played at least one match in 2024? (Combine winners and losers with UNION.)",
      "SELECT COUNT(*) FROM (SELECT m.winner_id FROM matches m JOIN tournaments t USING (tourney_id) WHERE t.year = 2024 "
      "UNION SELECT m.loser_id FROM matches m JOIN tournaments t USING (tourney_id) WHERE t.year = 2024)",
      hint="UNION removes duplicates; UNION ALL keeps them.")
    q("UNION v UNION ALL: in one row, the number of rows from (2024 finals' winner ids UNION ALL their loser ids) and from the same with UNION.",
      "SELECT (SELECT COUNT(*) FROM (SELECT m.winner_id FROM matches m JOIN tournaments t USING (tourney_id) WHERE t.year = 2024 AND m.round = 'F' "
      "UNION ALL SELECT m.loser_id FROM matches m JOIN tournaments t USING (tourney_id) WHERE t.year = 2024 AND m.round = 'F')), "
      "(SELECT COUNT(*) FROM (SELECT m.winner_id FROM matches m JOIN tournaments t USING (tourney_id) WHERE t.year = 2024 AND m.round = 'F' "
      "UNION SELECT m.loser_id FROM matches m JOIN tournaments t USING (tourney_id) WHERE t.year = 2024 AND m.round = 'F'))")
    q("Build one row per player per match with UNION ALL (winner rows + loser rows). Then: the 10 players with the most matches in 2024, name and matches, most first (ties by name).",
      f"WITH {PM} SELECT p.full_name, COUNT(*) AS n FROM pm JOIN players p USING (player_id) WHERE pm.year = 2024 "
      f"GROUP BY pm.player_id ORDER BY n DESC, p.full_name LIMIT 10", True,
      hint="SELECT winner_id AS player_id, 1 AS won ... UNION ALL SELECT loser_id, 0 ...")
    q("Career records for players with at least 300 matches: the top 20 by win % - name, wins, losses, win % (1 decimal), best first (ties by name).",
      f"WITH {PM} SELECT p.full_name, SUM(won), COUNT(*) - SUM(won), ROUND(100.0 * SUM(won) / COUNT(*), 1) AS pct "
      f"FROM pm JOIN players p USING (player_id) GROUP BY pm.player_id HAVING COUNT(*) >= 300 ORDER BY pct DESC, p.full_name LIMIT 20", True)
    q("Matches played per year by Federer, Nadal, Djokovic and Murray: name, year, matches.",
      f"WITH {PM} SELECT p.full_name, pm.year, COUNT(*) FROM pm JOIN players p USING (player_id) WHERE p.full_name IN {big4} "
      f"GROUP BY p.full_name, pm.year")
    q("Players who won both Wimbledon and Roland Garros (INTERSECT): name.",
      "SELECT winner_name FROM v_matches WHERE tourney_name = 'Wimbledon' AND round = 'F' "
      "INTERSECT SELECT winner_name FROM v_matches WHERE tourney_name = 'Roland Garros' AND round = 'F'")
    q("Wimbledon champions who never won the US Open (EXCEPT): name.",
      "SELECT winner_name FROM v_matches WHERE tourney_name = 'Wimbledon' AND round = 'F' "
      "EXCEPT SELECT winner_name FROM v_matches WHERE tourney_name = 'US Open' AND round = 'F'")
    q("Country codes that produced a Masters champion but never a Grand Slam champion.",
      "SELECT p.country_code FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id "
      "WHERE t.level = 'M' AND m.round = 'F' EXCEPT SELECT p.country_code FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN players p ON p.player_id = m.winner_id WHERE t.level = 'G' AND m.round = 'F'")
    q("With a CTE of titles per player: players with more titles than the average title winner - name and titles.",
      f"WITH t AS (SELECT winner_name, COUNT(*) AS n FROM v_matches WHERE {TITLE} GROUP BY winner_name) "
      f"SELECT winner_name, n FROM t WHERE n > (SELECT AVG(n) FROM t)")
    q("Chain two CTEs - wins per player, then a bucket per player ('1-9', '10-99', '100-499', '500+') - and count players per bucket.",
      "WITH w AS (SELECT winner_id, COUNT(*) AS n FROM matches GROUP BY winner_id), "
      "b AS (SELECT CASE WHEN n < 10 THEN '1-9' WHEN n < 100 THEN '10-99' WHEN n < 500 THEN '100-499' ELSE '500+' END AS bucket FROM w) "
      "SELECT bucket, COUNT(*) FROM b GROUP BY bucket")
    for p, pid in BIG.items():
        q(f"{p}'s season-by-season summary: year, wins, losses, titles - oldest first.",
          f"WITH {PM} SELECT year, SUM(won), COUNT(*) - SUM(won), SUM(won = 1 AND round = 'F' AND level <> 'D') FROM pm "
          f"WHERE player_id = {pid} GROUP BY year ORDER BY year", True)
    q("The 10 best seasons by win % (at least 50 matches that year): name, year, wins, matches, win % (1 decimal) - best first, ties by name then year.",
      f"WITH {PM} SELECT p.full_name, pm.year, SUM(won), COUNT(*), ROUND(100.0 * SUM(won) / COUNT(*), 1) AS pct FROM pm "
      f"JOIN players p USING (player_id) GROUP BY pm.player_id, pm.year HAVING COUNT(*) >= 50 ORDER BY pct DESC, p.full_name, pm.year LIMIT 10", True)
    q("Serving stats need the same trick: one row per player per match from match_stats (w_* for the winner, l_* for the loser). The 10 best career ace rates (aces per 100 service points, 1 decimal) among players with at least 5,000 service points - best first (ties by name).",
      f"WITH {PS} SELECT p.full_name, ROUND(100.0 * SUM(ace) / SUM(svpt), 1) AS r FROM ps JOIN players p USING (player_id) "
      f"GROUP BY ps.player_id HAVING SUM(svpt) >= 5000 ORDER BY r DESC, p.full_name LIMIT 10", True)
    q("The 10 best career first-serve-in % (1 decimal) among players with at least 10,000 service points - best first (ties by name).",
      f"WITH {PS} SELECT p.full_name, ROUND(100.0 * SUM(first_in) / SUM(svpt), 1) AS r FROM ps JOIN players p USING (player_id) "
      f"GROUP BY ps.player_id HAVING SUM(svpt) >= 10000 ORDER BY r DESC, p.full_name LIMIT 10", True)
    q("The 10 best career break-points-saved % (1 decimal) among players who faced at least 500 - best first (ties by name).",
      f"WITH {PS} SELECT p.full_name, ROUND(100.0 * SUM(bp_saved) / SUM(bp_faced), 1) AS r FROM ps JOIN players p USING (player_id) "
      f"GROUP BY ps.player_id HAVING SUM(bp_faced) >= 500 ORDER BY r DESC, p.full_name LIMIT 10", True)
    q("The 10 players with the most double faults per service game (3 decimals), at least 1,000 service games - worst first (ties by name).",
      f"WITH {PS} SELECT p.full_name, ROUND(1.0 * SUM(df) / SUM(sv_gms), 3) AS r FROM ps JOIN players p USING (player_id) "
      f"GROUP BY ps.player_id HAVING SUM(sv_gms) >= 1000 ORDER BY r DESC, p.full_name LIMIT 10", True)
    for p in ("Roger Federer", "Novak Djokovic"):
        q(f"{p}'s aces per 100 service points (1 decimal) by surface, wins and losses together.",
          f"WITH {PS} SELECT surface, ROUND(100.0 * SUM(ace) / SUM(svpt), 1) FROM ps WHERE player_id = {BIG[p]} GROUP BY surface")
    q("Grand Slam finals with both finalists' countries spelled out (a country missing from countries shows NULL): year, tournament, winner, winner's country, loser, loser's country.",
      "WITH f AS (SELECT t.year, t.name, m.winner_id, m.loser_id FROM matches m JOIN tournaments t USING (tourney_id) WHERE t.level = 'G' AND m.round = 'F') "
      "SELECT f.year, f.name, w.full_name, wc.name, l.full_name, lc.name FROM f JOIN players w ON w.player_id = f.winner_id "
      "LEFT JOIN countries wc ON wc.code = w.country_code JOIN players l ON l.player_id = f.loser_id LEFT JOIN countries lc ON lc.code = l.country_code")
    q("The 10 players who beat the most different opponents: name and number, most first (ties by name).",
      "WITH b AS (SELECT winner_id, COUNT(DISTINCT loser_id) AS n FROM matches GROUP BY winner_id) "
      "SELECT p.full_name, b.n FROM b JOIN players p ON p.player_id = b.winner_id ORDER BY b.n DESC, p.full_name LIMIT 10", True)
    q("The 10 pairs of players who met most often: both names (the smaller player_id first) and meetings, most first (ties by the first name, then the second).",
      "WITH pr AS (SELECT MIN(winner_id, loser_id) AS a, MAX(winner_id, loser_id) AS b FROM matches) "
      "SELECT pa.full_name, pb.full_name, COUNT(*) AS n FROM pr JOIN players pa ON pa.player_id = pr.a JOIN players pb ON pb.player_id = pr.b "
      "GROUP BY pr.a, pr.b ORDER BY n DESC, pa.full_name, pb.full_name LIMIT 10", True,
      hint="MIN(x, y) and MAX(x, y) with two arguments put each pair in one order.")
    q("Head-to-heads among Federer, Nadal, Djokovic and Murray: for every winner/loser pair among them, the number of wins.",
      f"SELECT w.full_name, l.full_name, COUNT(*) FROM matches m JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id "
      f"WHERE w.full_name IN {big4} AND l.full_name IN {big4} GROUP BY w.full_name, l.full_name")
    q("Federer, Nadal and Djokovic: one row per player per kind - 'Slam' titles and 'Masters' titles - stacked with UNION ALL: name, kind, number.",
      f"SELECT winner_name, 'Slam', COUNT(*) FROM v_matches WHERE level = 'G' AND round = 'F' AND winner_name IN {big3} GROUP BY winner_name "
      f"UNION ALL SELECT winner_name, 'Masters', COUNT(*) FROM v_matches WHERE level = 'M' AND round = 'F' AND winner_name IN {big3} GROUP BY winner_name")
    q("Finals repeated the next year at the same tournament (same two players, either way round): tournament, first year, both names (smaller player_id first).",
      "WITH f AS (SELECT t.name, t.year, MIN(m.winner_id, m.loser_id) AS a, MAX(m.winner_id, m.loser_id) AS b FROM matches m "
      "JOIN tournaments t USING (tourney_id) WHERE m.round = 'F' AND t.level <> 'D') "
      "SELECT DISTINCT f1.name, f1.year, pa.full_name, pb.full_name FROM f f1 JOIN f f2 ON f2.name = f1.name AND f2.year = f1.year + 1 "
      "AND f2.a = f1.a AND f2.b = f1.b JOIN players pa ON pa.player_id = f1.a JOIN players pb ON pb.player_id = f1.b")
    q("The 10 longest careers in the data: name, first and last tournament start date, and years between them ((julianday(last) - julianday(first)) / 365.25, 1 decimal) - longest first (ties by name).",
      f"WITH {PM}, s AS (SELECT player_id, MIN(start_date) AS f, MAX(start_date) AS l FROM pm GROUP BY player_id) "
      f"SELECT p.full_name, s.f, s.l, ROUND((julianday(s.l) - julianday(s.f)) / 365.25, 1) AS yrs FROM s JOIN players p USING (player_id) "
      f"ORDER BY yrs DESC, p.full_name LIMIT 10", True)
    q("Different champions per decade ('2000s', '2010s', '2020s') and level: decade, level, champions.",
      f"WITH f AS (SELECT CASE WHEN year < 2010 THEN '2000s' WHEN year < 2020 THEN '2010s' ELSE '2020s' END AS decade, level, winner_name "
      f"FROM v_matches WHERE {TITLE}) SELECT decade, level, COUNT(DISTINCT winner_name) FROM f GROUP BY decade, level")
    q("Players who beat Novak Djokovic at a Grand Slam but never won a Grand Slam: name.",
      "SELECT winner_name FROM v_matches WHERE loser_name = 'Novak Djokovic' AND level = 'G' "
      "EXCEPT SELECT winner_name FROM v_matches WHERE level = 'G' AND round = 'F'")
    q("The 10 countries with the most matches played (as winner or loser): code and matches, most first (ties by code).",
      f"WITH {PM} SELECT p.country_code, COUNT(*) AS n FROM pm JOIN players p USING (player_id) GROUP BY p.country_code "
      f"ORDER BY n DESC, p.country_code LIMIT 10", True)
    q("Countries with at least 1,000 matches played: code and win % (1 decimal), best first (ties by code).",
      f"WITH {PM} SELECT p.country_code, ROUND(100.0 * SUM(won) / COUNT(*), 1) AS pct FROM pm JOIN players p USING (player_id) "
      f"GROUP BY p.country_code HAVING COUNT(*) >= 1000 ORDER BY pct DESC, p.country_code", True)
    q("The average age of everyone who played a match (winner_age and loser_age stacked), per year, 1 decimal, oldest first.",
      "WITH a AS (SELECT t.year, m.winner_age AS age FROM matches m JOIN tournaments t USING (tourney_id) "
      "UNION ALL SELECT t.year, m.loser_age FROM matches m JOIN tournaments t USING (tourney_id)) "
      "SELECT year, ROUND(AVG(age), 1) FROM a GROUP BY year ORDER BY year", True)
    q("Players with at least 100 matches on each of hard, clay and grass: name.",
      f"WITH {PM}, c AS (SELECT player_id, surface, COUNT(*) AS n FROM pm GROUP BY player_id, surface) "
      f"SELECT p.full_name FROM c JOIN players p USING (player_id) WHERE c.surface IN ('Hard', 'Clay', 'Grass') AND c.n >= 100 "
      f"GROUP BY c.player_id HAVING COUNT(*) = 3")
    for s, lo in (("Grass", "grass"), ("Clay", "clay")):
        q(f"{s} specialists: players with at least 30 {lo} matches whose {lo} win % is at least 15 points above their overall win % - name, {lo} %, overall % (1 decimal each).",
          f"WITH {PM}, a AS (SELECT player_id, 100.0 * SUM(won) / COUNT(*) AS pct FROM pm GROUP BY player_id), "
          f"g AS (SELECT player_id, 100.0 * SUM(won) / COUNT(*) AS pct FROM pm WHERE surface = '{s}' GROUP BY player_id HAVING COUNT(*) >= 30) "
          f"SELECT p.full_name, ROUND(g.pct, 1), ROUND(a.pct, 1) FROM g JOIN a USING (player_id) JOIN players p USING (player_id) WHERE g.pct - a.pct >= 15")
    for lo, hi, nm in ((2000, 2009, "2000s"), (2010, 2019, "2010s"), (2020, 2030, "2020s")):
        q(f"The 10 players with the most wins in the {nm}: name and wins, most first (ties by name).",
          f"SELECT winner_name, COUNT(*) AS n FROM v_matches WHERE year BETWEEN {lo} AND {hi} GROUP BY winner_name ORDER BY n DESC, winner_name LIMIT 10", True)
    q("Players who beat a world No. 1 and also lost to a qualifier (INTERSECT of ids): full name.",
      "SELECT full_name FROM players WHERE player_id IN (SELECT winner_id FROM matches WHERE loser_rank = 1 "
      "INTERSECT SELECT loser_id FROM matches WHERE winner_entry = 'Q')")
    q("One list of two leaderboards: the 5 players with the most career aces labelled 'aces', and the 5 with the most career double faults labelled 'double faults' - label, name, total.",
      f"WITH {PS}, tot AS (SELECT player_id, SUM(ace) AS a, SUM(df) AS d FROM ps GROUP BY player_id) "
      f"SELECT * FROM (SELECT 'aces', p.full_name, a FROM tot JOIN players p USING (player_id) ORDER BY a DESC, p.full_name LIMIT 5) "
      f"UNION ALL SELECT * FROM (SELECT 'double faults', p.full_name, d FROM tot JOIN players p USING (player_id) ORDER BY d DESC, p.full_name LIMIT 5)",
      hint="ORDER BY / LIMIT inside a compound query need their own subquery.")
    for s, n in (("Hard", 100), ("Clay", 100), ("Grass", 100), ("Carpet", 50)):
        q(f"The 10 best career win % on {s.lower()} (at least {n} {s.lower()} matches): name and win % (1 decimal), best first (ties by name).",
          f"WITH {PM} SELECT p.full_name, ROUND(100.0 * SUM(won) / COUNT(*), 1) AS pct FROM pm JOIN players p USING (player_id) "
          f"WHERE pm.surface = '{s}' GROUP BY pm.player_id HAVING COUNT(*) >= {n} ORDER BY pct DESC, p.full_name LIMIT 10", True)
    for a, b in ((2005, 2015), (2008, 2018)):
        q(f"Players who won titles in both {a} and {b}: name.",
          f"SELECT winner_name FROM v_matches WHERE {TITLE} AND year = {a} INTERSECT SELECT winner_name FROM v_matches WHERE {TITLE} AND year = {b}")
    q("Players who won both an Olympic final (level 'O') and a Tour Finals title (level 'F'): name.",
      "SELECT winner_name FROM v_matches WHERE level = 'O' AND round = 'F' INTERSECT SELECT winner_name FROM v_matches WHERE level = 'F' AND round = 'F'")

    # ───────────────────────────── Level 8 ─────────────────────────────
    level(8)
    q("Number Roger Federer's titles in date order with ROW_NUMBER: number, year, tournament.",
      f"SELECT ROW_NUMBER() OVER (ORDER BY tourney_date, match_id), year, tourney_name FROM v_matches "
      f"WHERE winner_name = 'Roger Federer' AND {TITLE}", hint="ROW_NUMBER() OVER (ORDER BY ...) numbers the rows 1, 2, 3 ...")
    q("Rank Grand Slam champions by titles with RANK (ties share a rank, then a gap): name, titles, rank.",
      "WITH s AS (SELECT winner_name, COUNT(*) AS n FROM v_matches WHERE level = 'G' AND round = 'F' GROUP BY winner_name) "
      "SELECT winner_name, n, RANK() OVER (ORDER BY n DESC) FROM s")
    q("Rank countries by number of different title winners with DENSE_RANK (no gaps): code, winners, rank.",
      f"WITH c AS (SELECT p.country_code, COUNT(DISTINCT m.winner_id) AS n FROM {MT} JOIN players p ON p.player_id = m.winner_id "
      f"WHERE {MTITLE} GROUP BY p.country_code) SELECT country_code, n, DENSE_RANK() OVER (ORDER BY n DESC) FROM c")
    q("The top 3 players by wins each year from 2015 to 2024 (ties by name): year, name, wins, position.",
      "WITH w AS (SELECT year, winner_name, COUNT(*) AS n FROM v_matches WHERE year BETWEEN 2015 AND 2024 GROUP BY year, winner_name), "
      "r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY year ORDER BY n DESC, winner_name) AS rn FROM w) "
      "SELECT year, winner_name, n, rn FROM r WHERE rn <= 3",
      hint="PARTITION BY restarts the numbering for each year.")
    q("The player with the most wins on each surface in each decade ('2000s', '2010s', '2020s'; ties by name): surface, decade, name, wins.",
      "WITH w AS (SELECT surface, CASE WHEN year < 2010 THEN '2000s' WHEN year < 2020 THEN '2010s' ELSE '2020s' END AS decade, "
      "winner_name, COUNT(*) AS n FROM v_matches WHERE surface IS NOT NULL GROUP BY 1, 2, 3), "
      "r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY surface, decade ORDER BY n DESC, winner_name) AS rn FROM w) "
      "SELECT surface, decade, winner_name, n FROM r WHERE rn = 1")
    for p in ("Roger Federer", "Rafael Nadal", "Novak Djokovic"):
        q(f"{p}'s titles in date order with a running count: date, tournament, titles so far.",
          f"SELECT tourney_date, tourney_name, COUNT(*) OVER (ORDER BY tourney_date, match_id) FROM v_matches "
          f"WHERE winner_name = '{p}' AND {TITLE}", hint="An aggregate with OVER (ORDER BY ...) is a running total.")
    q("Andy Murray's wins per year and his running career total, oldest first.",
      "SELECT year, COUNT(*), SUM(COUNT(*)) OVER (ORDER BY year) FROM v_matches WHERE winner_name = 'Andy Murray' GROUP BY year ORDER BY year", True,
      hint="Window functions run after GROUP BY, so SUM(COUNT(*)) OVER (...) works.")
    for p in ("Novak Djokovic", "Rafael Nadal"):
        q(f"{p}'s wins per year and the change from the year before (LAG), oldest first.",
          f"SELECT year, COUNT(*), COUNT(*) - LAG(COUNT(*)) OVER (ORDER BY year) FROM v_matches WHERE winner_name = '{p}' "
          f"GROUP BY year ORDER BY year", True)
    q("For each of Roger Federer's Grand Slam titles: date, tournament, and the next title he won after it (LEAD over all his titles).",
      f"WITH t AS (SELECT tourney_date, tourney_name, level, LEAD(tourney_name) OVER (ORDER BY tourney_date, match_id) AS nxt "
      f"FROM v_matches WHERE winner_name = 'Roger Federer' AND {TITLE}) SELECT tourney_date, tourney_name, nxt FROM t WHERE level = 'G'",
      hint="Compute LEAD over all titles first, then keep the Slam rows - filtering first would change what 'next' means.")
    q("Rafael Nadal's titles with the days since his previous title (julianday difference; NULL for the first): date, tournament, days.",
      f"SELECT tourney_date, tourney_name, julianday(tourney_date) - julianday(LAG(tourney_date) OVER (ORDER BY tourney_date, match_id)) "
      f"FROM v_matches WHERE winner_name = 'Rafael Nadal' AND {TITLE}")
    q("Among players with at least 10 titles: the 10 longest waits between two titles in days - name and longest wait, longest first (ties by name).",
      f"WITH t AS (SELECT winner_name, julianday(tourney_date) - julianday(LAG(tourney_date) OVER (PARTITION BY winner_name "
      f"ORDER BY tourney_date, match_id)) AS gap FROM v_matches WHERE {TITLE}) "
      f"SELECT winner_name, MAX(gap) AS g FROM t GROUP BY winner_name HAVING COUNT(*) >= 10 ORDER BY g DESC, winner_name LIMIT 10", True)
    q("Matches per year and the 3-year moving average (this year and the two before, 1 decimal), oldest first.",
      "SELECT year, COUNT(*), ROUND(AVG(COUNT(*)) OVER (ORDER BY year ROWS BETWEEN 2 PRECEDING AND CURRENT ROW), 1) "
      "FROM v_matches GROUP BY year ORDER BY year", True)
    q("Each year's average match length next to the all-time average, using windows (no GROUP BY): year, year's average, overall average (1 decimal each), oldest first.",
      "SELECT DISTINCT year, ROUND(AVG(minutes) OVER (PARTITION BY year), 1), ROUND(AVG(minutes) OVER (), 1) FROM v_matches ORDER BY year", True,
      hint="OVER () is one window over every row.")
    q("The 10 players with the most wins, with their share of their country's wins (%, 1 decimal): name, country, wins, share - most wins first (ties by name).",
      "WITH w AS (SELECT p.full_name, p.country_code, COUNT(*) AS n FROM matches m JOIN players p ON p.player_id = m.winner_id GROUP BY p.player_id) "
      "SELECT full_name, country_code, n, ROUND(100.0 * n / SUM(n) OVER (PARTITION BY country_code), 1) FROM w ORDER BY n DESC, full_name LIMIT 10", True)
    q("Players with at least 50 matches and a known height, split into 4 height groups with NTILE(4) (ordered by height, then player_id): group, shortest, tallest, and the group's win % (1 decimal).",
      f"WITH {PM}, s AS (SELECT player_id, SUM(won) AS w, COUNT(*) AS n FROM pm GROUP BY player_id HAVING COUNT(*) >= 50), "
      f"q AS (SELECT s.*, p.height_cm, NTILE(4) OVER (ORDER BY p.height_cm, p.player_id) AS g FROM s JOIN players p USING (player_id) "
      f"WHERE p.height_cm IS NOT NULL) SELECT g, MIN(height_cm), MAX(height_cm), ROUND(100.0 * SUM(w) / SUM(n), 1) FROM q GROUP BY g")
    q("PERCENT_RANK of every match winner by career wins: the 10 players with the most wins, with wins and percent rank (3 decimals) - most first (ties by name).",
      "WITH w AS (SELECT winner_name, COUNT(*) AS n FROM v_matches GROUP BY winner_name) "
      "SELECT winner_name, n, ROUND(PERCENT_RANK() OVER (ORDER BY n), 3) AS pr FROM w ORDER BY n DESC, winner_name LIMIT 10", True)
    q("The first champion of each Grand Slam in the data (FIRST_VALUE): tournament and champion.",
      "SELECT DISTINCT tourney_name, FIRST_VALUE(winner_name) OVER (PARTITION BY tourney_name ORDER BY tourney_date) "
      "FROM v_matches WHERE level = 'G' AND round = 'F'")
    q("The latest champion of each Grand Slam (LAST_VALUE - mind the frame): tournament and champion.",
      "SELECT DISTINCT tourney_name, LAST_VALUE(winner_name) OVER (PARTITION BY tourney_name ORDER BY tourney_date "
      "ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) FROM v_matches WHERE level = 'G' AND round = 'F'",
      hint="By default the frame ends at the current row, so LAST_VALUE just returns the current row.")
    q("The median length of best-of-five matches (minutes known), computed with ROW_NUMBER and COUNT windows.",
      "WITH o AS (SELECT minutes, ROW_NUMBER() OVER (ORDER BY minutes) AS rn, COUNT(*) OVER () AS c FROM matches "
      "WHERE best_of = 5 AND minutes IS NOT NULL) SELECT AVG(minutes) FROM o WHERE rn IN ((c + 1) / 2, (c + 2) / 2)",
      hint="With c rows the middle is row (c+1)/2 - and for even c the average of rows c/2 and c/2+1.")
    q("The median player height (known heights).",
      "WITH o AS (SELECT height_cm, ROW_NUMBER() OVER (ORDER BY height_cm) AS rn, COUNT(*) OVER () AS c FROM players "
      "WHERE height_cm IS NOT NULL) SELECT AVG(height_cm) FROM o WHERE rn IN ((c + 1) / 2, (c + 2) / 2)")
    q("The longest match at each 2024 Grand Slam (ties by match_id): tournament, winner, loser, minutes.",
      "WITH r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY tourney_name ORDER BY minutes DESC, match_id) AS rn FROM v_matches "
      "WHERE level = 'G' AND year = 2024 AND minutes IS NOT NULL) SELECT tourney_name, winner_name, loser_name, minutes FROM r WHERE rn = 1")
    q("Each year's wins leader (ties by name) and their margin over the runner-up: year, name, wins, margin - oldest first.",
      "WITH w AS (SELECT year, winner_name, COUNT(*) AS n FROM v_matches GROUP BY year, winner_name), "
      "r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY year ORDER BY n DESC, winner_name) AS rn, "
      "LEAD(n) OVER (PARTITION BY year ORDER BY n DESC, winner_name) AS nxt FROM w) "
      "SELECT year, winner_name, n, n - nxt FROM r WHERE rn = 1 ORDER BY year", True)
    q("Carlos Alcaraz's 100th career win: which match number of his career (counting all his matches in order) was it, and its date.",
      f"WITH {PM}, a AS (SELECT start_date, won, ROW_NUMBER() OVER (ORDER BY start_date, match_id) AS k, "
      f"SUM(won) OVER (ORDER BY start_date, match_id) AS wins FROM pm WHERE player_id = 207989) "
      f"SELECT k, start_date FROM a WHERE wins = 100 AND won = 1")
    q("Grand Slam titles defended the next year (the champion of the previous edition of the same Slam won again): name and how many times.",
      "WITH f AS (SELECT tourney_name, year, winner_name, LAG(winner_name) OVER (PARTITION BY tourney_name ORDER BY year) AS prev "
      "FROM v_matches WHERE level = 'G' AND round = 'F') SELECT winner_name, COUNT(*) FROM f WHERE winner_name = prev GROUP BY winner_name")
    q("For each Masters event: how many times its champion was the previous edition's champion too.",
      "WITH f AS (SELECT tourney_name, winner_name, LAG(winner_name) OVER (PARTITION BY tourney_name ORDER BY tourney_date) AS prev "
      "FROM v_matches WHERE level = 'M' AND round = 'F') SELECT tourney_name, SUM(winner_name = prev) FROM f GROUP BY tourney_name")
    q("Federer, Nadal, Djokovic and Murray: their best ranking in the data and the first date it shows (rank taken from winner_rank / loser_rank): name, best rank, date.",
      "WITH r AS (SELECT m.winner_id AS player_id, m.winner_rank AS rk, t.start_date, m.match_id FROM matches m JOIN tournaments t USING (tourney_id) "
      "UNION ALL SELECT m.loser_id, m.loser_rank, t.start_date, m.match_id FROM matches m JOIN tournaments t USING (tourney_id)), "
      "o AS (SELECT player_id, rk, start_date, ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY rk, start_date, match_id) AS rn FROM r WHERE rk IS NOT NULL) "
      f"SELECT p.full_name, o.rk, o.start_date FROM o JOIN players p USING (player_id) WHERE o.rn = 1 AND p.full_name IN {big4}")
    q("2015-2019: each year's top ace hitter (ties by name) and their share of that year's aces (%, 1 decimal): year, name, aces, share.",
      f"WITH {PS}, a AS (SELECT year, player_id, SUM(ace) AS n FROM ps WHERE year BETWEEN 2015 AND 2019 GROUP BY year, player_id), "
      f"r AS (SELECT a.*, p.full_name, ROW_NUMBER() OVER (PARTITION BY year ORDER BY n DESC, p.full_name) AS rn, "
      f"SUM(n) OVER (PARTITION BY year) AS tot FROM a JOIN players p USING (player_id)) "
      f"SELECT year, full_name, n, ROUND(100.0 * n / tot, 1) FROM r WHERE rn = 1")
    q("Jannik Sinner's best run of form: the most wins he had in any 10 consecutive matches (a rolling window frame). One number.",
      f"WITH {PM}, r AS (SELECT SUM(won) OVER (ORDER BY start_date, match_id ROWS BETWEEN 9 PRECEDING AND CURRENT ROW) AS w10 "
      f"FROM pm WHERE player_id = 206173) SELECT MAX(w10) FROM r")
    q("Each year's title leader(s) - all of them if tied (DENSE_RANK): year, name, titles - by year then name.",
      f"WITH t AS (SELECT year, winner_name, COUNT(*) AS n FROM v_matches WHERE {TITLE} GROUP BY year, winner_name), "
      f"r AS (SELECT *, DENSE_RANK() OVER (PARTITION BY year ORDER BY n DESC) AS dr FROM t) SELECT year, winner_name, n FROM r WHERE dr = 1 "
      f"ORDER BY year, winner_name", True)
    q("Every final Rafael Nadal played, in order: date, tournament, his ranking that day, and his ranking at his previous final (LAG).",
      "WITH f AS (SELECT t.start_date, t.name, m.match_id, CASE WHEN m.winner_id = 104745 THEN m.winner_rank ELSE m.loser_rank END AS rk "
      "FROM matches m JOIN tournaments t USING (tourney_id) WHERE m.round = 'F' AND t.level <> 'D' AND 104745 IN (m.winner_id, m.loser_id)) "
      "SELECT start_date, name, rk, LAG(rk) OVER (ORDER BY start_date, match_id) FROM f")
    q("Grand Slam matches with a known length split into 10 equal groups by length (NTILE(10)): group and its average minutes (1 decimal), shortest group first.",
      "WITH d AS (SELECT minutes, NTILE(10) OVER (ORDER BY minutes, match_id) AS g FROM v_matches WHERE level = 'G' AND minutes IS NOT NULL) "
      "SELECT g, ROUND(AVG(minutes), 1) FROM d GROUP BY g ORDER BY g", True)
    q("CUME_DIST of Grand Slam champions by number of Slam titles: name, titles, cume_dist (2 decimals).",
      "WITH s AS (SELECT winner_name, COUNT(*) AS n FROM v_matches WHERE level = 'G' AND round = 'F' GROUP BY winner_name) "
      "SELECT winner_name, n, ROUND(CUME_DIST() OVER (ORDER BY n), 2) FROM s")
    q("The 2 longest matches on each surface (ties by match_id): surface, winner, loser, minutes.",
      "WITH r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY surface ORDER BY minutes DESC, match_id) AS rn FROM v_matches "
      "WHERE minutes IS NOT NULL AND surface IS NOT NULL) SELECT surface, winner_name, loser_name, minutes FROM r WHERE rn <= 2")
    q("The 3 youngest title winners at each level (by winner_age; ties by match_id): level, name, age.",
      "WITH r AS (SELECT t.level, p.full_name, m.winner_age, ROW_NUMBER() OVER (PARTITION BY t.level ORDER BY m.winner_age, m.match_id) AS rn "
      "FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id "
      "WHERE m.round = 'F' AND t.level <> 'D' AND m.winner_age IS NOT NULL) SELECT level, full_name, winner_age FROM r WHERE rn <= 3")
    q("For the 15 countries with the most match wins: country, its total wins, and its player with the most wins (ties by name) - by country wins, most first.",
      "WITH w AS (SELECT p.country_code, p.full_name, COUNT(*) AS n FROM matches m JOIN players p ON p.player_id = m.winner_id GROUP BY p.player_id), "
      "r AS (SELECT *, SUM(n) OVER (PARTITION BY country_code) AS tot, ROW_NUMBER() OVER (PARTITION BY country_code ORDER BY n DESC, full_name) AS rn FROM w) "
      "SELECT country_code, tot, full_name FROM r WHERE rn = 1 ORDER BY tot DESC LIMIT 15", True)
    q("For each year in which someone won their first Grand Slam: year, new champions that year, and the running total of different Slam champions.",
      "WITH f AS (SELECT winner_name, MIN(year) AS y FROM v_matches WHERE level = 'G' AND round = 'F' GROUP BY winner_name) "
      "SELECT y, COUNT(*), SUM(COUNT(*)) OVER (ORDER BY y) FROM f GROUP BY y ORDER BY y", True)
    q("Number each Grand Slam champion by when they first won one (1 = earliest): number, name, date and tournament of the first Slam title.",
      "WITH f AS (SELECT winner_name, tourney_date, tourney_name, ROW_NUMBER() OVER (PARTITION BY winner_name ORDER BY tourney_date) AS k "
      "FROM v_matches WHERE level = 'G' AND round = 'F') "
      "SELECT ROW_NUMBER() OVER (ORDER BY tourney_date, winner_name), winner_name, tourney_date, tourney_name FROM f WHERE k = 1")
    for y in (2006, 2013, 2024):
        q(f"The {y} wins table: the top 10 by wins with RANK and the gap to the leader - name, wins, rank, gap. By rank then name.",
          f"WITH w AS (SELECT winner_name, COUNT(*) AS n FROM v_matches WHERE year = {y} GROUP BY winner_name), "
          f"r AS (SELECT winner_name, n, RANK() OVER (ORDER BY n DESC) AS rk, MAX(n) OVER () - n AS gap FROM w) "
          f"SELECT * FROM r ORDER BY rk, winner_name LIMIT 10", True)
    for s in SLAMS:
        q(f"{s} champions by year, with which {s} title it was for them (1st, 2nd ...): year, champion, title number - oldest first.",
          f"SELECT year, winner_name, COUNT(*) OVER (PARTITION BY winner_name ORDER BY tourney_date) FROM v_matches "
          f"WHERE tourney_name = '{s}' AND round = 'F' ORDER BY year", True)
    q("The 2019 Masters events ranked by average match length (RANK, longest first): tournament, average minutes (1 decimal), rank.",
      "WITH a AS (SELECT tourney_name, AVG(minutes) AS am FROM v_matches WHERE level = 'M' AND year = 2019 GROUP BY tourney_name) "
      "SELECT tourney_name, ROUND(am, 1), RANK() OVER (ORDER BY am DESC) FROM a")
    q("Every Grand Slam final: tournament, year, champion's age (winner_age) and the average champion age at that Slam (window AVG, 1 decimal).",
      "SELECT t.name, t.year, m.winner_age, ROUND(AVG(m.winner_age) OVER (PARTITION BY t.name), 1) FROM matches m "
      "JOIN tournaments t USING (tourney_id) WHERE t.level = 'G' AND m.round = 'F'")
    q("Rafael Nadal's wins per year with each year's rank among his seasons (RANK, most wins = 1): year, wins, rank.",
      "SELECT year, COUNT(*), RANK() OVER (ORDER BY COUNT(*) DESC) FROM v_matches WHERE winner_name = 'Rafael Nadal' GROUP BY year")

    # ───────────────────────────── Level 9 ─────────────────────────────
    level(9)
    q("Tournaments per start month ('01' to '12' with strftime), in month order.",
      "SELECT strftime('%m', start_date) AS mo, COUNT(*) FROM tournaments GROUP BY mo ORDER BY mo", True,
      hint="strftime('%m', date) gives the month as two characters.")
    q("Tournaments per weekday they start on (strftime('%w'), 0 = Sunday).",
      "SELECT strftime('%w', start_date), COUNT(*) FROM tournaments GROUP BY 1")
    q(f"Age on 2026-12-31 of Federer, Nadal, Djokovic, Murray, Alcaraz and Sinner, in years to 1 decimal: name and age.",
      "SELECT full_name, ROUND((julianday('2026-12-31') - julianday(birth_date)) / 365.25, 1) FROM players WHERE player_id IN "
      f"({', '.join(str(v) for v in BIG.values())})", hint="julianday turns a date into a day number; subtract and divide by 365.25.")
    q("Roger Federer's Grand Slam titles: year, tournament, his age at the tournament's start computed from his birth date (1 decimal), and the winner_age column.",
      "SELECT t.year, t.name, ROUND((julianday(t.start_date) - julianday(p.birth_date)) / 365.25, 1), m.winner_age FROM matches m "
      "JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id "
      "WHERE m.winner_id = 103819 AND t.level = 'G' AND m.round = 'F'")
    q("How many players were born in July?", "SELECT COUNT(*) FROM players WHERE strftime('%m', birth_date) = '07'")
    q("The most common birth month (ties: earliest month): month and number of players.",
      "SELECT strftime('%m', birth_date) AS mo, COUNT(*) AS n FROM players WHERE birth_date IS NOT NULL GROUP BY mo ORDER BY n DESC, mo LIMIT 1")
    q("Players born on 29 February: full name and birth date.", "SELECT full_name, birth_date FROM players WHERE birth_date LIKE '%-02-29'")
    q("The 10 players with the most days between their first and last tournament: name and days, most first (ties by name).",
      f"WITH {PM} SELECT p.full_name, julianday(MAX(start_date)) - julianday(MIN(start_date)) AS d FROM pm JOIN players p USING (player_id) "
      f"GROUP BY pm.player_id ORDER BY d DESC, p.full_name LIMIT 10", True)
    q("Players per first letter of their last name (substr), most first (ties by letter).",
      "SELECT substr(last_name, 1, 1) AS l, COUNT(*) AS n FROM players WHERE last_name IS NOT NULL GROUP BY l ORDER BY n DESC, l", True)
    q("The 5 longest full names: name and length, longest first (ties by name).",
      "SELECT full_name, LENGTH(full_name) AS n FROM players ORDER BY n DESC, full_name LIMIT 5", True)
    q("Players with a hyphen in their full name (use instr): full name.", "SELECT full_name FROM players WHERE instr(full_name, '-') > 0")
    q("Swiss players' initials (first letter of first name + first letter of last name): full name and initials.",
      "SELECT full_name, substr(first_name, 1, 1) || substr(last_name, 1, 1) FROM players WHERE country_code = 'SUI'",
      hint="|| joins text.")
    q("Completed best-of-five Grand Slam matches (no RET, W/O or DEF in the score) by number of sets played: sets and matches. A score's sets = number of spaces + 1.",
      f"SELECT {SETS} AS sets, COUNT(*) FROM v_matches WHERE level = 'G' AND best_of = 5 AND {DONE} GROUP BY sets",
      hint="LENGTH(score) - LENGTH(REPLACE(score, ' ', '')) counts the spaces.")
    q("Five-set matches (completed) at each Grand Slam each year: year, tournament, five-setters - by year then tournament.",
      f"SELECT year, tourney_name, COUNT(*) FROM v_matches WHERE level = 'G' AND best_of = 5 AND {DONE} AND {SETS} = 5 "
      f"GROUP BY year, tourney_name ORDER BY year, tourney_name", True)
    q("Per surface: % of completed best-of-five matches that went to five sets (1 decimal).",
      f"SELECT surface, ROUND(100.0 * SUM({SETS} = 5) / COUNT(*), 1) FROM v_matches WHERE best_of = 5 AND {DONE} GROUP BY surface")
    for p in ("Roger Federer", "Rafael Nadal", "Novak Djokovic"):
        q(f"{p}'s completed Grand Slam wins: how many, and % won in straight sets (3 sets, 1 decimal).",
          f"SELECT COUNT(*), ROUND(100.0 * SUM({SETS} = 3) / COUNT(*), 1) FROM v_matches WHERE winner_name = '{p}' "
          f"AND level = 'G' AND best_of = 5 AND {DONE}")
    q("Tie-breaks played at Wimbledon each year (count the '7-6' and '6-7' sets in the scores), oldest first.",
      "SELECT year, SUM((LENGTH(score) - LENGTH(REPLACE(score, '7-6', ''))) / 3 + (LENGTH(score) - LENGTH(REPLACE(score, '6-7', ''))) / 3) "
      "FROM v_matches WHERE tourney_name = 'Wimbledon' GROUP BY year ORDER BY year", True,
      hint="Removing every '7-6' shortens the text by 3 per tie-break.")
    q("The 10 players with the most wins that include a 6-0 set won by them (the score is written from the winner's side): name and matches, most first (ties by name).",
      "SELECT winner_name, COUNT(*) AS n FROM v_matches WHERE score LIKE '6-0%' OR score LIKE '% 6-0%' GROUP BY winner_name "
      "ORDER BY n DESC, winner_name LIMIT 10", True)
    q("Per surface: matches in which the winner won a set 6-1.",
      "SELECT surface, COUNT(*) FROM v_matches WHERE score LIKE '6-1%' OR score LIKE '% 6-1%' GROUP BY surface")
    q("Retirements (score contains 'RET') per year, oldest first.",
      "SELECT year, COUNT(*) FROM v_matches WHERE score LIKE '%RET%' GROUP BY year ORDER BY year", True)
    q("Walkovers (score 'W/O') per year, oldest first.", "SELECT year, COUNT(*) FROM v_matches WHERE score = 'W/O' GROUP BY year ORDER BY year", True)
    q("The 10 most common first-set scores (the text before the first space): set score and matches, most first (ties by score). Leave out walkovers.",
      "SELECT substr(score, 1, instr(score || ' ', ' ') - 1) AS s1, COUNT(*) AS n FROM v_matches WHERE score <> 'W/O' GROUP BY s1 "
      "ORDER BY n DESC, s1 LIMIT 10", True, hint="Adding ' ' to the score makes instr work when there is only one set.")
    q("Per level: % of completed matches won by the player who lost the first set (1 decimal). The first set 'a-b' is from the winner's side, so they lost it when a < b.",
      f"WITH s AS (SELECT level, substr(score, 1, instr(score || ' ', ' ') - 1) AS s1 FROM v_matches WHERE {DONE}) "
      f"SELECT level, ROUND(100.0 * SUM(CAST(substr(s1, 1, instr(s1, '-') - 1) AS INTEGER) < CAST(substr(s1, instr(s1, '-') + 1) AS INTEGER)) / COUNT(*), 1) "
      f"FROM s GROUP BY level", hint="CAST('7(5)' AS INTEGER) is 7 - SQLite reads the leading number.")
    q("Per surface: % of completed matches won by the player who won the first set (1 decimal).",
      f"WITH s AS (SELECT surface, substr(score, 1, instr(score || ' ', ' ') - 1) AS s1 FROM v_matches WHERE {DONE}) "
      f"SELECT surface, ROUND(100.0 * SUM(CAST(substr(s1, 1, instr(s1, '-') - 1) AS INTEGER) > CAST(substr(s1, instr(s1, '-') + 1) AS INTEGER)) / COUNT(*), 1) "
      f"FROM s GROUP BY surface")
    q("Wimbledon from 2019 on: completed five-set matches whose last set was a tie-break (the score ends with ')'), per year.",
      f"SELECT year, COUNT(*) FROM v_matches WHERE tourney_name = 'Wimbledon' AND year >= 2019 AND {DONE} AND {SETS} = 5 AND score LIKE '%)' GROUP BY year")
    q("Matches with a set where both players reached double figures (like '14-12' or '70-68'), using GLOB '*[0-9][0-9]-[0-9][0-9]*': year, tournament, winner, loser, score.",
      "SELECT year, tourney_name, winner_name, loser_name, score FROM v_matches WHERE score GLOB '*[0-9][0-9]-[0-9][0-9]*'",
      hint="GLOB is case-sensitive and uses * and ? and [0-9].")
    q("Novak Djokovic's titles per quarter of the year (Q1 = Jan-Mar ...): quarter number and titles.",
      f"SELECT (CAST(strftime('%m', tourney_date) AS INTEGER) + 2) / 3 AS qtr, COUNT(*) FROM v_matches "
      f"WHERE winner_name = 'Novak Djokovic' AND {TITLE} GROUP BY qtr")
    q("Rafael Nadal's win % by the month the tournament started (1 decimal), in month order.",
      "SELECT strftime('%m', tourney_date) AS mo, ROUND(100.0 * SUM(winner_name = 'Rafael Nadal') / COUNT(*), 1) FROM v_matches "
      "WHERE 'Rafael Nadal' IN (winner_name, loser_name) GROUP BY mo ORDER BY mo", True)
    q("Tournaments that started in December: name and start date.",
      "SELECT name, start_date FROM tournaments WHERE strftime('%m', start_date) = '12'")
    q("For each year: the age (from birth dates, 1 decimal) of the youngest player to win a Grand Slam match, oldest year first.",
      "SELECT t.year, ROUND(MIN((julianday(t.start_date) - julianday(p.birth_date)) / 365.25), 1) FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN players p ON p.player_id = m.winner_id WHERE t.level = 'G' AND p.birth_date IS NOT NULL GROUP BY t.year ORDER BY t.year", True)
    q("Players by age at their first tournament in the data: 'under 18', '18-19', '20-21', '22+' (birth date known) - band and players.",
      f"WITH {PM}, f AS (SELECT player_id, MIN(start_date) AS d FROM pm GROUP BY player_id), "
      f"a AS (SELECT (julianday(f.d) - julianday(p.birth_date)) / 365.25 AS age FROM f JOIN players p USING (player_id) WHERE p.birth_date IS NOT NULL) "
      f"SELECT CASE WHEN age < 18 THEN 'under 18' WHEN age < 20 THEN '18-19' WHEN age < 22 THEN '20-21' ELSE '22+' END AS band, COUNT(*) FROM a GROUP BY band")
    q("Tournaments that started in the week after Wimbledon ended - 14 to 20 days after Wimbledon's start, the same year: year, tournament, days after.",
      "SELECT t.year, t.name, julianday(t.start_date) - julianday(w.start_date) FROM tournaments t JOIN tournaments w ON w.year = t.year "
      "AND w.name = 'Wimbledon' WHERE julianday(t.start_date) - julianday(w.start_date) BETWEEN 14 AND 20")
    q("The 2019 Grand Slam finals as one line of text each: '<winner> d. <loser> <score>' (e.g. 'A d. B 6-4 6-4').",
      "SELECT winner_name || ' d. ' || loser_name || ' ' || score FROM v_matches WHERE level = 'G' AND round = 'F' AND year = 2019")
    q("Each year's Grand Slam champions as one comma-separated text in Slam order (GROUP_CONCAT(x, ', ') over a sorted subquery): year and list, oldest first.",
      "SELECT year, GROUP_CONCAT(winner_name, ', ') FROM (SELECT year, winner_name FROM v_matches WHERE level = 'G' AND round = 'F' "
      "ORDER BY tourney_date) GROUP BY year ORDER BY year", True)
    q("Each continent's country codes as one text, A-Z and comma-separated without spaces: continent and list.",
      "SELECT continent, GROUP_CONCAT(code, ',') FROM (SELECT continent, code FROM countries ORDER BY code) GROUP BY continent")
    q("Jannik Sinner's 2024 titles as one text in date order, separated by ' / '.",
      f"SELECT GROUP_CONCAT(tourney_name, ' / ') FROM (SELECT tourney_name FROM v_matches WHERE winner_name = 'Jannik Sinner' "
      f"AND year = 2024 AND {TITLE} ORDER BY tourney_date)")
    q("Federer, Nadal, Djokovic and Murray with their career win % formatted as text like '82.1%' (printf): name and text.",
      f"SELECT p, printf('%.1f%%', 100.0 * SUM(winner_name = p) / COUNT(*)) FROM (SELECT winner_name, loser_name, winner_name AS p "
      f"FROM v_matches UNION ALL SELECT winner_name, loser_name, loser_name FROM v_matches) WHERE p IN {big4} GROUP BY p",
      hint="printf('%.1f%%', x) - %% prints a percent sign.")
    q("Countries with players whose last name ends in 'ic': the 5 with the most such players - code and count, most first (ties by code).",
      "SELECT country_code, COUNT(*) AS n FROM players WHERE last_name LIKE '%ic' GROUP BY country_code ORDER BY n DESC, country_code LIMIT 5", True)
    q("Data cleaning: each raw winner_entry value whose cleaned form UPPER(TRIM(x)) is different, with the cleaned value.",
      "SELECT DISTINCT winner_entry, UPPER(TRIM(winner_entry)) FROM matches WHERE winner_entry <> UPPER(TRIM(winner_entry))")
    q("How many tournaments have a tourney_id whose first 4 characters (as a number) differ from their year?",
      "SELECT COUNT(*) FROM tournaments WHERE CAST(substr(tourney_id, 1, 4) AS INTEGER) <> year")
    q("Players who won a match before their 18th birthday (tournament start < birth date + 18 years): full name.",
      "SELECT DISTINCT p.full_name FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id "
      "WHERE t.start_date < date(p.birth_date, '+18 years')", hint="date(d, '+18 years') adds 18 years to a date.")
    q("The 5 oldest match winners by age at the tournament start (from birth date, 2 decimals): name, tournament, year, age - oldest first (ties by match_id).",
      "SELECT p.full_name, t.name, t.year, ROUND((julianday(t.start_date) - julianday(p.birth_date)) / 365.25, 2) AS age FROM matches m "
      "JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id WHERE p.birth_date IS NOT NULL "
      "ORDER BY age DESC, m.match_id LIMIT 5", True)
    q("Players with at least 10 titles: days from their first tournament in the data to their first title - name and days, fewest first (ties by name).",
      f"WITH {PM}, f AS (SELECT player_id, MIN(start_date) AS d FROM pm GROUP BY player_id), "
      f"t AS (SELECT player_id, MIN(start_date) AS d, SUM(won) AS n FROM pm WHERE won = 1 AND round = 'F' AND level <> 'D' GROUP BY player_id HAVING COUNT(*) >= 10) "
      f"SELECT p.full_name, julianday(t.d) - julianday(f.d) AS days FROM t JOIN f USING (player_id) JOIN players p USING (player_id) ORDER BY days, p.full_name", True)
    q("First names that are also some player's last name: the distinct first names, A-Z.",
      "SELECT DISTINCT first_name FROM players WHERE first_name IN (SELECT last_name FROM players) ORDER BY first_name", True)
    for s in SLAMS:
        q(f"{s} finals since 2010: year, score and number of sets played - oldest first.",
          f"SELECT year, score, {SETS} FROM v_matches WHERE tourney_name = '{s}' AND round = 'F' AND year >= 2010 ORDER BY year", True)

    # ───────────────────────────── Level 10 ─────────────────────────────
    level(10)
    STREAK = (f"WITH {PM}, o AS (SELECT player_id, won, start_date, "
              f"ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY start_date, match_id) - "
              f"ROW_NUMBER() OVER (PARTITION BY player_id, won ORDER BY start_date, match_id) AS grp FROM pm{{where}}), "
              f"s AS (SELECT player_id, won, COUNT(*) AS len, MIN(start_date) AS f, MAX(start_date) AS l FROM o GROUP BY player_id, won, grp) ")
    q("Gaps and islands: the 10 longest winning streaks (consecutive wins in a player's match order) - name and length, longest first (ties by name; each player once, with their best streak).",
      STREAK.format(where="") + "SELECT p.full_name, MAX(len) AS best FROM s JOIN players p USING (player_id) WHERE won = 1 "
      "GROUP BY s.player_id ORDER BY best DESC, p.full_name LIMIT 10", True,
      hint="Row number over all matches minus row number over just the wins is constant along a streak - group by it.")
    for p in ("Roger Federer", "Rafael Nadal", "Novak Djokovic", "Carlos Alcaraz", "Jannik Sinner"):
        q(f"{p}'s longest winning streak: length, and the start dates of the first and last tournaments in it (the earliest streak if tied).",
          STREAK.format(where=f" WHERE player_id = {BIG[p]}") + "SELECT len, f, l FROM s WHERE won = 1 ORDER BY len DESC, f LIMIT 1")
    q("Rafael Nadal's longest winning streak on clay (counting only his clay matches): length and first / last tournament dates.",
      STREAK.format(where=" WHERE player_id = 104745 AND surface = 'Clay'") + "SELECT len, f, l FROM s WHERE won = 1 ORDER BY len DESC, f LIMIT 1")
    q("Players with at least 200 matches: the 10 longest losing streaks - name and length, longest first (ties by name).",
      STREAK.format(where="") + ", n AS (SELECT player_id FROM pm GROUP BY player_id HAVING COUNT(*) >= 200) "
      "SELECT p.full_name, MAX(len) AS worst FROM s JOIN n USING (player_id) JOIN players p USING (player_id) WHERE won = 0 "
      "GROUP BY s.player_id ORDER BY worst DESC, p.full_name LIMIT 10", True)
    q("The 10 longest runs of consecutive years with at least one title: name, years in a row, first year - longest first (ties by name).",
      f"WITH y AS (SELECT DISTINCT winner_name, year FROM v_matches WHERE {TITLE}), "
      f"g AS (SELECT winner_name, year, year - ROW_NUMBER() OVER (PARTITION BY winner_name ORDER BY year) AS grp FROM y), "
      f"r AS (SELECT winner_name, COUNT(*) AS n, MIN(year) AS y0 FROM g GROUP BY winner_name, grp), "
      f"b AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY winner_name ORDER BY n DESC, y0) AS rn FROM r) "
      f"SELECT winner_name, n, y0 FROM b WHERE rn = 1 ORDER BY n DESC, winner_name LIMIT 10", True,
      hint="year minus its row number stays the same along consecutive years.")
    q("The longest runs of consecutive years with at least one Grand Slam title (runs of 3+): name, years, first year - longest first (ties by name).",
      "WITH y AS (SELECT DISTINCT winner_name, year FROM v_matches WHERE level = 'G' AND round = 'F'), "
      "g AS (SELECT winner_name, year, year - ROW_NUMBER() OVER (PARTITION BY winner_name ORDER BY year) AS grp FROM y), "
      "r AS (SELECT winner_name, COUNT(*) AS n, MIN(year) AS y0 FROM g GROUP BY winner_name, grp) "
      "SELECT winner_name, n, y0 FROM r WHERE n >= 3 ORDER BY n DESC, winner_name", True)
    q("A recursive CTE that lists every year from 2000 to 2026, with each year's matches (0 if none), oldest first.",
      "WITH RECURSIVE y(yr) AS (SELECT 2000 UNION ALL SELECT yr + 1 FROM y WHERE yr < 2026) "
      "SELECT y.yr, COALESCE(c.n, 0) FROM y LEFT JOIN (SELECT year, COUNT(*) AS n FROM v_matches GROUP BY year) c ON c.year = y.yr ORDER BY y.yr", True,
      hint="WITH RECURSIVE: a starting row, UNION ALL, and a step that refers to the CTE itself, with a stop condition.")
    q("Years between Roger Federer's first and last title year in which he won no title (generate the years recursively).",
      f"WITH RECURSIVE b AS (SELECT MIN(year) AS a, MAX(year) AS z FROM v_matches WHERE winner_name = 'Roger Federer' AND {TITLE}), "
      f"y(yr) AS (SELECT a FROM b UNION ALL SELECT yr + 1 FROM y, b WHERE yr < b.z) "
      f"SELECT yr FROM y WHERE yr NOT IN (SELECT year FROM v_matches WHERE winner_name = 'Roger Federer' AND {TITLE})")
    q("Every month of 2024 ('2024-01' ... '2024-12') with the number of tournaments that started in it, including 0s, in order.",
      "WITH RECURSIVE mo(m) AS (SELECT 1 UNION ALL SELECT m + 1 FROM mo WHERE m < 12) "
      "SELECT printf('2024-%02d', m), (SELECT COUNT(*) FROM tournaments WHERE strftime('%Y-%m', start_date) = printf('2024-%02d', m)) "
      "FROM mo ORDER BY m", True)
    q("Split scores into sets with a recursive CTE: across all Grand Slam finals, how many sets ended 7-5 or 5-7?",
      "WITH RECURSIVE sp(match_id, rest, s) AS (SELECT match_id, score || ' ', NULL FROM v_matches WHERE level = 'G' AND round = 'F' "
      "UNION ALL SELECT match_id, substr(rest, instr(rest, ' ') + 1), substr(rest, 1, instr(rest, ' ') - 1) FROM sp WHERE rest <> '') "
      "SELECT COUNT(*) FROM sp WHERE s IN ('7-5', '5-7')",
      hint="Each step cuts the text up to the next space off the front of `rest`.")
    q("Total games played in each Wimbledon final (sum of both numbers in every set, tie-break points not counted): year and games, oldest first.",
      "WITH RECURSIVE sp(year, rest, s) AS (SELECT year, score || ' ', NULL FROM v_matches WHERE tourney_name = 'Wimbledon' AND round = 'F' "
      "UNION ALL SELECT year, substr(rest, instr(rest, ' ') + 1), substr(rest, 1, instr(rest, ' ') - 1) FROM sp WHERE rest <> '') "
      "SELECT year, SUM(CAST(substr(s, 1, instr(s, '-') - 1) AS INTEGER) + CAST(substr(s, instr(s, '-') + 1) AS INTEGER)) FROM sp "
      "WHERE s IS NOT NULL GROUP BY year ORDER BY year", True)
    q("Head-to-head matrix of Federer, Nadal, Djokovic and Murray: one row per player, with his wins against Federer, Nadal, Djokovic and Murray as four columns (in that order).",
      f"SELECT w.full_name, SUM(l.full_name = 'Roger Federer'), SUM(l.full_name = 'Rafael Nadal'), SUM(l.full_name = 'Novak Djokovic'), "
      f"SUM(l.full_name = 'Andy Murray') FROM matches m JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id "
      f"WHERE w.full_name IN {big4} AND l.full_name IN {big4} GROUP BY w.full_name")
    q("The 90th percentile match length per level: the value at position ceil(0.9 * n) when that level's timed matches are sorted shortest first.",
      "WITH o AS (SELECT level, minutes, ROW_NUMBER() OVER (PARTITION BY level ORDER BY minutes) AS rn, COUNT(*) OVER (PARTITION BY level) AS c "
      "FROM v_matches WHERE minutes IS NOT NULL) SELECT level, minutes FROM o WHERE rn = (9 * c + 9) / 10")
    q("Cohorts by debut year (the year of a player's first match): debut year, players, and how many of them ever won a title - oldest first.",
      f"WITH {PM}, d AS (SELECT player_id, MIN(year) AS y FROM pm GROUP BY player_id), "
      f"t AS (SELECT DISTINCT player_id FROM pm WHERE won = 1 AND round = 'F' AND level <> 'D') "
      f"SELECT d.y, COUNT(*), COUNT(t.player_id) FROM d LEFT JOIN t USING (player_id) GROUP BY d.y ORDER BY d.y", True)
    q("Retention: of the players who played a match in 2015, how many also played in each of 2016 to 2020? Year and players, in order.",
      f"WITH {PM}, c AS (SELECT DISTINCT player_id FROM pm WHERE year = 2015) "
      f"SELECT pm.year, COUNT(DISTINCT pm.player_id) FROM pm JOIN c USING (player_id) WHERE pm.year BETWEEN 2016 AND 2020 GROUP BY pm.year ORDER BY pm.year", True)
    q("Each year's top 3 by wins using DENSE_RANK, so ties all show: year, rank, name, wins - by year, rank, name.",
      "WITH w AS (SELECT year, winner_name, COUNT(*) AS n FROM v_matches GROUP BY year, winner_name), "
      "r AS (SELECT *, DENSE_RANK() OVER (PARTITION BY year ORDER BY n DESC) AS dr FROM w) "
      "SELECT year, dr, winner_name, n FROM r WHERE dr <= 3 ORDER BY year, dr, winner_name", True)
    q("Djokovic v Nadal, match by match: date, winner, and Djokovic's lead in the head-to-head after that match (his wins minus Nadal's).",
      "SELECT t.start_date, w.full_name, SUM(CASE WHEN m.winner_id = 104925 THEN 1 ELSE -1 END) OVER (ORDER BY t.start_date, m.match_id) "
      "FROM matches m JOIN tournaments t USING (tourney_id) JOIN players w ON w.player_id = m.winner_id "
      "WHERE (m.winner_id = 104925 AND m.loser_id = 104745) OR (m.winner_id = 104745 AND m.loser_id = 104925)")
    q("After how many of their matches was the Djokovic v Nadal head-to-head level (lead = 0)? One number.",
      "WITH r AS (SELECT SUM(CASE WHEN m.winner_id = 104925 THEN 1 ELSE -1 END) OVER (ORDER BY t.start_date, m.match_id) AS lead "
      "FROM matches m JOIN tournaments t USING (tourney_id) WHERE (m.winner_id = 104925 AND m.loser_id = 104745) "
      "OR (m.winner_id = 104745 AND m.loser_id = 104925)) SELECT COUNT(*) FROM r WHERE lead = 0")
    q("The biggest upset (winner rank minus loser rank, ties by match_id) at every Grand Slam from 2015 to 2024: year, tournament, winner, loser, gap - by year then tournament.",
      "WITH r AS (SELECT year, tourney_name, winner_name, loser_name, winner_rank - loser_rank AS gap, "
      "ROW_NUMBER() OVER (PARTITION BY year, tourney_name ORDER BY winner_rank - loser_rank DESC, match_id) AS rn FROM v_matches "
      "WHERE level = 'G' AND year BETWEEN 2015 AND 2024 AND winner_rank IS NOT NULL AND loser_rank IS NOT NULL) "
      "SELECT year, tourney_name, winner_name, loser_name, gap FROM r WHERE rn = 1 ORDER BY year, tourney_name", True)
    q("Giant killers: the 10 players with the most wins over top-10 opponents while ranked outside the top 50 - name and wins, most first (ties by name).",
      "SELECT winner_name, COUNT(*) AS n FROM v_matches WHERE winner_rank > 50 AND loser_rank <= 10 GROUP BY winner_name ORDER BY n DESC, winner_name LIMIT 10", True)
    q("Best ranking each year 2003-2024 for Federer, Nadal, Djokovic and Murray, as a pivot: year, then four columns (in that order), oldest first.",
      "WITH r AS (SELECT t.year, m.winner_id AS pid, m.winner_rank AS rk FROM matches m JOIN tournaments t USING (tourney_id) "
      "UNION ALL SELECT t.year, m.loser_id, m.loser_rank FROM matches m JOIN tournaments t USING (tourney_id)) "
      "SELECT year, MIN(CASE WHEN pid = 103819 THEN rk END), MIN(CASE WHEN pid = 104745 THEN rk END), MIN(CASE WHEN pid = 104925 THEN rk END), "
      "MIN(CASE WHEN pid = 104918 THEN rk END) FROM r WHERE year BETWEEN 2003 AND 2024 GROUP BY year ORDER BY year", True)
    q("Players who won titles in three different decades (2000s, 2010s, 2020s): name.",
      f"SELECT winner_name FROM v_matches WHERE {TITLE} GROUP BY winner_name HAVING COUNT(DISTINCT year / 10) = 3",
      hint="year / 10 with integers is the decade: 2015 / 10 = 201.")
    q("Dominance: each year's leader in Grand Slam + Masters titles (ties by name) and their share of that year's G + M titles (%, 1 decimal) - year, name, titles, share - oldest first.",
      "WITH t AS (SELECT year, winner_name, COUNT(*) AS n FROM v_matches WHERE level IN ('G', 'M') AND round = 'F' GROUP BY year, winner_name), "
      "r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY year ORDER BY n DESC, winner_name) AS rn, SUM(n) OVER (PARTITION BY year) AS tot FROM t) "
      "SELECT year, winner_name, n, ROUND(100.0 * n / tot, 1) FROM r WHERE rn = 1 ORDER BY year", True)
    q("Tournaments (by name) with at least 15 finals in the data: name, finals, different champions - the most different champions first (ties by name).",
      f"SELECT tourney_name, COUNT(*), COUNT(DISTINCT winner_name) AS d FROM v_matches WHERE {TITLE} GROUP BY tourney_name "
      f"HAVING COUNT(*) >= 15 ORDER BY d DESC, tourney_name", True)
    q("The 5 longest runs of titles in consecutive years at the same tournament: name, tournament, run length, first year - longest first (ties by name, then first year).",
      f"WITH y AS (SELECT DISTINCT winner_name, tourney_name, year FROM v_matches WHERE {TITLE}), "
      f"g AS (SELECT *, year - ROW_NUMBER() OVER (PARTITION BY winner_name, tourney_name ORDER BY year) AS grp FROM y), "
      f"r AS (SELECT winner_name, tourney_name, COUNT(*) AS n, MIN(year) AS y0 FROM g GROUP BY winner_name, tourney_name, grp) "
      f"SELECT * FROM r ORDER BY n DESC, winner_name, y0 LIMIT 5", True)
    q("Form going in: for each of Novak Djokovic's Grand Slam titles, his wins and losses in tournaments that started in the 60 days before it - date, tournament, wins, losses.",
      f"WITH {PM}, s AS (SELECT start_date, tourney_name FROM pm WHERE player_id = 104925 AND won = 1 AND level = 'G' AND round = 'F') "
      f"SELECT s.start_date, s.tourney_name, SUM(pm.won), SUM(1 - pm.won) FROM s JOIN pm ON pm.player_id = 104925 "
      f"AND pm.start_date >= date(s.start_date, '-60 days') AND pm.start_date < s.start_date GROUP BY s.start_date, s.tourney_name")
    q("Fatigue: at Grand Slams, the win % (1 decimal) in a player's next match at the same tournament after a five-set win, and after a straight-sets win - kind and win %.",
      f"WITH x AS (SELECT m.match_id, m.tourney_id, m.winner_id AS pid, 1 AS won, m.score FROM matches m JOIN tournaments t USING (tourney_id) WHERE t.level = 'G' "
      f"UNION ALL SELECT m.match_id, m.tourney_id, m.loser_id, 0, m.score FROM matches m JOIN tournaments t USING (tourney_id) WHERE t.level = 'G'), "
      f"n AS (SELECT *, LEAD(won) OVER (PARTITION BY pid, tourney_id ORDER BY match_id) AS next_won FROM x) "
      f"SELECT CASE WHEN {SETS} = 5 THEN 'after five sets' ELSE 'after straight sets' END AS kind, ROUND(100.0 * AVG(next_won), 1) "
      f"FROM n WHERE won = 1 AND next_won IS NOT NULL AND {DONE} AND {SETS} IN (3, 5) GROUP BY kind")
    q("The age curve: win % (1 decimal) by whole age (winner_age / loser_age rounded down) for ages with at least 1,000 matches, youngest first.",
      "WITH a AS (SELECT CAST(winner_age AS INTEGER) AS age, 1 AS won FROM matches WHERE winner_age IS NOT NULL "
      "UNION ALL SELECT CAST(loser_age AS INTEGER), 0 FROM matches WHERE loser_age IS NOT NULL) "
      "SELECT age, ROUND(100.0 * SUM(won) / COUNT(*), 1) FROM a GROUP BY age HAVING COUNT(*) >= 1000 ORDER BY age", True)
    q("Each of Federer, Nadal, Djokovic and Murray's season with the most wins (the earliest if tied): name, year, wins, and his average winner_age in those wins (1 decimal).",
      "WITH w AS (SELECT p.full_name, t.year, COUNT(*) AS n, AVG(m.winner_age) AS age FROM matches m JOIN tournaments t USING (tourney_id) "
      f"JOIN players p ON p.player_id = m.winner_id WHERE p.full_name IN {big4} GROUP BY p.full_name, t.year), "
      "r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY full_name ORDER BY n DESC, year) AS rn FROM w) "
      "SELECT full_name, year, n, ROUND(age, 1) FROM r WHERE rn = 1")
    q("First-time Grand Slam champions and their age at that first title (winner_age): name, year, tournament, age - youngest first (ties by name).",
      "WITH f AS (SELECT p.full_name, t.year, t.name, m.winner_age, ROW_NUMBER() OVER (PARTITION BY m.winner_id ORDER BY t.start_date) AS k "
      "FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id WHERE t.level = 'G' AND m.round = 'F') "
      "SELECT full_name, year, name, winner_age FROM f WHERE k = 1 ORDER BY winner_age, full_name", True)
    q("Comebacks: among players with at least 300 matches, the 10 longest gaps (days) between two consecutive tournaments they played - name, gap, date they came back. Longest first (ties by name).",
      f"WITH {PM}, n AS (SELECT player_id FROM pm GROUP BY player_id HAVING COUNT(*) >= 300), "
      f"g AS (SELECT DISTINCT pm.player_id, start_date FROM pm JOIN n USING (player_id)), "
      f"l AS (SELECT player_id, start_date, julianday(start_date) - julianday(LAG(start_date) OVER (PARTITION BY player_id ORDER BY start_date)) AS gap FROM g) "
      f"SELECT p.full_name, l.gap, l.start_date FROM l JOIN players p USING (player_id) WHERE l.gap IS NOT NULL ORDER BY l.gap DESC, p.full_name LIMIT 10", True)
    q("Every player seen ranked No. 1, with the first tournament date it shows - name and date, earliest first.",
      "WITH r AS (SELECT m.winner_id AS pid, t.start_date FROM matches m JOIN tournaments t USING (tourney_id) WHERE m.winner_rank = 1 "
      "UNION ALL SELECT m.loser_id, t.start_date FROM matches m JOIN tournaments t USING (tourney_id) WHERE m.loser_rank = 1) "
      "SELECT p.full_name, MIN(r.start_date) AS d FROM r JOIN players p ON p.player_id = r.pid GROUP BY r.pid ORDER BY d", True)
    q("Return game: the 10 best career % of return points won (opponent's service points minus the points the opponent won on serve), at least 10,000 return points - name and % (1 decimal), best first (ties by name).",
      f"WITH {PS} SELECT p.full_name, ROUND(100.0 * SUM(opp_svpt - opp_first_won - opp_second_won) / SUM(opp_svpt), 1) AS r "
      f"FROM ps JOIN players p USING (player_id) GROUP BY ps.player_id HAVING SUM(opp_svpt) >= 10000 ORDER BY r DESC, p.full_name LIMIT 10", True)
    q("Tie-break record: players with at least 150 tie-breaks - name, won, lost, win % (1 decimal), the 10 best by % (ties by name). The score is from the winner's side: '7-6' is a tie-break the winner took, '6-7' one he lost.",
      "WITH tb AS (SELECT winner_id AS pid, (LENGTH(score) - LENGTH(REPLACE(score, '7-6', ''))) / 3 AS w, (LENGTH(score) - LENGTH(REPLACE(score, '6-7', ''))) / 3 AS l FROM matches "
      "UNION ALL SELECT loser_id, (LENGTH(score) - LENGTH(REPLACE(score, '6-7', ''))) / 3, (LENGTH(score) - LENGTH(REPLACE(score, '7-6', ''))) / 3 FROM matches) "
      "SELECT p.full_name, SUM(w), SUM(l), ROUND(100.0 * SUM(w) / (SUM(w) + SUM(l)), 1) AS pct FROM tb JOIN players p ON p.player_id = tb.pid "
      "GROUP BY tb.pid HAVING SUM(w) + SUM(l) >= 150 ORDER BY pct DESC, p.full_name LIMIT 10", True)
    q("Deciding sets: completed matches that went the distance (sets = best_of). For players with at least 100 such matches, the 10 best win % (1 decimal) - name, matches, % - best first (ties by name).",
      f"WITH d AS (SELECT winner_id, loser_id FROM matches WHERE {DONE} AND {SETS} = best_of), "
      f"x AS (SELECT winner_id AS pid, 1 AS won FROM d UNION ALL SELECT loser_id, 0 FROM d) "
      f"SELECT p.full_name, COUNT(*), ROUND(100.0 * SUM(won) / COUNT(*), 1) AS pct FROM x JOIN players p ON p.player_id = x.pid "
      f"GROUP BY x.pid HAVING COUNT(*) >= 100 ORDER BY pct DESC, p.full_name LIMIT 10", True)
    q("Bagels: the 10 players who won the most 6-0 sets, with how many 6-0 sets they lost too - name, given, received. Most given first (ties by name).",
      "WITH b AS (SELECT winner_id AS pid, (LENGTH(score) - LENGTH(REPLACE(score, '6-0', ''))) / 3 AS g, (LENGTH(score) - LENGTH(REPLACE(score, '0-6', ''))) / 3 AS r FROM matches "
      "UNION ALL SELECT loser_id, (LENGTH(score) - LENGTH(REPLACE(score, '0-6', ''))) / 3, (LENGTH(score) - LENGTH(REPLACE(score, '6-0', ''))) / 3 FROM matches) "
      "SELECT p.full_name, SUM(g) AS given, SUM(r) FROM b JOIN players p ON p.player_id = b.pid GROUP BY b.pid ORDER BY given DESC, p.full_name LIMIT 10", True)
    q("Pareto: what % of all titles (1 decimal) went to the top 10% of title winners by titles (the first CEIL(0.1 * winners) of them, most titles first, ties by name)?",
      f"WITH t AS (SELECT winner_name, COUNT(*) AS n FROM v_matches WHERE {TITLE} GROUP BY winner_name), "
      f"r AS (SELECT n, ROW_NUMBER() OVER (ORDER BY n DESC, winner_name) AS rn, COUNT(*) OVER () AS c FROM t) "
      f"SELECT ROUND(100.0 * SUM(CASE WHEN rn <= (c + 9) / 10 THEN n ELSE 0 END) / SUM(n), 1) FROM r")
    q("Data check: groups of rows with the same tourney_id, round, winner_id and loser_id appearing more than once - tourney_id, round, winner_id, loser_id, copies.",
      "SELECT tourney_id, round, winner_id, loser_id, COUNT(*) FROM matches GROUP BY tourney_id, round, winner_id, loser_id HAVING COUNT(*) > 1")
    q("Data check: for each level, how many editions with a known draw size have exactly draw_size - 1 matches (a complete knockout draw) and how many don't.",
      "WITH e AS (SELECT t.level, t.draw_size, COUNT(*) AS n FROM tournaments t JOIN matches m USING (tourney_id) WHERE t.draw_size IS NOT NULL GROUP BY t.tourney_id) "
      "SELECT level, SUM(n = draw_size - 1), SUM(n <> draw_size - 1) FROM e GROUP BY level")
    q("The longest match at each Grand Slam in each decade ('2000s', '2010s', '2020s'; ties by match_id): tournament, decade, winner, loser, minutes.",
      "WITH r AS (SELECT tourney_name, CASE WHEN year < 2010 THEN '2000s' WHEN year < 2020 THEN '2010s' ELSE '2020s' END AS decade, winner_name, loser_name, minutes, "
      "ROW_NUMBER() OVER (PARTITION BY tourney_name, CASE WHEN year < 2010 THEN 1 WHEN year < 2020 THEN 2 ELSE 3 END ORDER BY minutes DESC, match_id) AS rn "
      "FROM v_matches WHERE level = 'G' AND minutes IS NOT NULL) SELECT tourney_name, decade, winner_name, loser_name, minutes FROM r WHERE rn = 1")
    q("Titles per year 2003-2024 for Federer, Nadal, Djokovic and Murray as a pivot: year and four columns (in that order), oldest first.",
      f"SELECT year, SUM(winner_name = 'Roger Federer'), SUM(winner_name = 'Rafael Nadal'), SUM(winner_name = 'Novak Djokovic'), "
      f"SUM(winner_name = 'Andy Murray') FROM v_matches WHERE {TITLE} AND year BETWEEN 2003 AND 2024 GROUP BY year ORDER BY year", True)
    q("For each year in which a country won its first Grand Slam: year, the new countries, and the running number of countries with a Slam champion - oldest first.",
      "WITH f AS (SELECT p.country_code, MIN(t.year) AS y FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id "
      "WHERE t.level = 'G' AND m.round = 'F' GROUP BY p.country_code) SELECT y, COUNT(*), SUM(COUNT(*)) OVER (ORDER BY y) FROM f GROUP BY y ORDER BY y", True)
    q("Every pair among Federer, Nadal, Djokovic and Murray: both names (smaller player_id first), meetings, first and last meeting date.",
      f"WITH x AS (SELECT MIN(m.winner_id, m.loser_id) AS a, MAX(m.winner_id, m.loser_id) AS b, t.start_date FROM matches m JOIN tournaments t USING (tourney_id) "
      f"WHERE m.winner_id IN (103819, 104745, 104925, 104918) AND m.loser_id IN (103819, 104745, 104925, 104918)) "
      f"SELECT pa.full_name, pb.full_name, COUNT(*), MIN(start_date), MAX(start_date) FROM x JOIN players pa ON pa.player_id = x.a "
      f"JOIN players pb ON pb.player_id = x.b GROUP BY x.a, x.b")
    q("Nemesis: for each of Federer, Nadal, Djokovic and Murray, the opponent who beat him most often (ties by name) - player, nemesis, wins.",
      f"WITH b AS (SELECT l.full_name AS player, w.full_name AS opp, COUNT(*) AS n FROM matches m JOIN players w ON w.player_id = m.winner_id "
      f"JOIN players l ON l.player_id = m.loser_id WHERE l.full_name IN {big4} GROUP BY m.loser_id, m.winner_id), "
      f"r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY player ORDER BY n DESC, opp) AS rn FROM b) SELECT player, opp, n FROM r WHERE rn = 1")
    q("Most improved: the 10 biggest year-on-year jumps in wins (the later year with at least 20 wins) - name, year, wins, wins the year before, jump. Biggest first (ties by name, then year).",
      "WITH w AS (SELECT winner_name, year, COUNT(*) AS n FROM v_matches GROUP BY winner_name, year), "
      "l AS (SELECT *, LAG(n) OVER (PARTITION BY winner_name ORDER BY year) AS prev, LAG(year) OVER (PARTITION BY winner_name ORDER BY year) AS py FROM w) "
      "SELECT winner_name, year, n, prev, n - prev AS jump FROM l WHERE py = year - 1 AND n >= 20 ORDER BY jump DESC, winner_name, year LIMIT 10", True,
      hint="Check that the previous row really is the year before - a player can miss a year.")
    q("Consecutive Grand Slam quarterfinals: over the Slams each player entered (in date order), the longest run reaching at least the quarterfinal (best round stage >= 5). The 10 longest runs - name and length, longest first (ties by name).",
      "WITH e AS (SELECT x.pid, t.start_date, MAX(r.stage) AS best FROM (SELECT tourney_id, round, winner_id AS pid FROM matches "
      "UNION ALL SELECT tourney_id, round, loser_id FROM matches) x JOIN tournaments t USING (tourney_id) JOIN rounds r ON r.code = x.round "
      "WHERE t.level = 'G' GROUP BY x.pid, t.tourney_id), "
      "g AS (SELECT pid, best, ROW_NUMBER() OVER (PARTITION BY pid ORDER BY start_date) - ROW_NUMBER() OVER (PARTITION BY pid, best >= 5 ORDER BY start_date) AS grp FROM e), "
      "s AS (SELECT pid, COUNT(*) AS n FROM g WHERE best >= 5 GROUP BY pid, grp) "
      "SELECT p.full_name, MAX(n) AS run FROM s JOIN players p ON p.player_id = s.pid GROUP BY s.pid ORDER BY run DESC, p.full_name LIMIT 10", True,
      hint="A player who won a round still 'reached' it, so take the best stage they played in, then run gaps and islands over their Slams.")

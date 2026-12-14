"""More SQL practice questions, one per idea: each level's set is topped up
to fifty with questions that practise something the rest of the level
doesn't (NOT EXISTS, FILTER, NTH_VALUE, named windows, date modifiers ...),
rather than the same question asked again about another player or year."""
from __future__ import annotations

from .questions_hard import DONE, PS, SETS


def add_more(q, level, TITLE, PM):
    MT = "matches m JOIN tournaments t USING (tourney_id)"

    # ───────────────────────────── Level 1 ─────────────────────────────
    level(1)
    q("Right-handed Italian players (country_code 'ITA') taller than 190 cm: full name and height.",
      "SELECT full_name, height_cm FROM players WHERE country_code = 'ITA' AND hand = 'R' AND height_cm > 190")
    q("Players from Russia ('RUS') or Ukraine ('UKR'), written with OR: full name and country.",
      "SELECT full_name, country_code FROM players WHERE country_code = 'RUS' OR country_code = 'UKR'")
    q("Grass tournaments of 2019 other than Wimbledon: name and start date.",
      "SELECT name, start_date FROM tournaments WHERE year = 2019 AND surface = 'Grass' AND name <> 'Wimbledon'")
    q("The Olympic tournament(s) in the data (level 'O'): name, year and surface.",
      "SELECT name, year, surface FROM tournaments WHERE level = 'O'")
    q("Matches where the No. 1 seed lost in the first or second round of a big draw (round 'R128' or 'R64'): match_id, tourney_id, round. Mind the brackets around the OR.",
      "SELECT match_id, tourney_id, round FROM matches WHERE loser_seed = 1 AND (round = 'R128' OR round = 'R64')",
      hint="AND binds tighter than OR - without brackets you'd get every R64 match.")
    q("Finals won by a qualifier (winner_entry 'Q'): match_id and tourney_id.",
      "SELECT match_id, tourney_id FROM matches WHERE round = 'F' AND winner_entry = 'Q'")
    q("Finals between the world No. 1 and No. 2 (both ranks 2 or better): match_id, winner_rank, loser_rank.",
      "SELECT match_id, winner_rank, loser_rank FROM matches WHERE round = 'F' AND winner_rank <= 2 AND loser_rank <= 2")
    q("Wins by a lucky loser (winner_entry 'LL') over a top-20 player: match_id, winner_rank, loser_rank.",
      "SELECT match_id, winner_rank, loser_rank FROM matches WHERE winner_entry = 'LL' AND loser_rank <= 20")
    q("From match_stats: wins with no aces and no double faults by the winner, over at least 80 service points - match_id and w_svpt.",
      "SELECT match_id, w_svpt FROM match_stats WHERE w_ace = 0 AND w_df = 0 AND w_svpt >= 80")
    q("From match_stats: matches where the winner faced at least 15 break points and saved every one - match_id, w_bp_faced.",
      "SELECT match_id, w_bp_faced FROM match_stats WHERE w_bp_faced >= 15 AND w_bp_saved = w_bp_faced",
      hint="WHERE can compare two columns of the same row.")
    q("Countries in Africa: code and name.", "SELECT code, name FROM countries WHERE continent = 'Africa'")
    q("Countries outside Europe whose continent is not Asia either: name and continent.",
      "SELECT name, continent FROM countries WHERE continent <> 'Europe' AND continent <> 'Asia'")
    q("Players exactly 198 cm tall: first name, last name and country, as three columns.",
      "SELECT first_name, last_name, country_code FROM players WHERE height_cm = 198")
    q("Best-of-three matches that lasted more than four hours (240 minutes): match_id and minutes.",
      "SELECT match_id, minutes FROM matches WHERE best_of = 3 AND minutes > 240")
    q("Matches won by a player more than 18 years older than his opponent: match_id, winner_age, loser_age.",
      "SELECT match_id, winner_age, loser_age FROM matches WHERE winner_age - loser_age > 18")
    q("Tournaments outside the Davis Cup (level not 'D') with an 8-player draw: name, year and level.",
      "SELECT name, year, level FROM tournaments WHERE draw_size = 8 AND level <> 'D'")
    q("Left-handed players born in the 1970s (on or after '1970-01-01' and before '1980-01-01'): full name and birth date.",
      "SELECT full_name, birth_date FROM players WHERE hand = 'L' AND birth_date >= '1970-01-01' AND birth_date < '1980-01-01'")
    q("Finals between two seeds won by a seed at least 5 places worse (winner_seed - loser_seed of 5 or more): match_id, winner_seed, loser_seed.",
      "SELECT match_id, winner_seed, loser_seed FROM matches WHERE round = 'F' AND winner_seed - loser_seed >= 5")
    q("Rounds that are outside the knockout order (stage 0) or are the bronze medal match (code 'BR'): code, name, stage.",
      "SELECT code, name, stage FROM rounds WHERE stage = 0 OR code = 'BR'")

    # ───────────────────────────── Level 2 ─────────────────────────────
    level(2)
    q("Belgian players ('BEL'), shortest first with unknown heights at the END (NULLS LAST), ties by name: full name and height.",
      "SELECT full_name, height_cm FROM players WHERE country_code = 'BEL' ORDER BY height_cm NULLS LAST, full_name", True,
      hint="SQLite sorts NULL first when ascending - NULLS LAST moves them to the end.")
    q("The 10 matches with the biggest age gap between the players (ABS(winner_age - loser_age), both ages known): match_id, winner_age, loser_age and the gap to 1 decimal - biggest first, ties by match_id.",
      "SELECT match_id, winner_age, loser_age, ROUND(ABS(winner_age - loser_age), 1) AS gap FROM matches "
      "WHERE winner_age IS NOT NULL AND loser_age IS NOT NULL ORDER BY ABS(winner_age - loser_age) DESC, match_id LIMIT 10", True,
      hint="You can ORDER BY an expression, not only a column.")
    q("The different draw sizes used at Masters events (level 'M', known size), largest first.",
      "SELECT DISTINCT draw_size FROM tournaments WHERE level = 'M' AND draw_size IS NOT NULL ORDER BY draw_size DESC", True)
    q("Grand Slam finals from 2010 to 2024 whose length was NOT BETWEEN 120 and 240 minutes: year, tournament, minutes.",
      "SELECT year, tourney_name, minutes FROM v_matches WHERE level = 'G' AND round = 'F' AND year BETWEEN 2010 AND 2024 "
      "AND minutes NOT BETWEEN 120 AND 240")
    q("Tournaments of 2022 outside the Davis Cup whose name doesn't contain 'Open': name.",
      "SELECT name FROM tournaments WHERE year = 2022 AND level <> 'D' AND name NOT LIKE '%Open%'")
    q("Players with last name Zverev, Medvedev, Rublev or Khachanov (IN): last name and first name, ordered by last name then first name.",
      "SELECT last_name, first_name FROM players WHERE last_name IN ('Zverev', 'Medvedev', 'Rublev', 'Khachanov') ORDER BY last_name, first_name", True)

    # ───────────────────────────── Level 3 ─────────────────────────────
    level(3)
    q("SUM v TOTAL: total minutes of carpet matches from 2015 on, with SUM(minutes) and TOTAL(minutes) side by side. Why does one say NULL?",
      "SELECT SUM(minutes), TOTAL(minutes) FROM v_matches WHERE surface = 'Carpet' AND year >= 2015",
      hint="SUM of no rows is NULL; TOTAL of no rows is 0.0.")
    q("Per surface (NULL left out): average match length (1 decimal), shortest and longest, in minutes.",
      "SELECT surface, ROUND(AVG(minutes), 1), MIN(minutes), MAX(minutes) FROM v_matches WHERE surface IS NOT NULL GROUP BY surface")
    q("Rounds (from matches) where the average winner_rank is better (smaller) than 40: round and average rank (1 decimal).",
      "SELECT round, ROUND(AVG(winner_rank), 1) FROM matches GROUP BY round HAVING AVG(winner_rank) < 40")
    q("Tournaments (by name) held at least 20 times: name, first year, last year and number of editions.",
      "SELECT name, MIN(year), MAX(year), COUNT(*) FROM tournaments GROUP BY name HAVING COUNT(*) >= 20")
    q("Countries with at least 20 players of known height: code, tallest, shortest and the difference - biggest difference first (ties by code).",
      "SELECT country_code, MAX(height_cm), MIN(height_cm), MAX(height_cm) - MIN(height_cm) AS spread FROM players "
      "GROUP BY country_code HAVING COUNT(height_cm) >= 20 ORDER BY spread DESC, country_code", True)
    q("Group by an expression: timed matches per whole hour of length (minutes / 60, so 0, 1, 2 ...) - hours and matches, in order.",
      "SELECT minutes / 60 AS hours, COUNT(*) FROM matches WHERE minutes IS NOT NULL GROUP BY hours ORDER BY hours", True,
      hint="Integer divided by integer stays an integer in SQLite.")
    q("The 5 years with the longest average best-of-three match (1 decimal): year and average, longest first (ties by year).",
      "SELECT year, ROUND(AVG(minutes), 1) AS a FROM v_matches WHERE best_of = 3 GROUP BY year ORDER BY AVG(minutes) DESC, year LIMIT 5", True)
    q("Finals won per seed, for seeds 1 to 8 (from matches): seed and finals won, in seed order.",
      "SELECT winner_seed, COUNT(*) FROM matches WHERE round = 'F' AND winner_seed BETWEEN 1 AND 8 GROUP BY winner_seed ORDER BY winner_seed", True)
    q("MIN and MAX work on text too: for each Grand Slam, the earliest and latest start date in the data.",
      "SELECT name, MIN(start_date), MAX(start_date) FROM tournaments WHERE level = 'G' GROUP BY name")
    q("Countries with at least 20 players AND an average known height above 185 cm: code, players, average height (1 decimal).",
      "SELECT country_code, COUNT(*), ROUND(AVG(height_cm), 1) FROM players GROUP BY country_code HAVING COUNT(*) >= 20 AND AVG(height_cm) > 185")
    q("Per known hand: number of players and their average known height (1 decimal).",
      "SELECT hand, COUNT(*), ROUND(AVG(height_cm), 1) FROM players WHERE hand IS NOT NULL GROUP BY hand")

    # ───────────────────────────── Level 4 ─────────────────────────────
    level(4)
    q("Canadian players ('CAN'): full name and their hand, or the text 'not known' when it's missing - use IFNULL.",
      "SELECT full_name, IFNULL(hand, 'not known') FROM players WHERE country_code = 'CAN'")
    q("2024 finals (from matches, tourney_id starting '2024-', round 'F'): match_id and how the champion got in - his seed, else his entry code (winner_entry), else 'direct'. One COALESCE.",
      "SELECT match_id, COALESCE(winner_seed, winner_entry, 'direct') FROM matches WHERE tourney_id LIKE '2024-%' AND round = 'F'",
      hint="COALESCE takes any number of arguments and returns the first that isn't NULL.")
    q("2024 Grand Slam matches: each tournament with the % of break points saved by winners overall, 100.0 * SUM(w_bp_saved) / SUM(w_bp_faced) - guarded with NULLIF (1 decimal).",
      "SELECT t.name, ROUND(100.0 * SUM(s.w_bp_saved) / NULLIF(SUM(s.w_bp_faced), 0), 1) FROM match_stats s JOIN matches m USING (match_id) "
      "JOIN tournaments t USING (tourney_id) WHERE t.level = 'G' AND t.year = 2024 GROUP BY t.name")
    q("Per level: number of matches, and the number won by a top-10 player written with the FILTER clause: COUNT(*) FILTER (WHERE ...).",
      "SELECT level, COUNT(*), COUNT(*) FILTER (WHERE winner_rank <= 10) FROM v_matches GROUP BY level",
      hint="FILTER is another way to write SUM(CASE WHEN ... THEN 1 ELSE 0 END).")
    q("Three-valued logic: among 2023 tournaments, how many have surface = 'Hard', how many have surface <> 'Hard', and how many are in neither group - three numbers, one row.",
      "SELECT SUM(surface = 'Hard'), SUM(surface <> 'Hard'), SUM(surface IS NULL) FROM tournaments WHERE year = 2023",
      hint="A NULL surface is neither equal nor unequal to 'Hard' - the comparison itself is NULL.")
    q("Per round (from matches, seeds of both players known or not): % of matches won by a seeded player, written as AVG(CASE WHEN winner_seed IS NOT NULL THEN 100.0 ELSE 0 END), 1 decimal.",
      "SELECT round, ROUND(AVG(CASE WHEN winner_seed IS NOT NULL THEN 100.0 ELSE 0 END), 1) FROM matches GROUP BY round")
    q("The 2023 tournaments at levels G, M and F: Grand Slams first, then the Tour Finals, then Masters, each group by start date - name and level.",
      "SELECT name, level FROM tournaments WHERE year = 2023 AND level IN ('G', 'M', 'F') "
      "ORDER BY CASE level WHEN 'G' THEN 1 WHEN 'F' THEN 2 ELSE 3 END, start_date", True)
    q("Spanish players labelled 'tall lefty' (left-handed and 190+ cm), 'lefty', 'tall' or 'other' - an unknown value counts as no: full name and label.",
      "SELECT full_name, CASE WHEN hand = 'L' AND height_cm >= 190 THEN 'tall lefty' WHEN hand = 'L' THEN 'lefty' "
      "WHEN height_cm >= 190 THEN 'tall' ELSE 'other' END FROM players WHERE country_code = 'ESP'",
      hint="Check the most specific case first.")

    # ───────────────────────────── Level 5 ─────────────────────────────
    level(5)
    q("Every country in Oceania with its number of left-handed players, 0 included: country name and count. (Where does the hand filter go - ON or WHERE?)",
      "SELECT c.name, COUNT(p.player_id) FROM countries c LEFT JOIN players p ON p.country_code = c.code AND p.hand = 'L' "
      "WHERE c.continent = 'Oceania' GROUP BY c.code",
      hint="A condition on the right table in WHERE throws away the unmatched rows; in ON it keeps them.")
    q("The 2023 Grand Slam semifinals and finals: tournament, the round's name from rounds, winner and loser.",
      "SELECT t.name, r.name, w.full_name, l.full_name FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN rounds r ON r.code = m.round JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id "
      "WHERE t.level = 'G' AND t.year = 2023 AND m.round IN ('SF', 'F')")
    q("Self-join on matches: at Wimbledon 2019, each semifinal winner with the player he beat in the semifinal and his opponent in the final.",
      "SELECT w.full_name, sl.full_name, CASE WHEN f.winner_id = sf.winner_id THEN fl.full_name ELSE fw.full_name END "
      "FROM matches sf JOIN tournaments t ON t.tourney_id = sf.tourney_id "
      "JOIN matches f ON f.tourney_id = sf.tourney_id AND f.round = 'F' AND sf.winner_id IN (f.winner_id, f.loser_id) "
      "JOIN players w ON w.player_id = sf.winner_id JOIN players sl ON sl.player_id = sf.loser_id "
      "JOIN players fw ON fw.player_id = f.winner_id JOIN players fl ON fl.player_id = f.loser_id "
      "WHERE t.name = 'Wimbledon' AND t.year = 2019 AND sf.round = 'SF'")
    q("2024 finals at Grand Slam and Masters level with both players' aces: tournament, winner, winner's aces, loser, loser's aces.",
      "SELECT v.tourney_name, v.winner_name, s.w_ace, v.loser_name, s.l_ace FROM v_matches v JOIN match_stats s USING (match_id) "
      "WHERE v.year = 2024 AND v.round = 'F' AND v.level IN ('G', 'M')")
    q("2024 Grand Slam matches between players from different continents: winner's continent, loser's continent and matches.",
      "SELECT wc.continent, lc.continent, COUNT(*) FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN players w ON w.player_id = m.winner_id JOIN countries wc ON wc.code = w.country_code "
      "JOIN players l ON l.player_id = m.loser_id JOIN countries lc ON lc.code = l.country_code "
      "WHERE t.level = 'G' AND t.year = 2024 AND wc.continent <> lc.continent GROUP BY wc.continent, lc.continent")
    q("A join on '>': each Swiss player of known height and how many players in the data are taller than him.",
      "SELECT a.full_name, COUNT(b.player_id) FROM players a LEFT JOIN players b ON b.height_cm > a.height_cm "
      "WHERE a.country_code = 'SUI' AND a.height_cm IS NOT NULL GROUP BY a.player_id",
      hint="A join condition doesn't have to be equality.")
    q("Tournaments (by name) whose champions came from at least 10 different countries: name and countries.",
      "SELECT t.name, COUNT(DISTINCT p.country_code) FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN players p ON p.player_id = m.winner_id WHERE m.round = 'F' AND t.level <> 'D' GROUP BY t.name "
      "HAVING COUNT(DISTINCT p.country_code) >= 10")
    q("Per continent: titles won and the number of different champions.",
      "SELECT c.continent, COUNT(*), COUNT(DISTINCT m.winner_id) FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN players p ON p.player_id = m.winner_id JOIN countries c ON c.code = p.country_code "
      "WHERE m.round = 'F' AND t.level <> 'D' GROUP BY c.continent")
    q("Every level (by name, from levels) with its number of 2024 titles - 0 where there were none.",
      "SELECT lv.name, COUNT(m.match_id) FROM levels lv LEFT JOIN tournaments t ON t.level = lv.code AND t.year = 2024 "
      "LEFT JOIN matches m ON m.tourney_id = t.tourney_id AND m.round = 'F' GROUP BY lv.code")
    q("Grand Slam finals between two players from the same country: year, tournament, winner, loser and their country.",
      "SELECT t.year, t.name, w.full_name, l.full_name, w.country_code FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN players w ON w.player_id = m.winner_id JOIN players l ON l.player_id = m.loser_id "
      "WHERE t.level = 'G' AND m.round = 'F' AND w.country_code = l.country_code")
    q("2024 Masters champions with their country's name and their height: tournament, champion, country, height.",
      "SELECT t.name, p.full_name, c.name, p.height_cm FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN players p ON p.player_id = m.winner_id LEFT JOIN countries c ON c.code = p.country_code "
      "WHERE t.year = 2024 AND t.level = 'M' AND m.round = 'F'")
    q("David v Goliath: the 10 players with the most wins over an opponent at least 20 cm taller - name and wins, most first (ties by name).",
      "SELECT w.full_name, COUNT(*) AS n FROM matches m JOIN players w ON w.player_id = m.winner_id "
      "JOIN players l ON l.player_id = m.loser_id WHERE l.height_cm - w.height_cm >= 20 "
      "GROUP BY m.winner_id ORDER BY n DESC, w.full_name LIMIT 10", True)

    # ───────────────────────────── Level 6 ─────────────────────────────
    level(6)
    q("Countries with no Grand Slam match win by any of their players (NOT EXISTS): country name.",
      "SELECT c.name FROM countries c WHERE NOT EXISTS (SELECT 1 FROM matches m JOIN tournaments t USING (tourney_id) "
      "JOIN players p ON p.player_id = m.winner_id WHERE t.level = 'G' AND p.country_code = c.code)")
    q("Players who won a final against a compatriot (correlated EXISTS): full name.",
      "SELECT p.full_name FROM players p WHERE EXISTS (SELECT 1 FROM matches m JOIN players l ON l.player_id = m.loser_id "
      "JOIN tournaments t USING (tourney_id) WHERE m.winner_id = p.player_id AND m.round = 'F' AND t.level <> 'D' "
      "AND l.country_code = p.country_code)")
    q("The 2024 Grand Slam champions with their career title count beside them (a scalar subquery in SELECT): tournament, champion, career titles.",
      "SELECT v.tourney_name, v.winner_name, (SELECT COUNT(*) FROM v_matches x WHERE x.winner_name = v.winner_name "
      "AND x.round = 'F' AND x.level <> 'D') FROM v_matches v WHERE v.level = 'G' AND v.year = 2024 AND v.round = 'F'")
    q("The NOT IN trap: Spanish players (known height) whose height no Swiss player shares. NOT IN (SELECT height_cm FROM players WHERE country_code = 'SUI') returns nothing - find out why, then write it with NOT EXISTS: full name and height.",
      "SELECT a.full_name, a.height_cm FROM players a WHERE a.country_code = 'ESP' AND a.height_cm IS NOT NULL "
      "AND NOT EXISTS (SELECT 1 FROM players b WHERE b.country_code = 'SUI' AND b.height_cm = a.height_cm)",
      hint="Two Swiss heights are NULL, and x NOT IN (..., NULL) is never true.")
    q("Players taller than the average of their own country (countries with at least 10 known heights): name, country, height, country average (1 decimal).",
      "SELECT p.full_name, p.country_code, p.height_cm, ROUND((SELECT AVG(height_cm) FROM players x WHERE x.country_code = p.country_code), 1) "
      "FROM players p WHERE p.height_cm > (SELECT AVG(height_cm) FROM players x WHERE x.country_code = p.country_code) "
      "AND (SELECT COUNT(height_cm) FROM players x WHERE x.country_code = p.country_code) >= 10")
    q("Each country's tallest player(s), for countries with at least 5 known heights (a derived table of maximums joined back): code, name, height.",
      "SELECT p.country_code, p.full_name, p.height_cm FROM players p JOIN (SELECT country_code, MAX(height_cm) AS mx FROM players "
      "GROUP BY country_code HAVING COUNT(height_cm) >= 5) d ON d.country_code = p.country_code AND p.height_cm = d.mx")
    q("Players with at least 5 wins, every one of them on clay (no win on another surface): name and wins.",
      "SELECT p.full_name, COUNT(*) FROM players p JOIN matches m ON m.winner_id = p.player_id GROUP BY p.player_id HAVING COUNT(*) >= 5 "
      "AND NOT EXISTS (SELECT 1 FROM matches x JOIN tournaments t USING (tourney_id) WHERE x.winner_id = p.player_id AND (t.surface <> 'Clay' OR t.surface IS NULL))",
      hint="'All X' is 'no counter-example' - NOT EXISTS a non-clay win.")
    q("Subqueries inside subqueries: the players the 2008 Wimbledon champion beat on his way to that title: round and opponent.",
      "SELECT round, loser_name FROM v_matches WHERE tourney_name = 'Wimbledon' AND year = 2008 AND winner_name = "
      "(SELECT winner_name FROM v_matches WHERE tourney_name = 'Wimbledon' AND year = 2008 AND round = 'F')")
    q("Aggregate an aggregate: over 2024 match winners, the average wins per player (1 decimal) and the most wins by one player - from a derived table of wins per player.",
      "SELECT ROUND(AVG(n), 1), MAX(n) FROM (SELECT winner_name, COUNT(*) AS n FROM v_matches WHERE year = 2024 GROUP BY winner_name)")

    # ───────────────────────────── Level 7 ─────────────────────────────
    level(7)
    q("A CTE of literal rows: WITH bands(lo, hi, label) AS (VALUES (0, 179, 'under 180'), (180, 189, '180s'), (190, 199, '190s'), (200, 250, '200+')) - players of known height per band: label and players.",
      "WITH bands(lo, hi, label) AS (VALUES (0, 179, 'under 180'), (180, 189, '180s'), (190, 199, '190s'), (200, 250, '200+')) "
      "SELECT b.label, COUNT(*) FROM bands b JOIN players p ON p.height_cm BETWEEN b.lo AND b.hi GROUP BY b.label")
    q("Countries (codes) with a match winner in 2024 but none in 2023 (EXCEPT).",
      "SELECT p.country_code FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id WHERE t.year = 2024 "
      "EXCEPT SELECT p.country_code FROM matches m JOIN tournaments t USING (tourney_id) JOIN players p ON p.player_id = m.winner_id WHERE t.year = 2023")
    q("Everyone who reached a 2024 Grand Slam semifinal or final, each name once (UNION drops the repeats).",
      "SELECT winner_name FROM v_matches WHERE level = 'G' AND year = 2024 AND round IN ('SF', 'F') "
      "UNION SELECT loser_name FROM v_matches WHERE level = 'G' AND year = 2024 AND round IN ('SF', 'F')")
    q("Roger Federer's and Rafael Nadal's titles per year side by side, every year from 2000 to 2024 that either won one (0 for the other): year, Federer, Nadal - oldest first.",
      f"WITH t AS (SELECT year, winner_name FROM v_matches WHERE {TITLE} AND winner_name IN ('Roger Federer', 'Rafael Nadal') AND year <= 2024) "
      "SELECT year, SUM(winner_name = 'Roger Federer'), SUM(winner_name = 'Rafael Nadal') FROM t GROUP BY year ORDER BY year", True)
    q("One CTE used twice: wins per player per year, joined to itself to compare 2023 with 2024 - players with at least 30 wins in both years: name, 2023 wins, 2024 wins, change.",
      "WITH w AS (SELECT winner_name, year, COUNT(*) AS n FROM v_matches WHERE year IN (2023, 2024) GROUP BY winner_name, year) "
      "SELECT a.winner_name, a.n, b.n, b.n - a.n FROM w a JOIN w b ON b.winner_name = a.winner_name AND a.year = 2023 AND b.year = 2024 "
      "WHERE a.n >= 30 AND b.n >= 30")
    q("INTERSECT on two columns: (winner, loser) pairs that met in a Masters final in both 2023 and 2024, with the same winner.",
      "SELECT winner_name, loser_name FROM v_matches WHERE level = 'M' AND round = 'F' AND year = 2023 "
      "INTERSECT SELECT winner_name, loser_name FROM v_matches WHERE level = 'M' AND round = 'F' AND year = 2024")
    q("2024 match-ups that have only ever gone one way: (winner_id, loser_id) pairs from 2024 EXCEPT any pair where that loser beat that winner in any year - how many?",
      "SELECT COUNT(*) FROM (SELECT m.winner_id, m.loser_id FROM matches m JOIN tournaments t USING (tourney_id) WHERE t.year = 2024 "
      "EXCEPT SELECT loser_id, winner_id FROM matches)")
    q("Carlos Alcaraz's career as a long table with UNION ALL: one row each for 'matches', 'wins', 'titles' and 'slams' - label and number.",
      "SELECT 'matches', COUNT(*) FROM v_matches WHERE 'Carlos Alcaraz' IN (winner_name, loser_name) "
      "UNION ALL SELECT 'wins', COUNT(*) FROM v_matches WHERE winner_name = 'Carlos Alcaraz' "
      f"UNION ALL SELECT 'titles', COUNT(*) FROM v_matches WHERE winner_name = 'Carlos Alcaraz' AND {TITLE} "
      "UNION ALL SELECT 'slams', COUNT(*) FROM v_matches WHERE winner_name = 'Carlos Alcaraz' AND level = 'G' AND round = 'F'")
    q("Two CTEs in a row: the 2024 title winners, then their career win % (1 decimal) - name and win %.",
      f"WITH champs AS (SELECT DISTINCT winner_id AS player_id FROM {MT} WHERE t.year = 2024 AND m.round = 'F' AND t.level <> 'D'), "
      f"{PM} SELECT p.full_name, ROUND(100.0 * SUM(won) / COUNT(*), 1) FROM pm JOIN champs USING (player_id) "
      "JOIN players p USING (player_id) GROUP BY pm.player_id")
    q("Of the 2024 Grand Slam quarterfinals, semifinals and finals with a known length: the 3 shortest and the 3 longest in one list (each half picked in its own subquery), shortest first: tournament, round, winner, minutes.",
      "SELECT * FROM (SELECT tourney_name, round, winner_name, minutes FROM v_matches WHERE level = 'G' AND year = 2024 AND round IN ('F', 'SF', 'QF') "
      "AND minutes IS NOT NULL ORDER BY minutes, match_id LIMIT 3) UNION ALL SELECT * FROM (SELECT tourney_name, round, winner_name, minutes FROM v_matches "
      "WHERE level = 'G' AND year = 2024 AND round IN ('F', 'SF', 'QF') AND minutes IS NOT NULL ORDER BY minutes DESC, match_id LIMIT 3) "
      "ORDER BY minutes, tourney_name, round", True,
      hint="LIMIT inside a UNION needs its own subquery; the final ORDER BY sorts the combined result.")
    q("Indian players ('IND') with at least 10 matches: name, wins and losses (one row per player per match first).",
      f"WITH {PM} SELECT p.full_name, SUM(won), COUNT(*) - SUM(won) FROM pm JOIN players p USING (player_id) "
      "WHERE p.country_code = 'IND' GROUP BY pm.player_id HAVING COUNT(*) >= 10")
    q("Players who played a match in 2003 and also in 2023 (INTERSECT of player ids, winners and losers both count): full name.",
      "WITH a AS (SELECT winner_id AS id FROM matches WHERE tourney_id LIKE '2003-%' UNION SELECT loser_id FROM matches WHERE tourney_id LIKE '2003-%'), "
      "b AS (SELECT winner_id AS id FROM matches WHERE tourney_id LIKE '2023-%' UNION SELECT loser_id FROM matches WHERE tourney_id LIKE '2023-%') "
      "SELECT full_name FROM players WHERE player_id IN (SELECT id FROM a INTERSECT SELECT id FROM b)",
      hint="Compound selects run left to right with no precedence - build each side in its own CTE first.")
    q("Each Grand Slam with its 2023 and its 2024 champion side by side (two CTEs joined): tournament, 2023, 2024.",
      "WITH a AS (SELECT tourney_name, winner_name FROM v_matches WHERE level = 'G' AND round = 'F' AND year = 2023), "
      "b AS (SELECT tourney_name, winner_name FROM v_matches WHERE level = 'G' AND round = 'F' AND year = 2024) "
      "SELECT a.tourney_name, a.winner_name, b.winner_name FROM a JOIN b USING (tourney_name)")

    # ───────────────────────────── Level 8 ─────────────────────────────
    level(8)
    q("The third different player to win each Grand Slam in the data, by date of first title (NTH_VALUE over a full frame): tournament and player.",
      "WITH f AS (SELECT tourney_name, winner_name, MIN(tourney_date) AS d FROM v_matches WHERE level = 'G' AND round = 'F' GROUP BY tourney_name, winner_name) "
      "SELECT DISTINCT tourney_name, NTH_VALUE(winner_name, 3) OVER (PARTITION BY tourney_name ORDER BY d "
      "ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) FROM f",
      hint="Without the full frame, rows before the 3rd see NULL.")
    q("Jannik Sinner's 2024 matches in order with running wins and running matches, the window written once with a WINDOW clause: date, tournament, round, won (1/0), wins so far, matches so far.",
      "SELECT tourney_date, tourney_name, round, winner_name = 'Jannik Sinner' AS won, "
      "SUM(winner_name = 'Jannik Sinner') OVER w, COUNT(*) OVER w FROM v_matches "
      "WHERE year = 2024 AND 'Jannik Sinner' IN (winner_name, loser_name) WINDOW w AS (ORDER BY tourney_date, match_id) "
      "ORDER BY tourney_date, match_id", True)
    q("Novak Djokovic's wins per year and his best season so far (a running MAX), oldest first: year, wins, best so far.",
      "SELECT year, COUNT(*), MAX(COUNT(*)) OVER (ORDER BY year) FROM v_matches WHERE winner_name = 'Novak Djokovic' GROUP BY year ORDER BY year", True)
    q("RANGE v ROWS: Rafael Nadal's wins per year and the wins in the years next to it (RANGE BETWEEN 1 PRECEDING AND 1 FOLLOWING on the year - a year with no wins isn't a neighbour): year, wins, 3-year total. Oldest first.",
      "SELECT year, COUNT(*), SUM(COUNT(*)) OVER (ORDER BY year RANGE BETWEEN 1 PRECEDING AND 1 FOLLOWING) FROM v_matches "
      "WHERE winner_name = 'Rafael Nadal' GROUP BY year ORDER BY year", True,
      hint="ROWS counts rows; RANGE counts values - it differs when a year is missing.")
    q("Each surface's share of 2024 matches (%, 1 decimal) using SUM(COUNT(*)) OVER () as the total: surface and share.",
      "SELECT surface, ROUND(100.0 * COUNT(*) / SUM(COUNT(*)) OVER (), 1) FROM v_matches WHERE year = 2024 GROUP BY surface")
    q("Carlos Alcaraz at 2024 Wimbledon: each round, the player he beat, and who he beat in the next round (LEAD).",
      "SELECT round, loser_name, LEAD(loser_name) OVER (ORDER BY match_id) FROM v_matches "
      "WHERE tourney_name = 'Wimbledon' AND year = 2024 AND winner_name = 'Carlos Alcaraz'",
      hint="match_id grows round by round within a tournament.")
    q("The 2024 Grand Slams with the days since the previous Slam started (LAG on start_date, julianday; NULL for the first): tournament, start date, days.",
      "SELECT name, start_date, julianday(start_date) - julianday(LAG(start_date) OVER (ORDER BY start_date)) FROM tournaments "
      "WHERE level = 'G' AND year = 2024")
    q("Carlos Alcaraz's career win % after each season (running wins / running matches, 1 decimal): year, matches, wins, career win % so far. Oldest first.",
      f"WITH {PM} SELECT year, COUNT(*), SUM(won), ROUND(100.0 * SUM(SUM(won)) OVER (ORDER BY year) / SUM(COUNT(*)) OVER (ORDER BY year), 1) "
      "FROM pm WHERE player_id = 207989 GROUP BY year ORDER BY year", True)
    q("2024 title winners by number of titles, with ROW_NUMBER, RANK and DENSE_RANK side by side (most titles first; ties by name): name, titles, row number, rank, dense rank.",
      f"SELECT winner_name, COUNT(*) AS n, ROW_NUMBER() OVER (ORDER BY COUNT(*) DESC, winner_name), RANK() OVER (ORDER BY COUNT(*) DESC), "
      f"DENSE_RANK() OVER (ORDER BY COUNT(*) DESC) FROM v_matches WHERE year = 2024 AND {TITLE} GROUP BY winner_name ORDER BY n DESC, winner_name", True)

    # ───────────────────────────── Level 9 ─────────────────────────────
    level(9)
    q("Each 2024 Grand Slam with its start date and the date 13 days later (its last day) using date(start_date, '+13 days').",
      "SELECT name, start_date, date(start_date, '+13 days') FROM tournaments WHERE level = 'G' AND year = 2024")
    q("Spanish players born from 1995 on: full name, birth date, and the date of their 30th birthday (date(birth_date, '+30 years')).",
      "SELECT full_name, birth_date, date(birth_date, '+30 years') FROM players WHERE country_code = 'ESP' AND birth_date >= '1995-01-01'")
    q("Swiss players as lower-case handles 'first.last' (lower and ||): full name and handle.",
      "SELECT full_name, lower(first_name || '.' || last_name) FROM players WHERE country_code = 'SUI'")
    q("The last set of every 2024 Grand Slam final (everything after the last space - rtrim(score, replace(score, ' ', '')) strips the last set off): tournament, score, last set.",
      "SELECT tourney_name, score, substr(score, length(rtrim(score, replace(score, ' ', ''))) + 1) FROM v_matches "
      "WHERE level = 'G' AND year = 2024 AND round = 'F'",
      hint="replace(score, ' ', '') is the set of characters to strip; rtrim stops at the last space.")
    q("Players per birth year from 1995 to 2005, the year turned into a number with CAST(substr(birth_date, 1, 4) AS INTEGER): year and players, oldest first.",
      "SELECT CAST(substr(birth_date, 1, 4) AS INTEGER) AS y, COUNT(*) FROM players "
      "WHERE CAST(substr(birth_date, 1, 4) AS INTEGER) BETWEEN 1995 AND 2005 GROUP BY y ORDER BY y", True)
    q("The 2024 Grand Slam finals as fixed-width lines with printf: the tournament padded to 16 characters, then ' | ', then the winner (e.g. 'Wimbledon        | Carlos Alcaraz').",
      "SELECT printf('%-16s | %s', tourney_name, winner_name) FROM v_matches WHERE level = 'G' AND year = 2024 AND round = 'F'")
    q("Age in whole years on 2024-12-31, birthday-aware (years apart, minus 1 if the birthday hadn't come yet): Carlos Alcaraz, Jannik Sinner, Holger Rune and Ben Shelton - name and age.",
      "SELECT full_name, (strftime('%Y', '2024-12-31') - strftime('%Y', birth_date)) - (strftime('%m-%d', '2024-12-31') < strftime('%m-%d', birth_date)) "
      "FROM players WHERE full_name IN ('Carlos Alcaraz', 'Jannik Sinner', 'Holger Rune', 'Ben Shelton')")

    # ───────────────────────────── Level 10 ─────────────────────────────
    level(10)
    q("The median match length per surface (timed matches, NULL surface left out) with ROW_NUMBER and COUNT partitioned by surface: surface and median.",
      "WITH o AS (SELECT surface, minutes, ROW_NUMBER() OVER (PARTITION BY surface ORDER BY minutes) AS rn, COUNT(*) OVER (PARTITION BY surface) AS c "
      "FROM v_matches WHERE minutes IS NOT NULL AND surface IS NOT NULL) "
      "SELECT surface, AVG(minutes) FROM o WHERE rn IN ((c + 1) / 2, (c + 2) / 2) GROUP BY surface")
    q("Split each 2024 Grand Slam final's score into one row per set with a recursive CTE: tournament, set number, set score - by tournament date, then set.",
      "WITH RECURSIVE s(tourney_date, name, n, sett, rest) AS ("
      "SELECT tourney_date, tourney_name, 0, NULL, score || ' ' FROM v_matches WHERE level = 'G' AND year = 2024 AND round = 'F' "
      "UNION ALL SELECT tourney_date, name, n + 1, substr(rest, 1, instr(rest, ' ') - 1), substr(rest, instr(rest, ' ') + 1) FROM s WHERE rest <> '') "
      "SELECT name, n, sett FROM s WHERE n > 0 ORDER BY tourney_date, n", True)
    q("Keep one row per player: each Indian player's ('IND') most recent match (latest date, then highest match_id) - name, date, tournament, and 'W' or 'L'.",
      f"WITH {PM}, r AS (SELECT pm.*, ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY start_date DESC, match_id DESC) AS rn FROM pm) "
      "SELECT p.full_name, r.start_date, r.tourney_name, CASE WHEN r.won = 1 THEN 'W' ELSE 'L' END FROM r JOIN players p USING (player_id) "
      "WHERE r.rn = 1 AND p.country_code = 'IND'")
    q("Sessions: split Jannik Sinner's tournaments into spells where each tournament started within 30 days of the one before - each spell's first start date, last start date and number of tournaments, in order.",
      "WITH t AS (SELECT DISTINCT tourney_date FROM v_matches WHERE 'Jannik Sinner' IN (winner_name, loser_name)), "
      "g AS (SELECT tourney_date, CASE WHEN julianday(tourney_date) - julianday(LAG(tourney_date) OVER (ORDER BY tourney_date)) <= 30 THEN 0 ELSE 1 END AS brk FROM t), "
      "s AS (SELECT tourney_date, SUM(brk) OVER (ORDER BY tourney_date) AS spell FROM g) "
      "SELECT MIN(tourney_date), MAX(tourney_date), COUNT(*) FROM s GROUP BY spell ORDER BY MIN(tourney_date)", True,
      hint="Mark where a new spell starts (1), then a running SUM of the marks numbers the spells.")

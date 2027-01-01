-- The tables behind the player card's difficulty and the counts under each guess, in the D1 database vctdle-results.
-- One row per finished game: the puzzle, a random id the browser made up, guesses (skips
-- count) and whether it was solved. To set it up again:
--   npx wrangler d1 execute vctdle-results --remote --file results.sql
CREATE TABLE IF NOT EXISTS results (
  puzzle INTEGER NOT NULL,
  player TEXT NOT NULL,
  guesses INTEGER NOT NULL,
  solved INTEGER NOT NULL,
  finished TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (puzzle, player)
);


-- Which pros each finished game guessed: one row per pro, so the counts say how many games guessed them.
CREATE TABLE IF NOT EXISTS picks (
  puzzle INTEGER NOT NULL,
  player TEXT NOT NULL,
  pro TEXT NOT NULL,
  PRIMARY KEY (puzzle, player, pro)
);

-- One row per started game: sent on the first guess or skip. How many people started and finished each puzzle
-- (a finished game counts as started, for results from before this table):
--   SELECT puzzle, COUNT(DISTINCT player) AS started, COUNT(DISTINCT CASE WHEN done THEN player END) AS finished
--   FROM (SELECT puzzle, player, 0 AS done FROM starts UNION ALL SELECT puzzle, player, 1 FROM results) GROUP BY puzzle;
CREATE TABLE IF NOT EXISTS starts (
  puzzle INTEGER NOT NULL,
  player TEXT NOT NULL,
  started TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (puzzle, player)
);

-- One row per shared result: sent the first time someone presses Share Result on a finished puzzle.
CREATE TABLE IF NOT EXISTS shares (
  puzzle INTEGER NOT NULL,
  player TEXT NOT NULL,
  shared TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (puzzle, player)
);

-- One row per browser that opened a link from someone's shared result: the first time, and the puzzle it opened.
CREATE TABLE IF NOT EXISTS arrivals (
  player TEXT PRIMARY KEY,
  puzzle INTEGER NOT NULL,
  arrived TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One row per browser and day (Eastern Time) that played Wingman's bullet hell, sent when Play is first pressed that day.
CREATE TABLE IF NOT EXISTS bullet_hell (
  day TEXT NOT NULL,
  player TEXT NOT NULL,
  PRIMARY KEY (day, player)
);

-- Each browser offered Play Another Puzzle counts once, even across multiple days.
CREATE TABLE IF NOT EXISTS play_another (
  player TEXT PRIMARY KEY,
  clicked INTEGER NOT NULL CHECK (clicked IN (0,1))
) WITHOUT ROWID;

-- Start the denominator when tracking is enabled, even before the first Career visit.
CREATE TABLE IF NOT EXISTS analytics_since (
  metric TEXT PRIMARY KEY,
  since TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS career_visits (
  player TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('header', 'card', 'result')),
  PRIMARY KEY (player, source)
) WITHOUT ROWID;
INSERT OR IGNORE INTO analytics_since (metric) VALUES ('career');

-- Running totals per puzzle, which the game reads instead of adding up every result: finished games, solved
-- games, the guesses those took, and how many games guessed each pro. The Worker adds each result as it saves it.
CREATE TABLE IF NOT EXISTS totals (
  puzzle INTEGER PRIMARY KEY,
  players INTEGER NOT NULL,
  solved INTEGER NOT NULL,
  guesses INTEGER NOT NULL,
  picks TEXT NOT NULL
);
-- Adds them up again from the tables above, so running this file also repairs them.
INSERT OR REPLACE INTO totals (puzzle, players, solved, guesses, picks)
  SELECT puzzle, COUNT(*), SUM(solved), SUM(solved * guesses),
    (SELECT json_group_object(pro, n) FROM (SELECT pro, COUNT(*) AS n FROM picks WHERE picks.puzzle = results.puzzle GROUP BY pro))
  FROM results GROUP BY puzzle;

-- Manual standings exclusions persist independently of automated checks.
CREATE TABLE IF NOT EXISTS career_exclusions (
  player TEXT PRIMARY KEY,
  added TEXT NOT NULL DEFAULT (datetime('now'))
) WITHOUT ROWID;

-- Radiant players the automated check caught, until we decide about them in Analytics. tag is the ban ID if they are banned.
CREATE TABLE IF NOT EXISTS ban_reviews (
  player TEXT PRIMARY KEY,
  tag TEXT NOT NULL,
  found TEXT NOT NULL
) WITHOUT ROWID;

-- Players we banned from Radiant. They stop counting in the standings, and the game tells them two days after
-- banned that they lost Radiant. tag is the ban ID. lifted is 1 for players we cleared, whom the check leaves alone.
CREATE TABLE IF NOT EXISTS bans (
  player TEXT PRIMARY KEY,
  tag TEXT NOT NULL,
  banned TEXT NOT NULL,
  lifted INTEGER NOT NULL DEFAULT 0 CHECK (lifted IN (0,1))
) WITHOUT ROWID;

-- One message per ban, answered in Analytics. decision is empty until then.
CREATE TABLE IF NOT EXISTS ban_appeals (
  tag TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  sent TEXT NOT NULL DEFAULT (datetime('now')),
  decision TEXT CHECK (decision IN ('lifted','kept'))
) WITHOUT ROWID;

-- ID 1 caches private analytics for a minute. ID 2 caches career score counts for 15 minutes.
CREATE TABLE IF NOT EXISTS saved_report (
  id INTEGER PRIMARY KEY,
  made INTEGER NOT NULL,
  report TEXT NOT NULL
);

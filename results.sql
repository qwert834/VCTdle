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

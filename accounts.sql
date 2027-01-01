-- Optional accounts, in the D1 database vctdle-results. Safe to run again:
--   npx wrangler d1 execute vctdle-results --remote --file accounts.sql
-- player is the id the account's results are saved under in results.sql. claimed turns to 1 once a browser's
-- own id has been taken over. board: 0 is Anonymous on the leaderboard, 1 shows the name, -1 was removed by us and stays off.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  player TEXT NOT NULL UNIQUE,
  claimed INTEGER NOT NULL DEFAULT 0,
  name TEXT COLLATE NOCASE, -- several accounts can have the same one
  board INTEGER NOT NULL DEFAULT 0 CHECK (board IN (-1, 0, 1)),
  picture TEXT, -- an agent in intel.js
  banner TEXT, -- a map in intel.js
  created TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Finds the ones we removed without reading every account.
CREATE INDEX IF NOT EXISTS accounts_removed ON accounts (player) WHERE board = -1;

-- Players without an account who never get a rank or a place. joined is a browser whose results moved to an account, so
-- that one person doesn't hold two places. removed is someone we removed from the leaderboard who deleted their account.
CREATE TABLE IF NOT EXISTS left_out (
  player TEXT PRIMARY KEY,
  why TEXT NOT NULL CHECK (why IN ('joined', 'removed'))
) WITHOUT ROWID;

-- The Discord and Google users that can sign in to an account. subject is the id the provider gives them.
CREATE TABLE IF NOT EXISTS identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  account TEXT NOT NULL,
  PRIMARY KEY (provider, subject)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS identities_account ON identities (account);

-- id is a hash of the cookie, so reading this table doesn't let anyone sign in. expires is in Unix seconds.
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  expires INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions (expires);

-- Each account's saved game per puzzle, as the browser saves it.
CREATE TABLE IF NOT EXISTS account_games (
  account TEXT NOT NULL,
  puzzle INTEGER NOT NULL,
  game TEXT NOT NULL CHECK (json_valid(game)),
  PRIMARY KEY (account, puzzle)
) WITHOUT ROWID;

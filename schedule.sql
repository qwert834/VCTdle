-- Append-only snapshots. An empty table uses the dates bundled with the Worker.
CREATE TABLE IF NOT EXISTS schedule_history (
  revision INTEGER PRIMARY KEY,
  saved TEXT NOT NULL DEFAULT (datetime('now')),
  editor TEXT NOT NULL,
  assignments TEXT NOT NULL CHECK (json_valid(assignments))
);

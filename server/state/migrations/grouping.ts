import { type Migration } from "./run.ts";

export const GROUPING: Migration = {
  name: "issues that people merge and split",
  up: (db) =>
    db.exec(`
-- An event keeps the fingerprint it came with. What people merged is written here, so taking it back loses nothing.
CREATE TABLE issue_parts (
  part TEXT PRIMARY KEY,
  issue TEXT NOT NULL,
  project_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  -- The issue as it was before, and when the one it went into had begun.
  was TEXT NOT NULL,
  began INTEGER NOT NULL,
  -- What came since.
  events INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER,
  by TEXT NOT NULL,
  at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX issue_parts_of ON issue_parts (issue);
-- Errors with this fingerprint that say this go into an issue of their own.
CREATE TABLE issue_splits (
  part TEXT NOT NULL,
  says TEXT NOT NULL,
  issue TEXT NOT NULL,
  project_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  by TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (part, says)
) WITHOUT ROWID;
`),
};

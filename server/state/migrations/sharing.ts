import { type Migration } from "./run.ts";

/** Nothing was shared before this. Who is in a copy is read from the copy itself, so no list can be wrong about it. */
export const SHARED_COPIES: Migration<unknown> = {
  name: "what a shared copy shows, and to whom",
  up: (db) =>
    db.exec(`
DROP TABLE snapshot_people;
DROP TABLE snapshots;
CREATE TABLE snapshots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'default',
  environment TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  -- What was asked, as JSON, so someone who may read it live finds it again.
  query TEXT NOT NULL,
  from_at INTEGER NOT NULL,
  to_at INTEGER NOT NULL,
  -- 'team': whoever may read this project and environment. 'anyone': whoever has the link.
  audience TEXT NOT NULL CHECK (audience IN ('team', 'anyone')),
  shows_people INTEGER NOT NULL CHECK (shows_people = 0 OR audience = 'team'),
  bytes INTEGER NOT NULL,
  owner TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX snapshots_project ON snapshots(project_id, created_at);
CREATE INDEX snapshots_end ON snapshots(expires_at);
`),
};

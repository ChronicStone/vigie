import { type Migration } from "./run.ts";

/** A key that a page holds: the sites that may use it, how many requests a minute, and the one service it speaks for. */
export const BROWSER_KEYS: Migration<unknown> = {
  name: "keys for browser apps",
  up: (db) => db.exec("ALTER TABLE token ADD COLUMN browser TEXT CHECK (browser IS NULL OR json_type(browser) = 'object')"),
};

/**
 * The first shape of these tables was never written to. A marker can be a migration or a campaign too, and a heartbeat
 * follows a clock as well as an interval, says when it is next expected, and keeps its runs.
 */
export const MARKERS_AND_HEARTBEATS: Migration<unknown> = {
  name: "markers and heartbeats, as they are used",
  up: (db) =>
    db.exec(`
DROP TABLE markers;
CREATE TABLE markers (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'default',
  environment TEXT,
  service TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('deploy', 'release', 'migration', 'campaign', 'incident', 'config', 'note')),
  title TEXT NOT NULL,
  detail TEXT,
  url TEXT,
  at INTEGER NOT NULL,
  until INTEGER CHECK (until >= at),
  version TEXT,
  commit_sha TEXT,
  branch TEXT,
  author TEXT,
  source TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX markers_at ON markers(project_id, at);
-- Where a release came from: its commit, branch, author and the run of the CI, as JSON.
ALTER TABLE deployments ADD COLUMN made_by TEXT NOT NULL DEFAULT '{}';

DROP TABLE heartbeat_pings;
DROP TABLE heartbeats;
CREATE TABLE heartbeats (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'default',
  environment TEXT NOT NULL,
  name TEXT NOT NULL,
  -- Without one it is only heard through a Sentry SDK.
  token_hash TEXT UNIQUE,
  -- When it runs: every so many seconds, or by a clock. Neither: only its failures are known.
  every_seconds INTEGER CHECK (every_seconds >= 60),
  cron TEXT,
  timezone TEXT,
  grace_seconds INTEGER NOT NULL CHECK (grace_seconds >= 0),
  -- A run that takes longer than this is stuck.
  most_seconds INTEGER CHECK (most_seconds > 0),
  paused INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'up', 'late', 'failed')),
  since INTEGER,
  last_ping INTEGER,
  expected_at INTEGER,
  alert_id TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (project_id, environment, name),
  CHECK (every_seconds IS NULL OR cron IS NULL)
);
CREATE TABLE heartbeat_runs (
  id INTEGER PRIMARY KEY,
  heartbeat_id TEXT NOT NULL REFERENCES heartbeats(id) ON DELETE CASCADE,
  -- As the job names it, when it does.
  run TEXT,
  at INTEGER NOT NULL,
  ended INTEGER,
  outcome TEXT NOT NULL CHECK (outcome IN ('running', 'ok', 'failed', 'missed', 'stuck'))
);
CREATE INDEX heartbeat_runs_at ON heartbeat_runs(heartbeat_id, at);
`),
};

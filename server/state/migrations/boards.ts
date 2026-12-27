import { type Migration } from "./run.ts";

/** Every save of a dashboard stays, so that one can go back, and what is not saved yet is kept apart for whoever makes it. */
export const DRAFTS: Migration<unknown> = {
  name: "dashboards: their versions, and drafts",
  up: (db) =>
    db.exec(`
ALTER TABLE dashboards ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
CREATE TABLE dashboard_version (
  dashboard_id TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  at INTEGER NOT NULL,
  by TEXT NOT NULL,
  -- The agents whose work is in it.
  agents TEXT NOT NULL DEFAULT '[]',
  name TEXT NOT NULL,
  definition TEXT NOT NULL,
  PRIMARY KEY (dashboard_id, version)
) WITHOUT ROWID;
INSERT INTO dashboard_version (dashboard_id, project_id, version, at, by, name, definition)
  SELECT id, project_id, 1, updated_at, COALESCE(json_extract(definition, '$.by'), ''), name, definition FROM dashboards;

-- One for each person and dashboard. An agent works in the draft of the person it works for.
CREATE TABLE dashboard_draft (
  dashboard_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  owner TEXT NOT NULL,
  -- The version it was begun on. 0: the dashboard is not saved yet, and this is its name.
  base INTEGER NOT NULL,
  name TEXT NOT NULL,
  at INTEGER NOT NULL,
  steps TEXT NOT NULL,
  PRIMARY KEY (dashboard_id, owner)
) WITHOUT ROWID;
`),
};

/** A question with a name, made on screen. */
export const MADE_METRICS: Migration<unknown> = {
  name: "metrics made on screen",
  up: (db) =>
    db.exec(`
CREATE TABLE made_metric (
  project_id TEXT NOT NULL,
  -- "slow-checkout": a question names it "made:slow-checkout".
  id TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT,
  ask TEXT NOT NULL,
  by TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (project_id, id)
) WITHOUT ROWID;
`),
};

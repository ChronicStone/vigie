import { type Migration } from "./run.ts";

/** What each project defines in code. Every version stays, so going back is applying an older one. */
export const DEFINITIONS: Migration = {
  name: "definitions, version by version",
  up: (db) =>
    db.exec(`
CREATE TABLE definitions (
  project_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  at INTEGER NOT NULL,
  by TEXT NOT NULL,
  -- The commit it came from, or what somebody wrote about it.
  note TEXT NOT NULL DEFAULT '',
  manifest TEXT NOT NULL,
  -- Where each one is written: "monitors/late" is at "vigie/shop.ts:24".
  places TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (project_id, version)
) WITHOUT ROWID;
`),
};
/** Several apps of one project apply their own. Those applied before are of the main part. */
export const PARTS: Migration = {
  name: "definitions, app by app",
  up: (db) => db.exec(`
-- "monitors/late" is of ["api"]. What is not in it is of "main".
ALTER TABLE definitions ADD COLUMN owners TEXT NOT NULL DEFAULT '{}';
`),
};
/** What the apps say of themselves when they start, and what people call things on the screen. */
export const TOLD: Migration = {
  name: "what apps tell, and the words of people",
  up: (db) => db.exec(`
-- What was applied is an AppJson from now on. A version from before stays readable, and is not applied again.
ALTER TABLE definitions ADD COLUMN app TEXT;
CREATE TABLE told (
  project_id TEXT NOT NULL,
  -- "event:checkout.paid"
  key TEXT NOT NULL,
  service TEXT NOT NULL,
  release TEXT NOT NULL,
  -- The last day it was told. What nobody tells any more for 90 days is forgotten.
  at INTEGER NOT NULL,
  told TEXT NOT NULL,
  PRIMARY KEY (project_id, key)
) WITHOUT ROWID;
-- The values of the contexts of each service.
CREATE TABLE told_around (project_id TEXT NOT NULL, service TEXT NOT NULL, at INTEGER NOT NULL, fields TEXT NOT NULL, PRIMARY KEY (project_id, service)) WITHOUT ROWID;
CREATE TABLE thing_words (
  project_id TEXT NOT NULL,
  key TEXT NOT NULL,
  label TEXT,
  description TEXT,
  by TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (project_id, key)
) WITHOUT ROWID;
-- The values of each choice, in the order they were first met: the place of one is its colour, for ever.
CREATE TABLE thing_values (project_id TEXT NOT NULL, key TEXT NOT NULL, field TEXT NOT NULL, met TEXT NOT NULL, PRIMARY KEY (project_id, key, field)) WITHOUT ROWID;
-- The flows whose steps are written down as events arrive, and the first day that is. "flow:order#4f2a"
CREATE TABLE flow_kept (name TEXT PRIMARY KEY, since INTEGER NOT NULL, whole INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
-- One more each time any of these changes, so that what was read of them is read again.
CREATE TABLE things_version (project_id TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;
`),
};
/** The days of a flow that were worked out, and how many lines they were made of: more came since when that is no longer so. */
export const FLOWS_BY_DAY: Migration = {
  name: "the days of flows that are over",
  up: (db) => db.exec("CREATE TABLE flow_day (name TEXT NOT NULL, day INTEGER NOT NULL, lines INTEGER NOT NULL, PRIMARY KEY (name, day)) WITHOUT ROWID"),
};

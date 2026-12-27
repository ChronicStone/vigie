import { config } from "../../config.ts";
import { type Migration } from "./run.ts";

const KEPT = 90 * 86_400_000;

export const HAPPENINGS: Migration = {
  name: "what happened, when, and how bad it was",
  up(db) {
    db.exec(`
-- Moments, not states: an issue says how it is now, and forgets that it came back twice.
CREATE TABLE happening (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  -- issue.new, issue.came_back, alert.fired or alert.worse.
  kind TEXT NOT NULL,
  -- The fingerprint of the issue, or the id of the alert. An issue may be merged into another later: issueOf() says which.
  about TEXT NOT NULL,
  at INTEGER NOT NULL,
  -- Since when whoever is told of it can read the events it is about. Null: they are on their way to the store.
  readable_at INTEGER,
  -- What an alert measured then. Null for an issue. From before this table, it is known only for what still fires: its worst so far.
  value REAL,
  -- The alert was asked to stay quiet then.
  quiet INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX happening_at ON happening(project_id, at);
CREATE INDEX happening_about ON happening(about, id);
CREATE INDEX happening_waiting ON happening(id) WHERE readable_at IS NULL;
`);
    // The past that is still known. When an issue came back is not: only that it did.
    const since = Date.now() - KEPT;
    db.query(`INSERT INTO happening (project_id, environment, kind, about, at, readable_at)
      SELECT project_id, environment, 'issue.new', fingerprint, first_seen, first_seen FROM issues WHERE first_seen >= ? AND muted_by IS NULL AND name != 'Too many kinds of errors' ORDER BY first_seen`).run(since);
    db.query(`INSERT INTO happening (project_id, environment, kind, about, at, readable_at, value)
      SELECT a.project_id, ?, 'alert.fired', a.id, i.started, i.started, iif(i.ended IS NULL, i.peak, NULL) FROM incidents i JOIN alerts a ON a.id = i.alert_id WHERE i.started >= ? ORDER BY i.started`).run(config.alertEnvironment, since);
  },
};

import { type Migration } from "./run.ts";

/** What someone said about a problem, an alert or a process. A row is never changed, except to say it was undone. */
export const VERDICTS: Migration = {
  name: "verdicts",
  up: (db) =>
    db.exec(`
CREATE TABLE verdicts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('problem', 'alert', 'process')),
  target TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('expected', 'watch', 'ticket', 'fixed')),
  note TEXT NOT NULL,
  until INTEGER,
  -- How often it happened each day when this was said. An expected problem that grows is news again.
  usual REAL NOT NULL DEFAULT 0,
  -- What undoing it puts back.
  before TEXT,
  author_type TEXT NOT NULL CHECK (author_type IN ('person', 'agent', 'service')),
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  on_behalf_of TEXT,
  at INTEGER NOT NULL,
  undone_at INTEGER,
  undone_by TEXT
);
CREATE INDEX verdicts_target ON verdicts(project_id, environment, kind, target, at);
`),
};

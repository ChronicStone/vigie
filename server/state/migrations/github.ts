import { type Migration } from "./run.ts";

/** What Vigie says on pull requests. Nothing leaves before someone chooses a repository. */
export const GITHUB: Migration<unknown> = {
  name: "GitHub: the App, a repository for each project, and what was said there",
  up: (db) =>
    db.exec(`
-- One App for this Vigie, made by GitHub when someone connects it. Its key is sealed with the server's own secret.
CREATE TABLE github_app (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  app INTEGER NOT NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE github_project (
  project_id TEXT PRIMARY KEY,
  installation INTEGER NOT NULL,
  repository_id INTEGER NOT NULL,
  repository TEXT NOT NULL,
  private INTEGER NOT NULL,
  -- Say what a release changed; say when a fix holds; fail the check when something is worse.
  verdict INTEGER NOT NULL DEFAULT 1,
  proof INTEGER NOT NULL DEFAULT 1,
  block INTEGER NOT NULL DEFAULT 0,
  connected_by TEXT NOT NULL,
  connected_at INTEGER NOT NULL,
  problem TEXT,
  problem_at INTEGER
);
-- 'waiting': its hour is not over. 'done': everything was said, or it was already out when GitHub was connected.
CREATE TABLE github_release (
  project_id TEXT NOT NULL,
  version TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting', 'done')),
  worse INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  PRIMARY KEY (project_id, version)
);
CREATE TABLE github_pull (
  project_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  version TEXT NOT NULL,
  head TEXT NOT NULL,
  check_id INTEGER,
  comment_id INTEGER,
  -- What a release changed, and the whole comment as it was last sent.
  verdict TEXT NOT NULL DEFAULT '',
  comment TEXT NOT NULL DEFAULT '',
  said_at INTEGER,
  PRIMARY KEY (project_id, number)
);
CREATE INDEX github_pull_version ON github_pull(project_id, version);
-- An issue that a pull request says it fixes, and whether it did.
CREATE TABLE github_fix (
  project_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  issue TEXT NOT NULL,
  released_at INTEGER NOT NULL,
  version TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'holds', 'came back')),
  says TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (project_id, number, issue)
);
`),
};

/** Nothing had been said yet: it came the same night as the step before it. */
export const GITHUB_RELEASES: Migration<unknown> = {
  name: "GitHub: one check for each release that carries a pull request, and its one comment",
  up: (db) =>
    db.exec(`
DROP TABLE github_pull;
DROP TABLE IF EXISTS github_comment;
-- A pull request goes out once for each service that is released on its own, and each has its check.
CREATE TABLE github_pull (
  project_id TEXT NOT NULL,
  version TEXT NOT NULL,
  number INTEGER NOT NULL,
  head TEXT NOT NULL,
  check_id INTEGER,
  -- What the comment says of this release, empty when there is nothing to say.
  verdict TEXT NOT NULL DEFAULT '',
  said_at INTEGER,
  PRIMARY KEY (project_id, version, number)
);
CREATE INDEX github_pull_number ON github_pull(project_id, number);
-- The one comment of a pull request, as it was last sent.
CREATE TABLE github_comment (
  project_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  id INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (project_id, number)
);
`),
};

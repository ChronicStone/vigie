import { type Migration } from "./run.ts";

export const TRIGGERS: Migration = {
  name: "triggers, agents that start by themselves, and what they did",
  up: (db) =>
    db.exec(`
-- An agent is a channel that is started instead of told. What it signs in with, as a hash: it opens nothing unless a session is open.
ALTER TABLE channels ADD COLUMN key_hash TEXT;
-- What it is told, for a program that does not keep that itself.
ALTER TABLE channels ADD COLUMN prompt TEXT;
-- When it last answered. Null: never, so nobody knows that it works.
ALTER TABLE channels ADD COLUMN heard_at INTEGER;
CREATE UNIQUE INDEX channels_key ON channels(key_hash) WHERE key_hash IS NOT NULL;

-- When this happens, and only then, tell a channel or start an agent. What one alert tells is in the alert itself.
CREATE TABLE triggers (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  -- A kind of happening.
  at_moment TEXT NOT NULL,
  only_if TEXT NOT NULL DEFAULT '{}' CHECK (json_type(only_if) = 'object'),
  -- The names of channels. Null: every channel of people.
  tells TEXT CHECK (tells IS NULL OR json_type(tells) = 'array'),
  -- Both only for an agent.
  limits TEXT,
  rights TEXT,
  -- The person an agent acts for: it never has more rights than they have now.
  acts_for TEXT,
  is_on INTEGER NOT NULL DEFAULT 1,
  -- What happened before is not its business.
  since INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, id)
) WITHOUT ROWID;

ALTER TABLE happening ADD COLUMN release TEXT;
-- Null: some trigger may still have to do with it.
ALTER TABLE happening ADD COLUMN settled_at INTEGER;
UPDATE happening SET settled_at = at;
CREATE INDEX happening_open ON happening(id) WHERE settled_at IS NULL;
-- Each trigger looks at each happening once. held: why it did not start.
CREATE TABLE trigger_look (
  trigger_id TEXT NOT NULL,
  happening_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  held TEXT,
  PRIMARY KEY (happening_id, trigger_id)
) WITHOUT ROWID;

CREATE TABLE agent_session (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  -- Null: a person asked, or it is a test.
  trigger_id TEXT,
  happening_id INTEGER,
  kind TEXT NOT NULL,
  -- "issue" or "alert" and its id. A test is about nothing.
  about_kind TEXT NOT NULL,
  about TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  acts_for TEXT NOT NULL,
  rights TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  -- On its way: how often it was sent, when again, what was answered.
  tries INTEGER NOT NULL DEFAULT 0,
  next_try INTEGER,
  refused TEXT,
  sent_at INTEGER,
  -- Its first and last call. Its key works from the first one, for a time.
  heard_at INTEGER,
  last_at INTEGER,
  ended_at INTEGER,
  -- The last word of it: working, tested, fix, no cause, no fix, needs you.
  state TEXT,
  says TEXT,
  pull INTEGER,
  pull_url TEXT,
  thread_url TEXT,
  file TEXT,
  diff TEXT
);
CREATE INDEX agent_session_about ON agent_session(about, created_at);
CREATE INDEX agent_session_at ON agent_session(project_id, created_at);
CREATE INDEX agent_session_channel ON agent_session(channel_id, created_at);
CREATE TABLE agent_report (
  session_id TEXT NOT NULL REFERENCES agent_session(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  state TEXT NOT NULL,
  says TEXT NOT NULL DEFAULT ''
);
CREATE INDEX agent_report_session ON agent_report(session_id, at);

-- An approval that a session asked for. Whoever may do it says yes, and Vigie does it, now or once the issue is fixed.
ALTER TABLE approval ADD COLUMN session_id TEXT;
ALTER TABLE approval ADD COLUMN after_issue TEXT;
ALTER TABLE approval ADD COLUMN decided_by TEXT;
-- The one that went first, to see that it works.
ALTER TABLE approval ADD COLUMN tried TEXT;
ALTER TABLE approval ADD COLUMN outcome TEXT;
CREATE INDEX approval_session ON approval(session_id) WHERE session_id IS NOT NULL;
`),
};

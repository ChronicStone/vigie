import { type Migration } from "./run.ts";

export const OUTBOX: Migration = {
  name: "messages until every channel has them",
  up: (db) =>
    db.exec(`
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL,
  -- The alerts it is about, and the channels it was meant for. No channel: all of them.
  alerts TEXT NOT NULL DEFAULT '[]',
  only_to TEXT NOT NULL DEFAULT '[]',
  notice TEXT NOT NULL,
  reached TEXT NOT NULL DEFAULT '[]',
  -- What each of the others answered.
  refused TEXT NOT NULL DEFAULT '{}',
  created INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  next_try INTEGER NOT NULL
);
-- Since when an alert cannot be checked, and whether people know.
ALTER TABLE alerts ADD COLUMN unchecked_since INTEGER;
ALTER TABLE alerts ADD COLUMN unchecked_told INTEGER NOT NULL DEFAULT 0;
`),
};

export const SENT: Migration = {
  name: "what each channel was sent",
  up: (db) =>
    db.exec(`
CREATE TABLE channel_message (
  at INTEGER NOT NULL,
  project_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  -- What it answered instead of taking it. Null: it has it.
  error TEXT
);
CREATE INDEX channel_message_at ON channel_message(project_id, channel, at);
`),
};

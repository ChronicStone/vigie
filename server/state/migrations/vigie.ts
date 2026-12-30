import { HEARING } from "./hearing.ts";
import { DRAFTS, MADE_METRICS } from "./boards.ts";
import { SEALED_CHANNELS } from "./channels.ts";
import { GITHUB, GITHUB_RELEASES } from "./github.ts";
import { MARKERS_AND_HEARTBEATS } from "./sending.ts";
import { SHARED_COPIES } from "./sharing.ts";
import { type Database } from "bun:sqlite";
import { DEFAULT_PROJECT } from "../../access/store.ts";
import { OUTBOX, SENT } from "./outbox.ts";
import { GROUPING } from "./grouping.ts";
import { HAPPENINGS } from "./happenings.ts";
import { type Migration } from "./run.ts";
import { TRIGGERS } from "./triggers.ts";
import { DEFINITIONS, FLOWS_BY_DAY, PARTS, TOLD } from "./definitions.ts";
import { STANDS } from "./stands.ts";
import { VERDICTS } from "./verdicts.ts";

/** The tables as V1 made them. */
const V1_TABLES = `
CREATE TABLE IF NOT EXISTS issues (
  fingerprint TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  message TEXT NOT NULL,
  service TEXT NOT NULL,
  environment TEXT NOT NULL,
  entry TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  priority TEXT NOT NULL DEFAULT 'medium',
  assignee TEXT,
  regressed INTEGER NOT NULL DEFAULT 0,
  regressed_in TEXT,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  events INTEGER NOT NULL DEFAULT 0,
  archived_until INTEGER,
  why TEXT,
  fix TEXT,
  link TEXT,
  stack TEXT
);
CREATE INDEX IF NOT EXISTS issues_status ON issues(status, last_seen);
CREATE TABLE IF NOT EXISTS issue_activity (
  id INTEGER PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  at INTEGER NOT NULL,
  actor TEXT,
  action TEXT NOT NULL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  family TEXT NOT NULL,
  rule TEXT NOT NULL,
  managed_in TEXT NOT NULL DEFAULT 'app',
  paused INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'ok',
  value REAL,
  since INTEGER,
  last_fired INTEGER,
  last_checked INTEGER,
  error TEXT
);
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY,
  alert_id TEXT NOT NULL,
  started INTEGER NOT NULL,
  ended INTEGER,
  peak REAL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  target TEXT NOT NULL,
  secret TEXT,
  is_default INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS dashboards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  definition TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS saved_views (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  scope TEXT NOT NULL,
  filter TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'read',
  environment TEXT,
  owner TEXT,
  created_at INTEGER NOT NULL,
  last_used INTEGER,
  revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  through TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  ip TEXT
);
CREATE TABLE IF NOT EXISTS deployments (
  id INTEGER PRIMARY KEY,
  service TEXT NOT NULL,
  environment TEXT NOT NULL,
  version TEXT NOT NULL,
  at INTEGER NOT NULL,
  declared_by TEXT,
  UNIQUE(service, environment, version)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  href TEXT,
  read_at INTEGER,
  dedupe TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS bulk_actions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  reason TEXT,
  filter TEXT NOT NULL,
  eligible TEXT NOT NULL,
  excluded INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  note TEXT
);
CREATE TABLE IF NOT EXISTS production_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  definition TEXT NOT NULL,
  created_by TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mute_rules (
  id TEXT PRIMARY KEY,
  pattern TEXT NOT NULL,
  service TEXT,
  environment TEXT,
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS monitors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  expect INTEGER,
  managed_in TEXT NOT NULL DEFAULT 'app',
  paused INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'unknown',
  since INTEGER,
  fails INTEGER NOT NULL DEFAULT 0,
  last_checked INTEGER,
  last_error TEXT
);
CREATE TABLE IF NOT EXISTS monitor_checks (
  monitor_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  status INTEGER,
  ms INTEGER,
  PRIMARY KEY (monitor_id, at)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS status_incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  impact TEXT NOT NULL DEFAULT 'major',
  monitors TEXT NOT NULL DEFAULT '[]',
  started INTEGER NOT NULL,
  resolved INTEGER,
  outage_id INTEGER
);
CREATE TABLE IF NOT EXISTS status_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id INTEGER NOT NULL,
  state TEXT NOT NULL,
  message TEXT NOT NULL,
  at INTEGER NOT NULL,
  author TEXT
);
CREATE INDEX IF NOT EXISTS status_updates_incident ON status_updates (incident_id, at);
CREATE TABLE IF NOT EXISTS monitor_outages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  monitor_id TEXT NOT NULL,
  started INTEGER NOT NULL,
  ended INTEGER,
  error TEXT
);
`;

/** Columns V1 added after its first release, so an older file has none of them. */
const V1_LATER = {
  alerts: ["quiet_pending INTEGER NOT NULL DEFAULT 0"],
  incidents: ["headline TEXT", "recovered TEXT", "notified INTEGER NOT NULL DEFAULT 0"],
  issues: ["resolved_at INTEGER", "linear_url TEXT", "muted_by TEXT"],
};

function addMissingColumns(db: Database, columns: Record<string, string[]>) {
  for (const [table, definitions] of Object.entries(columns)) {
    const there = db.query<{ name: string }, [string]>("SELECT name FROM pragma_table_info(?)").all(table).map(({ name }) => name);
    for (const definition of definitions) if (!there.includes(definition.split(" ")[0]!)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  }
}

const RECORDS = `
CREATE TABLE audit_event (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('person', 'service', 'agent', 'system', 'unknown')),
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  on_behalf_of TEXT,
  door TEXT NOT NULL,
  action TEXT NOT NULL,
  permission TEXT,
  project_id TEXT,
  environment TEXT,
  target_type TEXT,
  target_id TEXT,
  target_name TEXT,
  changes TEXT,
  result TEXT NOT NULL DEFAULT 'done' CHECK (result IN ('done', 'refused', 'failed')),
  reason TEXT,
  ip TEXT,
  user_agent TEXT,
  request_id TEXT
);
CREATE INDEX audit_event_at ON audit_event(at);
CREATE INDEX audit_event_actor ON audit_event(actor_id, at);

-- V1 kept only a name, which says nothing about who or what had it.
INSERT INTO audit_event (id, at, actor_type, actor_name, door, action, target_name, ip)
  SELECT id, at, 'unknown', actor, through, action, target, ip FROM audit;
DROP TABLE audit;
-- For the code that still reads V1's columns.
CREATE VIEW audit AS SELECT id, at, actor_name AS actor, door AS through, action, target_name AS target, ip FROM audit_event;

CREATE TABLE approval (
  id TEXT PRIMARY KEY,
  agent_grant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  arguments TEXT NOT NULL,
  digest TEXT NOT NULL,
  project_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'refused', 'used', 'expired')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER,
  used_at INTEGER
);
CREATE INDEX approval_user ON approval(user_id, status);

CREATE TABLE agent_call (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  agent_grant_id TEXT,
  token_id TEXT,
  tool TEXT NOT NULL,
  permission TEXT NOT NULL,
  project_id TEXT,
  environment TEXT,
  arguments TEXT,
  result TEXT NOT NULL CHECK (result IN ('done', 'refused', 'failed')),
  characters INTEGER,
  truncated INTEGER NOT NULL DEFAULT 0,
  ms INTEGER,
  CHECK (agent_grant_id IS NULL OR token_id IS NULL)
);
CREATE INDEX agent_call_grant ON agent_call(agent_grant_id, at);
CREATE INDEX agent_call_token ON agent_call(token_id, at);
`;

/** Tables whose rows belong to a project. The others hang from one of these, or are about the server itself. */
const OF_A_PROJECT = ["issues", "alerts", "channels", "dashboards", "saved_views", "inbox", "bulk_actions", "production_rules", "mute_rules", "monitors", "status_incidents"];

const PROJECT_ID = `project_id TEXT NOT NULL DEFAULT '${DEFAULT_PROJECT}'`;

const PROJECTS = `
${OF_A_PROJECT.map((table) => `ALTER TABLE ${table} ADD COLUMN ${PROJECT_ID};`).join("\n")}

-- Two projects may each release version 1 of a service called "api".
ALTER TABLE deployments RENAME TO deployments_v1;
CREATE TABLE deployments (
  id INTEGER PRIMARY KEY,
  ${PROJECT_ID},
  service TEXT NOT NULL,
  environment TEXT NOT NULL,
  version TEXT NOT NULL,
  at INTEGER NOT NULL,
  declared_by TEXT,
  UNIQUE (project_id, service, environment, version)
);
INSERT INTO deployments (id, service, environment, version, at, declared_by)
  SELECT id, service, environment, version, at, declared_by FROM deployments_v1;
DROP TABLE deployments_v1;

-- A moment or a range worth seeing on every chart. Releases stay in deployments, and charts show both.
CREATE TABLE markers (
  id TEXT PRIMARY KEY,
  ${PROJECT_ID},
  environment TEXT,
  service TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('deploy', 'release', 'incident', 'config', 'note')),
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

-- An address a job calls each time it runs. Silence past the grace period means it did not.
CREATE TABLE heartbeats (
  id TEXT PRIMARY KEY,
  ${PROJECT_ID},
  environment TEXT NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  period_seconds INTEGER NOT NULL CHECK (period_seconds > 0),
  grace_seconds INTEGER NOT NULL CHECK (grace_seconds >= 0),
  paused INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'up', 'late', 'failed')),
  since INTEGER,
  last_ping INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE heartbeat_pings (
  heartbeat_id TEXT NOT NULL REFERENCES heartbeats(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  PRIMARY KEY (heartbeat_id, at)
) WITHOUT ROWID;

-- What a query showed at one moment, kept in a file after the telemetry is gone. So it always ends, and the
-- people in it are listed: a request to erase someone must find it.
CREATE TABLE snapshots (
  id TEXT PRIMARY KEY,
  ${PROJECT_ID},
  environment TEXT NOT NULL,
  title TEXT NOT NULL,
  query TEXT NOT NULL,
  from_at INTEGER NOT NULL,
  to_at INTEGER NOT NULL,
  file TEXT NOT NULL UNIQUE,
  bytes INTEGER NOT NULL,
  issue_fingerprint TEXT,
  incident_id INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX snapshots_issue ON snapshots(issue_fingerprint);
CREATE INDEX snapshots_end ON snapshots(expires_at);
CREATE TABLE snapshot_people (
  snapshot_id TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL,
  PRIMARY KEY (person_id, snapshot_id)
) WITHOUT ROWID;
`;

const INCIDENTS = `
ALTER TABLE incidents ADD COLUMN owner TEXT;
CREATE TABLE incident_activity (
  id INTEGER PRIMARY KEY,
  incident_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  note TEXT
);
CREATE INDEX incident_activity_incident ON incident_activity(incident_id, at);
CREATE INDEX incidents_alert ON incidents(alert_id, started);
-- Someone asked for silence until then. It still records.
ALTER TABLE alerts ADD COLUMN quiet_until INTEGER;
-- What a good answer is, beyond its status: under so many ms, with this text, a certificate valid for so many days.
ALTER TABLE monitors ADD COLUMN good TEXT NOT NULL DEFAULT '{}';
ALTER TABLE monitors ADD COLUMN found TEXT NOT NULL DEFAULT '{}';
`;

/** `vigie.db`: what people and Vigie decide about the telemetry. */
export const VIGIE_MIGRATIONS: readonly Migration[] = [
  {
    name: "V1",
    up(db) {
      db.exec(V1_TABLES);
      addMissingColumns(db, V1_LATER);
    },
  },
  { name: "audit, approvals and agent calls", up: (db) => db.exec(RECORDS) },
  { name: "projects, markers, heartbeats and snapshots", up: (db) => db.exec(PROJECTS) },
  { name: "the right an approval is about", up: (db) => db.exec("ALTER TABLE approval ADD COLUMN permission TEXT NOT NULL DEFAULT ''; CREATE INDEX approval_agent ON approval(agent_grant_id, digest)") },
  VERDICTS,
  { name: "who has an incident, and what a check must find", up: (db) => db.exec(INCIDENTS) },
  DEFINITIONS,
  MARKERS_AND_HEARTBEATS,
  OUTBOX,
  SHARED_COPIES,
  GROUPING,
  SENT,
  GITHUB,
  GITHUB_RELEASES,
  SEALED_CHANNELS,
  PARTS,
  STANDS,
  HAPPENINGS,
  TRIGGERS,
  DRAFTS,
  MADE_METRICS,
  TOLD,
  {
    name: "what a check saw, and which alerts a message was about",
    up: (db) => db.exec("ALTER TABLE alerts ADD COLUMN seen TEXT; ALTER TABLE channel_message ADD COLUMN alerts TEXT"),
  },
  FLOWS_BY_DAY,
  HEARING,
  {
    name: "which saved addresses may reach a private network",
    up(db) {
      db.exec(`
        ALTER TABLE monitors ADD COLUMN allow_private INTEGER NOT NULL DEFAULT 0;
        UPDATE monitors SET allow_private = 1;
        ALTER TABLE channels ADD COLUMN allow_private INTEGER NOT NULL DEFAULT 0;
        UPDATE channels SET allow_private = 1;
        ALTER TABLE definitions ADD COLUMN private_urls TEXT;
      `);
    },
  },
  { name: "which happenings a page said", up: (db) => db.exec("ALTER TABLE happening ADD COLUMN of_page INTEGER NOT NULL DEFAULT 0") },
  // Null: before 2.4, whose flows counted a run that will be tried again as a step that is done.
  { name: "which Vigie applied each version of the definitions", up: (db) => db.exec("ALTER TABLE definitions ADD COLUMN vigie TEXT") },
];

import { takeOverInvitations, takeOverV1, type V1Server } from "../../access/v1.ts";
import { type Migration } from "./run.ts";
import { BROWSER_KEYS } from "./sending.ts";

const INVITATIONS = `
CREATE TABLE IF NOT EXISTS invite (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  invited_by TEXT NOT NULL,
  at INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  used_at INTEGER
);
`;

/** In the lists of projects and environments below, NULL means all of them, those created later included. */
const ACCESS = `
CREATE TABLE org (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  policy TEXT NOT NULL CHECK (json_type(policy) = 'object'),
  created_at INTEGER NOT NULL
);
CREATE TABLE project (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES org(id),
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  data_key TEXT NOT NULL UNIQUE,
  retention TEXT NOT NULL CHECK (json_type(retention) = 'object'),
  agents TEXT NOT NULL DEFAULT 'read' CHECK (agents IN ('off', 'read', 'write')),
  created_at INTEGER NOT NULL,
  archived_at INTEGER,
  UNIQUE (org_id, slug)
);
CREATE TABLE environment (
  project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  protected INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL,
  seen_only INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, key)
) WITHOUT ROWID;

CREATE TABLE member (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  disabled_at INTEGER,
  disabled_by TEXT,
  managed_by TEXT,
  two_factor_due INTEGER
);
CREATE TABLE team (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES org(id),
  name TEXT NOT NULL,
  directory_group TEXT UNIQUE
);
CREATE TABLE team_member (
  team_id TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  PRIMARY KEY (team_id, user_id)
) WITHOUT ROWID;
CREATE INDEX team_member_user ON team_member(user_id);
CREATE TABLE service_account (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES org(id),
  name TEXT NOT NULL,
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  disabled_at INTEGER
);

CREATE TABLE role (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES org(id),
  level TEXT NOT NULL CHECK (level IN ('org', 'project')),
  name TEXT NOT NULL,
  says TEXT NOT NULL DEFAULT '',
  built_in INTEGER NOT NULL DEFAULT 0,
  permissions TEXT NOT NULL CHECK (json_type(permissions) = 'array')
);
CREATE TABLE access_grant (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES org(id),
  user_id TEXT REFERENCES user(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES team(id) ON DELETE CASCADE,
  service_account_id TEXT REFERENCES service_account(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES role(id),
  project_id TEXT REFERENCES project(id) ON DELETE CASCADE,
  environments TEXT CHECK (environments IS NULL OR json_type(environments) = 'array'),
  source TEXT NOT NULL CHECK (source IN ('manual', 'directory', 'file', 'v1')),
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  CHECK ((user_id IS NOT NULL) + (team_id IS NOT NULL) + (service_account_id IS NOT NULL) = 1)
);
CREATE INDEX access_grant_user ON access_grant(user_id);
CREATE INDEX access_grant_team ON access_grant(team_id);
CREATE INDEX access_grant_service ON access_grant(service_account_id);

CREATE TABLE token (
  id TEXT PRIMARY KEY,
  service_account_id TEXT NOT NULL REFERENCES service_account(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  permissions TEXT NOT NULL CHECK (json_type(permissions) = 'array'),
  project_id TEXT REFERENCES project(id) ON DELETE CASCADE,
  environments TEXT CHECK (environments IS NULL OR json_type(environments) = 'array'),
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  replaces TEXT REFERENCES token(id) ON DELETE SET NULL,
  last_used_at INTEGER,
  last_used_ip TEXT,
  revoked_at INTEGER
);
CREATE INDEX token_service ON token(service_account_id);
CREATE TABLE agent_grant (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  client_name TEXT,
  client_host TEXT,
  permissions TEXT NOT NULL CHECK (json_type(permissions) = 'array'),
  projects TEXT NOT NULL CHECK (json_type(projects) = 'array'),
  environments TEXT CHECK (environments IS NULL OR json_type(environments) = 'array'),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX agent_grant_user ON agent_grant(user_id);
`;

/** An invitation may give a role. Without one, the person gets an account that sees nothing until someone gives them access. */
const INVITED_WITH_ACCESS = `
ALTER TABLE invite RENAME TO invite_v1;
CREATE TABLE invite (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  role_id TEXT REFERENCES role(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES project(id) ON DELETE CASCADE,
  environments TEXT CHECK (environments IS NULL OR json_type(environments) = 'array'),
  invited_by TEXT NOT NULL,
  at INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  used_at INTEGER
);
`;

/** `proven_at` is the last time an owner came in through it. `company_match` says whose account an e-mail at the company is. */
const COMPANY = `
CREATE TABLE company_sign_in (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES org(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('oidc', 'saml')),
  domains TEXT NOT NULL CHECK (json_type(domains) = 'array'),
  settings TEXT CHECK (settings IS NULL OR json_type(settings) = 'object'),
  secret TEXT,
  newcomers TEXT NOT NULL CHECK (json_type(newcomers) = 'object'),
  second_factor INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 0,
  proven_at INTEGER,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE company_match (
  company_id TEXT NOT NULL REFERENCES company_sign_in(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  by TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (company_id, email)
) WITHOUT ROWID;
`;

/** One a company, the last. `id` is there while someone is on their way. */
const COMPANY_TRY = `
CREATE TABLE company_try (
  company_id TEXT PRIMARY KEY REFERENCES company_sign_in(id) ON DELETE CASCADE,
  id TEXT,
  at INTEGER,
  code TEXT,
  why TEXT,
  came_as TEXT
) WITHOUT ROWID;
`;

/** `auth.db`. better-auth makes its own tables before these run, because grants refer to its people. */
export const AUTH_MIGRATIONS: readonly Migration<V1Server>[] = [
  { name: "invitations", up: (db) => db.exec(INVITATIONS) },
  { name: "projects, roles, grants and tokens", up: (db) => db.exec(ACCESS) },
  { name: "what V1 had", up: takeOverV1 },
  {
    name: "invitations that give a role",
    up(db) {
      db.exec(INVITED_WITH_ACCESS);
      takeOverInvitations(db);
      db.exec("DROP TABLE invite_v1");
    },
  },
  { name: "company sign-in", up: (db) => db.exec(COMPANY) },
  BROWSER_KEYS,
  { name: "what came of trying a company sign-in", up: (db) => db.exec(COMPANY_TRY) },
  {
    name: "who may point Vigie at a private network",
    up(db) {
      db.exec(`
        ALTER TABLE token ADD COLUMN by_owner INTEGER NOT NULL DEFAULT 0;
        UPDATE token SET by_owner = 1 WHERE created_by IN ('cli', 'setup');
        ALTER TABLE company_sign_in ADD COLUMN allow_private INTEGER NOT NULL DEFAULT 0;
        UPDATE company_sign_in SET allow_private = 1;
      `);
    },
  },
  // Null: none. Otherwise the last names that are not in the list of its key: [{ "name", "given", "at" }].
  { name: "the names that pages asked for, and their key does not have", up: (db) => db.exec("ALTER TABLE token ADD COLUMN asked TEXT") },
];

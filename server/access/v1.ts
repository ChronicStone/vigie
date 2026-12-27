import { type Database } from "bun:sqlite";
import { can } from "./can.ts";
import { canBeHeldBy, organisationPermissions, projectPermissions, type OrganisationPermission, type ProjectPermission } from "./permissions.ts";
import { labelFor } from "./environment-words.ts";
import { OWNER, type Role } from "./roles.ts";
import { accessOfPerson, accessOfToken, addGrant, DEFAULT_PROJECT, ORG, owners, saveBuiltInRoles, saveRole, type OrgPolicy, type Retention } from "./store.ts";
import { type Access } from "./types.ts";

export type V1Token = { id: string; kind: "ingest" | "api" | "mcp" | "deploy"; name: string; hash: string; prefix: string; scope: string; environment: string | null; owner: string | null; created_at: number; last_used: number | null; revoked_at: number | null };
/** What the upgrade needs to know that `auth.db` does not hold. */
export type V1Server = { environments: { key: string; label: string; protected: boolean }[]; tokens: V1Token[] };

/** `names`: the environments V1 was set up with, then those its telemetry holds. `main` is the one to protect. */
export function describeV1(state: Database, { names, main }: { names: string[]; main: string | null }): V1Server {
  const tokens = state.query<V1Token, []>("SELECT id, kind, name, hash, prefix, scope, environment, owner, created_at, last_used, revoked_at FROM tokens ORDER BY created_at").all();
  const keys = new Set([...names, ...tokens.map((token) => token.environment)].filter((key): key is string => Boolean(key)));
  return { tokens, environments: [...keys].map((key) => ({ key, label: labelFor(key), protected: key === main })) };
}

/** V1's rights, as its screens and tools applied them. Exact on purpose: an upgrade gives nobody more, or less. */
const READS = ["telemetry:read", "ask:use", "personal-data:read", "sql:run"] as const satisfies ProjectPermission[];
const RESPONDS = ["issues:write", "alerts:write", "incidents:write", "dashboards:write", "releases:write"] as const satisfies ProjectPermission[];
const APP_DATA = ["app-data:read", "app-data:sql"] as const satisfies ProjectPermission[];

const serverStatus = { id: "v1-status", level: "org", name: "Server status (V1)", says: "Sees Vigie's own storage, as everyone did in V1", permissions: ["system:read"] } as const satisfies Role;
const viewer = { id: "v1-viewer", level: "project", name: "Viewer (V1)", says: "What a viewer could do in V1", permissions: READS } as const satisfies Role;
const operator = { id: "v1-operator", level: "project", name: "Operator (V1)", says: "What an operator could do in V1", permissions: [...READS, ...RESPONDS, "app-data:read"] } as const satisfies Role;
const admin = { id: "v1-admin", level: "project", name: "Admin (V1)", says: "What an admin could do in V1", permissions: [...READS, ...RESPONDS, ...APP_DATA, "channels:manage", "status-page:manage", "keys:manage"] } as const satisfies Role;
const serverAdmin = { id: "v1-server-admin", level: "org", name: "Server admin (V1)", says: "What an admin could do in V1 outside a project", permissions: ["system:read", "audit:read", "definitions:manage"] } as const satisfies Role;
/** Through MCP, any V1 token could read the application's database. */
const reader = { id: "v1-token", level: "project", name: "Reading token (V1)", says: "What a V1 token could do", permissions: [...READS, ...APP_DATA, "releases:write"] } as const satisfies Role;
const writer = { id: "v1-writing-token", level: "project", name: "Writing token (V1)", says: "What a V1 token with the write scope could do", permissions: [...READS, ...APP_DATA, ...RESPONDS] } as const satisfies Role;

const ROLES_OF_PEOPLE: Record<string, readonly Role[]> = { viewer: [viewer, serverStatus], operator: [operator, serverStatus], admin: [admin, serverAdmin] };
const SENDER = "sender";

const policy = (existing: boolean): OrgPolicy => ({ twoFactor: "optional", twoFactorGraceDays: 7, signIn: "any", sessionDays: 14, tokenMaxDays: 365, agents: existing ? "write" : "read", agentMaxDays: 90, auditDays: 400, sharing: existing ? "team" : "anyone", shareMaxDays: 90 });
const retention: Retention = { traces: 30, metrics: 30, logs: 90, summaries: 400 };

/** Makes the first organisation and project, and gives everyone V1 knew the rights they had. A new server has nobody yet. */
export function takeOverV1(db: Database, server: V1Server) {
  const people = peopleOf(db);
  const existing = people.length > 0 || server.tokens.length > 0;
  const now = Date.now();
  const rights = policy(existing);
  db.query("INSERT INTO org (id, name, policy, created_at) VALUES (?, 'Organisation', ?, ?)").run(ORG, JSON.stringify(rights), now);
  db.query("INSERT INTO project (id, org_id, slug, name, data_key, retention, agents, created_at) VALUES (?, ?, 'default', 'Default', '', ?, ?, ?)").run(DEFAULT_PROJECT, ORG, JSON.stringify(retention), rights.agents, now);
  for (const [position, environment] of server.environments.entries())
    db.query("INSERT INTO environment (project_id, key, label, protected, position) VALUES (?, ?, ?, ?, ?)").run(DEFAULT_PROJECT, environment.key, environment.label, environment.protected ? 1 : 0, position);

  saveBuiltInRoles(db);
  const give = (to: { user: string } | { service: string }, role: Role) => {
    saveRole(db, role);
    addGrant(db, { to, role: role.id, on: role.level === "org" ? undefined : { project: DEFAULT_PROJECT, environments: null }, source: "v1" });
  };
  for (const { id, role } of people) {
    db.query("INSERT INTO member (user_id) VALUES (?)").run(id);
    if (role === "owner") addGrant(db, { to: { user: id }, role: OWNER, source: "v1" });
    for (const v1Role of ROLES_OF_PEOPLE[role] ?? []) give({ user: id }, v1Role);
  }
  for (const token of server.tokens) {
    const role = token.kind === "ingest" ? null : roleOf(token);
    db.query("INSERT INTO service_account (id, org_id, name, note, created_by, created_at) VALUES (?, ?, ?, 'From V1', ?, ?)").run(token.id, ORG, token.name, token.owner, token.created_at);
    if (role) give({ service: token.id }, role);
    else addGrant(db, { to: { service: token.id }, role: SENDER, on: { project: DEFAULT_PROJECT, environments: null }, source: "v1" });
    // V1 stored an environment on every token and applied it to ingest keys only.
    const environments = token.kind === "ingest" && token.environment ? JSON.stringify([token.environment]) : null;
    db.query("INSERT INTO token (id, service_account_id, name, prefix, hash, permissions, project_id, environments, created_by, created_at, last_used_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(token.id, token.id, token.name, token.prefix, token.hash, JSON.stringify(role?.permissions ?? ["telemetry:send"]), DEFAULT_PROJECT, environments, token.owner, token.created_at, token.last_used, token.revoked_at);
  }

  const lost = differences(db, people, server.tokens);
  if (lost.length) throw new Error(`the upgrade would change what people can do.\n${lost.map((line) => `  - ${line}`).join("\n")}`);
}

/** V1 kept a person's role beside their name. A database made by this version has no such column, and nobody in it yet. */
const peopleOf = (db: Database) =>
  db.query("SELECT 1 FROM pragma_table_info('user') WHERE name = 'role'").get()
    ? db.query<{ id: string; role: string }, []>("SELECT id, ifnull(role, 'viewer') AS role FROM user").all()
    : [];

/** Invitations sent before the upgrade still open, with the role they promised. */
export function takeOverInvitations(db: Database) {
  const promised: Record<string, Role> = { viewer, operator, admin };
  const waiting = db.query<{ id: string; role: string }, []>("SELECT id, role FROM invite_v1").all();
  for (const { id, role: name } of waiting) {
    const role = promised[name];
    if (role) saveRole(db, role);
    db.query(
      `INSERT INTO invite (id, token_hash, email, role_id, project_id, invited_by, at, expires, used_at)
       SELECT id, token_hash, email, ?, ?, invited_by, at, expires, used_at FROM invite_v1 WHERE id = ?`,
    ).run(role?.id ?? (name === "owner" ? OWNER : null), role ? DEFAULT_PROJECT : null, id);
  }
}

const roleOf = (token: V1Token) => (token.scope === "write" ? writer : reader);

/** Asks the new check what each person and token may do, and lists every answer V1 would not have given. */
function differences(db: Database, people: { id: string; role: string }[], tokens: V1Token[]) {
  const found: string[] = [];
  if (people.length && !owners(db).length) found.push("nobody would own the server");
  for (const { id, role } of people) {
    const expected = role === "owner" ? everythingForPeople : new Set<string>((ROLES_OF_PEOPLE[role] ?? []).flatMap((v1Role) => v1Role.permissions));
    found.push(...compare(`account ${id} (${role})`, accessOfPerson(db, id), expected, undefined));
  }
  for (const token of tokens) {
    const access = accessOfToken(db, token.hash);
    if (Boolean(access) === Boolean(token.revoked_at)) found.push(`token ${token.name} would ${access ? "work again" : "stop working"}`);
    if (!access) continue;
    const ingest = token.kind === "ingest";
    found.push(...compare(`token ${token.name}`, access, new Set<string>(ingest ? ["telemetry:send"] : roleOf(token).permissions), (ingest && token.environment) || undefined));
  }
  return found;
}

const everythingForPeople = new Set<string>([...projectPermissions, ...organisationPermissions].filter((permission) => canBeHeldBy(permission, "person")));

function compare(who: string, access: Access, expected: ReadonlySet<string>, environment: string | undefined) {
  const project = (permission: ProjectPermission) => can(access, permission, { project: DEFAULT_PROJECT, environment });
  const organisation = (permission: OrganisationPermission) => can(access, permission);
  const now = new Set<string>([...projectPermissions.filter(project), ...organisationPermissions.filter(organisation)]);
  return [...now.symmetricDifference(expected)].map((permission) => `${who} would ${expected.has(permission) ? "lose" : "gain"} ${permission}`);
}

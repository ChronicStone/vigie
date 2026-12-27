import { type Database } from "bun:sqlite";
import { personAccess, serviceAccess } from "./can.ts";
import { isPermission } from "./permissions.ts";
import { BUILT_IN_ROLES, OWNER, type Role } from "./roles.ts";
import { type Allowance, type OfProject, type Scope } from "./types.ts";

/** A server has one organisation. Its id is stored everywhere, so several stay possible. */
export const ORG = "default";
/** The project everything from V1 belongs to. Its telemetry carries no project name. */
export const DEFAULT_PROJECT = "default";

/** By id, or by the short name in addresses. */
export const projectNamed = (db: Database, name: string) => db.query<OfProject & { archived: boolean }, [string, string]>("SELECT id, data_key AS dataKey, archived_at IS NOT NULL AS archived FROM project WHERE id = ? OR slug = ?").get(name, name);

/** Days kept. */
export type Retention = { traces: number; metrics: number; logs: number; summaries: number };
export type OrgPolicy = {
  twoFactor: "optional" | "admins" | "everyone";
  twoFactorGraceDays: number;
  signIn: "any" | "company-only";
  sessionDays: number;
  tokenMaxDays: number | null;
  agents: "off" | "read" | "write";
  agentMaxDays: number;
  auditDays: number;
  /** Who may be given a frozen copy of a page: nobody, people who may read it live, or also whoever has its link. */
  sharing: "off" | "team" | "anyone";
  /** The longest a shared copy lives. */
  shareMaxDays: number;
};

/** For a server whose rules were written before these existed: nobody there agreed to share with the outside. */
const SINCE: Pick<OrgPolicy, "sharing" | "shareMaxDays"> = { sharing: "team", shareMaxDays: 90 };
export const policyOf = (db: Database): OrgPolicy => ({ ...SINCE, ...(JSON.parse(db.query<{ policy: string }, [string]>("SELECT policy FROM org WHERE id = ?").get(ORG)!.policy) as Omit<OrgPolicy, keyof typeof SINCE>) });

type ScopeRow = { project: string | null; environments: string | null };
type RightsRow = ScopeRow & { permissions: string };
export type Holder = { user: string } | { team: string } | { service: string };
export type NewGrant = { to: Holder; role: string; on?: Scope; source: "manual" | "directory" | "file" | "v1"; by?: string; expires?: number };

export function saveRole(db: Database, role: Role, { builtIn = false } = {}) {
  db.query(
    `INSERT INTO role (id, org_id, level, name, says, built_in, permissions) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET level = excluded.level, name = excluded.name, says = excluded.says, permissions = excluded.permissions`,
  ).run(role.id, ORG, role.level, role.name, role.says, builtIn ? 1 : 0, JSON.stringify(role.permissions));
}

/** The roles a person can be given. A role from V1 stays on offer while someone has it. */
export const rolesForPeople = (db: Database) =>
  db
    .query<{ id: string; name: string; says: string; level: Role["level"] }, []>(
      `SELECT id, name, says, level FROM role r WHERE id != 'sender' AND (id NOT LIKE 'v1-%' OR EXISTS (SELECT 1 FROM access_grant WHERE role_id = r.id AND user_id IS NOT NULL))
       ORDER BY json_array_length(permissions) DESC, name`,
    )
    .all();

/** Rights that come with this version of Vigie, for the roles nobody can edit. */
export const saveBuiltInRoles = (db: Database) => db.transaction(() => BUILT_IN_ROLES.forEach((role) => saveRole(db, role, { builtIn: true })))();

export function addGrant(db: Database, grant: NewGrant) {
  const { to, on } = grant;
  const id = crypto.randomUUID();
  db.query(
    `INSERT INTO access_grant (id, org_id, user_id, team_id, service_account_id, role_id, project_id, environments, source, created_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, ORG, "user" in to ? to.user : null, "team" in to ? to.team : null, "service" in to ? to.service : null, grant.role, on?.project ?? null, on?.environments ? JSON.stringify([...on.environments]) : null, grant.source, grant.by ?? null, Date.now(), grant.expires ?? null);
  return id;
}

const allowance = (row: RightsRow): Allowance => ({
  project: row.project,
  environments: row.environments === null ? null : new Set(JSON.parse(row.environments) as string[]),
  // A name this version does not know gives nothing.
  permissions: new Set((JSON.parse(row.permissions) as unknown[]).filter(isPermission)),
});

/** What a person was given, even while their account is turned off: turning it back on restores all of it. */
export function heldAccessOfPerson(db: Database, userId: string, now = Date.now()) {
  const granted = db
    .query<RightsRow, { $user: string; $now: number }>(
      `SELECT r.permissions, g.project_id AS project, g.environments
       FROM access_grant g JOIN role r ON r.id = g.role_id
       WHERE (g.user_id = $user OR g.team_id IN (SELECT team_id FROM team_member WHERE user_id = $user))
         AND (g.expires_at IS NULL OR g.expires_at > $now)`,
    )
    .all({ $user: userId, $now: now });
  return personAccess({ userId }, granted.map(allowance));
}

/** What a person may do now, from their own grants and their teams'. Someone disabled has none. */
export function accessOfPerson(db: Database, userId: string, now = Date.now()) {
  if (db.query("SELECT 1 FROM member WHERE user_id = ? AND disabled_at IS NOT NULL").get(userId)) return personAccess({ userId }, []);
  return heldAccessOfPerson(db, userId, now);
}

/** What a token may do now. Null: unknown, expired, revoked, its account is off, or its project is archived. */
export function accessOfToken(db: Database, hash: string, now = Date.now()) {
  const token = db
    .query<RightsRow & { id: string; account: string }, [string, number]>(
      `SELECT t.id, t.service_account_id AS account, t.permissions, t.project_id AS project, t.environments
       FROM token t JOIN service_account s ON s.id = t.service_account_id
       LEFT JOIN project p ON p.id = t.project_id
       WHERE t.hash = ? AND t.revoked_at IS NULL AND s.disabled_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > ?)
         AND (t.project_id IS NULL OR p.archived_at IS NULL)`,
    )
    .get(hash, now);
  if (!token) return null;
  const granted = db
    .query<RightsRow, [string, number]>(
      `SELECT r.permissions, g.project_id AS project, g.environments
       FROM access_grant g JOIN role r ON r.id = g.role_id
       WHERE g.service_account_id = ? AND (g.expires_at IS NULL OR g.expires_at > ?)`,
    )
    .all(token.account, now);
  return serviceAccess({ accountId: token.account, tokenId: token.id }, granted.map(allowance), allowance(token));
}

/** People who can still sign in and own the server. There must always be one. */
export const owners = (db: Database) =>
  db
    .query<{ id: string }, [string]>(
      `SELECT DISTINCT g.user_id AS id FROM access_grant g LEFT JOIN member m ON m.user_id = g.user_id
       WHERE g.role_id = ? AND g.user_id IS NOT NULL AND g.expires_at IS NULL AND m.disabled_at IS NULL`,
    )
    .all(OWNER)
    .map(({ id }) => id);

import { type Database } from "bun:sqlite";
import { COMMAND_LINE } from "../auth/command-line-name.ts";
import { HttpError } from "../lib/http-error.ts";
import { agentAccess, can, reach } from "./can.ts";
import { needsOf, type ProjectPermission } from "./permissions.ts";
import { type OpenProject, projectsFor } from "./projects.ts";
import { Refused } from "./refused.ts";
import { APPLIES } from "./roles.ts";
import { accessOfPerson, type OrgPolicy, policyOf } from "./store.ts";
import { type Access, type Allowance, type Doer } from "./types.ts";

/**
 * A program that acts for a person, such as a coding assistant. The person chooses the projects, the environments and
 * the rights when they connect it. It never has more than they have now, nor more than the organisation and the project allow.
 */
const READS = ["telemetry:read", "personal-data:read", "sql:run", "app-data:read", "app-data:sql"] as const satisfies readonly ProjectPermission[];
const CHANGES = ["issues:write", "alerts:write", "incidents:write", "dashboards:write", "releases:write", "tasks:act"] as const satisfies readonly ProjectPermission[];
/** Access, roles, sign-in and keys are not here: agents are never offered those. */
export const AGENT_RIGHTS: readonly ProjectPermission[] = [...READS, ...CHANGES];
/** `vigie login` is the person at their own terminal, where `vigie apply` uses the files of a whole project. What agents may do says nothing of it. */
export const COMMAND_LINE_RIGHTS: readonly ProjectPermission[] = [...new Set([...AGENT_RIGHTS, ...APPLIES])];

type Mode = OrgPolicy["agents"];
const RIGHTS: Record<Mode, readonly ProjectPermission[]> = { off: [], read: READS, write: AGENT_RIGHTS };
const modes = (db: Database) => new Map(db.query<{ id: string; agents: Mode }, []>("SELECT id, agents FROM project WHERE archived_at IS NULL").all().map(({ id, agents }) => [id, agents]));
/** The stricter of the organisation's and the project's setting. */
export const allowedIn = (db: Database, client: string) => {
  const everywhere = RIGHTS[policyOf(db).agents];
  const projects = modes(db);
  if (client === COMMAND_LINE) return (project: string) => (projects.has(project) ? COMMAND_LINE_RIGHTS : []);
  return (project: string) => RIGHTS[projects.get(project) ?? "off"].filter((right) => everywhere.includes(right));
};

export type Offer = { projects: (OpenProject & { rights: ProjectPermission[] })[]; days: number };

/** What this person may give a program. A project where it may do nothing is left out. */
export function offerTo(db: Database, access: Access, client: string): Offer {
  const allowed = allowedIn(db, client);
  const held = (right: ProjectPermission, project: string) => reach(access, right).some((scope) => scope.project === null || scope.project === project);
  const projects = projectsFor(db, access).map((project) => ({ ...project, rights: allowed(project.id).filter((right) => held(right, project.id)) }));
  return { projects: projects.filter(({ rights }) => rights.length), days: policyOf(db).agentMaxDays };
}

/** A program names itself, so its name proves nothing. The address it comes from is checked. */
export type Client = { id: string; name: string | null; host: string | null };
export type Choice = { projects: readonly string[]; environments: readonly string[] | null; rights: readonly ProjectPermission[]; days: number };

/** Keeps what the person agreed to. Returns the id of the connection. */
export function connect(db: Database, by: Doer, client: Client, choice: Choice, now = Date.now()) {
  const { principal } = by.access;
  if (principal.type !== "person") throw new HttpError(403, "Only someone who is signed in can connect an agent.");
  const offer = offerTo(db, by.access, client.id);
  const projects = offer.projects.filter(({ id }) => choice.projects.includes(id));
  if (!projects.length || projects.length !== new Set(choice.projects).size) throw new HttpError(400, "Choose projects that agents may use.");
  if (choice.environments && !choice.environments.every((key) => projects.some(({ environments }) => environments.some((known) => known.key === key)))) throw new HttpError(400, "Choose environments of these projects.");
  if (choice.environments?.length === 0) throw new HttpError(400, "Choose an environment.");
  if (!choice.rights.includes("telemetry:read")) throw new HttpError(400, "An agent needs at least the right to read.");
  const missing = choice.rights.find((right) => !projects.some(({ rights }) => rights.includes(right)) || !needsOf(right).every((needed) => (choice.rights as readonly string[]).includes(needed)));
  if (missing) throw new Refused("You cannot give this right to an agent here.", missing);
  if (!Number.isInteger(choice.days) || choice.days < 1 || choice.days > offer.days) throw new HttpError(400, `An agent stays connected for ${offer.days} days at most.`);
  const id = crypto.randomUUID();
  db.query("INSERT INTO agent_grant (id, user_id, client_id, client_name, client_host, permissions, projects, environments, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, principal.userId, client.id, client.name, client.host, JSON.stringify([...new Set(choice.rights)]), JSON.stringify(projects.map((project) => project.id)), choice.environments && JSON.stringify(choice.environments), now, now + choice.days * 86_400_000,
  );
  return id;
}

type Row = { id: string; user_id: string; client_id: string; client_name: string | null; client_host: string | null; permissions: string; projects: string; environments: string | null; created_at: number; expires_at: number; last_used_at: number | null; revoked_at: number | null };
const listIn = (json: string) => JSON.parse(json) as string[];

const LIVE = "revoked_at IS NULL AND expires_at > ?";
export const isConnected = (db: Database, grantId: string, now = Date.now()) => db.query(`SELECT 1 FROM agent_grant WHERE id = ? AND ${LIVE}`).get(grantId, now) !== null;

/** Counted again on every request, so turning something off anywhere stops the agent at once. Null: not connected any more. */
export function accessOfAgent(db: Database, grantId: string, clientId: string, now = Date.now()) {
  const grant = db.query<Row, [string, string, number]>(`SELECT * FROM agent_grant WHERE id = ? AND client_id = ? AND ${LIVE}`).get(grantId, clientId, now);
  if (!grant) return null;
  if (now - (grant.last_used_at ?? 0) > 60_000) db.query("UPDATE agent_grant SET last_used_at = ? WHERE id = ?").run(now, grantId);
  const agreed = listIn(grant.permissions);
  const environments = grant.environments === null ? null : new Set(listIn(grant.environments));
  const allowed = allowedIn(db, clientId);
  const limits = listIn(grant.projects).map((project): Allowance => ({ project, environments, permissions: new Set(allowed(project).filter((right) => agreed.includes(right))) }));
  return { name: grant.client_name ?? grant.client_host ?? "An agent", person: grant.user_id, access: agentAccess({ userId: grant.user_id, grantId, clientId }, accessOfPerson(db, grant.user_id, now).allowances, limits) };
}

export type Agent = { id: string; client: Client; person: { id: string; name: string }; projects: string[]; environments: string[] | null; rights: string[]; connected: number; expires: number; lastUsed: number | null };

/** The agents that are connected now: this person's, or everyone's for whoever manages them. An agent sees itself. */
export const agentsOf = (db: Database, { access }: Doer, now = Date.now()): Agent[] =>
  db
    .query<Row & { person: string }, { $all: number; $user: string | null; $self: string | null; $now: number }>(
      `SELECT a.*, coalesce(nullif(u.name, ''), u.email) AS person FROM agent_grant a JOIN user u ON u.id = a.user_id
       WHERE a.revoked_at IS NULL AND a.expires_at > $now AND ($all OR a.user_id = $user OR a.id = $self) ORDER BY coalesce(a.last_used_at, a.created_at) DESC`,
    )
    .all({ $all: can(access, "agents:manage") ? 1 : 0, $user: access.principal.type === "person" ? access.principal.userId : null, $self: access.principal.type === "agent" ? access.principal.grantId : null, $now: now })
    .map((row) => ({
      id: row.id,
      client: { id: row.client_id, name: row.client_name, host: row.client_host },
      person: { id: row.user_id, name: row.person },
      projects: listIn(row.projects),
      environments: row.environments === null ? null : listIn(row.environments),
      rights: listIn(row.permissions),
      connected: row.created_at,
      expires: row.expires_at,
      lastUsed: row.last_used_at,
    }));

/** Stops an agent now. Yours, or anyone's for whoever manages them. For anyone else it does not exist. */
export function disconnect(db: Database, by: Doer, id: string, now = Date.now()) {
  const agent = agentsOf(db, by, now).find((known) => known.id === id);
  if (!agent) throw new HttpError(404, "This agent is not connected.");
  db.query("UPDATE agent_grant SET revoked_at = ? WHERE id = ?").run(now, id);
  return agent;
}

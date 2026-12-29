import { agentsOf } from "../access/agents.ts";
import { can } from "../access/can.ts";
import { ownNames } from "../lib/own-names.ts";
import { type Held, heldByPerson } from "../access/grants.ts";
import { companies as everyCompany, isOpen } from "../access/company.ts";
import { invite, mayForgetSecondFactor } from "../access/people.ts";
import { projectsFor } from "../access/projects.ts";
import { giftOf, type Reach, type Reaching, setReach } from "../access/reach.ts";
import { roles } from "../access/own-roles.ts";
import { OWNER } from "../access/roles.ts";
import { justSignedIn, sessionsOf } from "../access/sessions.ts";
import { rolesForPeople } from "../access/store.ts";
import { config } from "../config.ts";
import { canSendMail } from "../lib/mail.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";
import { audit, auditPage, changed } from "../state/audit.ts";
import { HttpError, type Actor } from "./http.ts";
import { listRoles, listTeams } from "./people-admin.ts";
import { withoutSecondFactor } from "./security-page.ts";

export type PersonRow = {
  id: string; name: string; email: string; isOff: boolean;
  /** Everything they may do anywhere, theirs and their teams', the widest role first. */
  held: Held[]; teams: { id: string; name: string }[];
  twoFactor: boolean; seen: number | null;
  /** The rule wants a second factor from them, by then. Their days start on their first visit after the rule: until then there is no date. */
  owes: { by: number | null } | null;
};

const time = (stored: string | number | null) => (stored === null ? null : typeof stored === "number" ? stored : Date.parse(stored));

export function peoplePage(actor: Actor, now = Date.now()) {
  const wide = new Map(roles(authDb).map((role) => [role.id, role.permissions.length]));
  const teams = listTeams();
  const owing = new Map(withoutSecondFactor().map(({ id, due }) => [id, due]));
  const rows = authDb.query<{ id: string; name: string; email: string; off: number; twoFactor: number | null; seen: string | number | null }, []>(
    `SELECT u.id, u.name, u.email, m.disabled_at IS NOT NULL AS off, u.twoFactorEnabled AS twoFactor, (SELECT max(updatedAt) FROM session WHERE userId = u.id) AS seen
     FROM user u LEFT JOIN member m ON m.user_id = u.id ORDER BY u.createdAt`,
  ).all();
  const people = rows.map(({ off, twoFactor, seen, ...row }): PersonRow => ({
    ...row,
    name: row.name || row.email,
    isOff: Boolean(off),
    twoFactor: Boolean(twoFactor),
    seen: time(seen),
    held: heldByPerson(authDb, row.id).toSorted((a, b) => wide.get(b.role.id)! - wide.get(a.role.id)!),
    teams: teams.filter((team) => team.people.some(({ id }) => id === row.id)).map(({ id, name }) => ({ id, name })),
    owes: owing.has(row.id) ? { by: owing.get(row.id)! } : null,
  })).toSorted((a, b) => (wide.get(b.held[0]?.role.id ?? "") ?? 0) - (wide.get(a.held[0]?.role.id ?? "") ?? 0) || a.name.localeCompare(b.name));
  const givable = new Set(rolesForPeople(authDb).map(({ id }) => id));
  return { me: actor.id, people, teams, invited: invited(now), roles: roles(authDb).filter(({ id }) => givable.has(id)), projects: projectsFor(authDb, actor.access) };
}

export type InvitedRow = { id: string; email: string; reach: Reach | null; by: string; at: number; expires: number };
const invited = (now: number): InvitedRow[] =>
  authDb.query<Omit<InvitedRow, "reach"> & { role: string | null; project: string | null; environments: string | null }, [number]>("SELECT id, email, role_id AS role, project_id AS project, environments, invited_by AS by, at, expires FROM invite WHERE used_at IS NULL AND expires > ? ORDER BY at DESC")
    .all(now)
    .map(({ role, project, environments, ...row }) => ({ ...row, reach: role === null ? null : { role, project, environments: environments === null ? null : (JSON.parse(environments) as string[]) } }));

/** Whoever is asking: their account, and how they can sign in again. Local mode has nobody signed in. */
export function mySelf({ id, name }: Actor) {
  const user = authDb.query<{ name: string; email: string; twoFactor: number | null }, [string]>("SELECT name, email, twoFactorEnabled AS twoFactor FROM user WHERE id = ?").get(id);
  const hasPassword = authDb.query("SELECT 1 FROM account WHERE userId = ? AND providerId = 'credential'").get(id) !== null;
  const companies = everyCompany(authDb).filter((company) => isOpen(company) && authDb.query("SELECT 1 FROM account WHERE userId = ? AND providerId = ?").get(id, company.id)).map(({ id: company, name }) => ({ id: company, name }));
  return { signedIn: user !== null, name: user?.name ?? name, email: user?.email ?? "", twoFactor: Boolean(user?.twoFactor), hasPassword, companies };
}

const PROVIDERS: Record<string, string> = ownNames({ credential: "Password", app: config.auth.oidcName });
/** When they were last here through it: a session that goes on, or the last time they signed in with their company. */
export function cameThrough(person: string, way: string) {
  const session = authDb.query<{ seen: string | number | null }, [string, string]>("SELECT max(updatedAt) AS seen FROM session WHERE userId = ? AND coalesce(through, 'password') = ?").get(person, way === "credential" ? "password" : way);
  const signed = db.query<{ at: number | null }, [string, string]>("SELECT max(at) AS at FROM audit_event WHERE actor_id = ? AND target_type = 'company sign-in' AND target_id = ? AND action LIKE 'Signed in%' AND result = 'done'").get(person, way);
  return Math.max(time(session?.seen ?? null) ?? 0, signed?.at ?? 0) || null;
}

/** How someone signs in, where they are signed in now, the agents that act for them, and the last things they or their agents did. */
export function onePerson(id: string, actor: Actor) {
  const ways = authDb.query<{ id: string; name: string | null }, [string]>("SELECT a.providerId AS id, c.name FROM account a LEFT JOIN company_sign_in c ON c.id = a.providerId WHERE a.userId = ? ORDER BY a.createdAt").all(id).map((way) => ({ id: way.id, name: way.name ?? PROVIDERS[way.id] ?? way.id, seen: cameThrough(id, way.id) }));
  const { rows } = auditPage({ actor: id, limit: 40 });
  const did = rows.filter(({ action, result }) => result === "done" && !/^Signed (in|out)$/.test(action)).slice(0, 6).map(({ id: row, at, action, target_name: target, actor_type: by, actor_name: name }) => ({ id: row, at, action, target, agent: by === "agent" ? name : null }));
  return { ways, sessions: sessionsOf(authDb, id, undefined), agents: agentsOf(authDb, actor).filter(({ person }) => person.id === id), did, second: { mayDrop: mayForgetSecondFactor(actor, id), tells: canSendMail() } };
}

/** Every role, how many people have it one way or another, and the widest the one asking has. Who they are is for those who manage people. */
export function rolesPage(actor: Actor, now = Date.now()) {
  const held = Map.groupBy(authDb.query<{ role: string; name: string }, []>(
    `SELECT DISTINCT g.role_id AS role, u.id, coalesce(nullif(u.name, ''), u.email) AS name FROM access_grant g LEFT JOIN team_member t ON t.team_id = g.team_id JOIN user u ON u.id = coalesce(g.user_id, t.user_id) ORDER BY u.createdAt`,
  ).all(), ({ role }) => role);
  const keys = authDb.query<{ n: number }, [number]>(`SELECT count(*) AS n FROM token WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?) AND EXISTS (SELECT 1 FROM json_each(permissions) WHERE value = 'telemetry:send')`).get(now)!.n;
  const isTold = can(actor.access, "people:manage");
  const { roles: listed, rights } = listRoles();
  const mine = new Set(heldByPerson(authDb, actor.id).map(({ role }) => role.id));
  return { rights, keys, mine: listed.find(({ id }) => mine.has(id))?.id, roles: listed.map((role) => { const people = held.get(role.id) ?? []; return { ...role, people: people.length, names: isTold ? people.map(({ name }) => name) : null }; }) };
}

const ownersOnly = (reaches: readonly Reach[], actor: Actor) => { if (reaches.some(({ role }) => role === OWNER)) justSignedIn(actor); };
const words = (reaches: readonly Reach[]) => reaches.map(({ role, project, environments }) => `${role} on ${project ?? "everything"}${environments ? `, ${environments.join(" and ")}` : ""}`).join("; ") || "none";

/** The link is shown once: only its hash is kept. */
export function invitePerson({ email, reach }: { email: string; reach: Reach }, actor: Actor) {
  ownersOnly([reach], actor);
  const secret = invite(authDb, actor, email, giftOf(reach));
  audit(actor, "Invited a person", { target: { type: "invitation", name: email.trim().toLowerCase() }, permission: "people:manage", at: reach.project ? { project: reach.project } : {}, changes: changed({}, { access: words([reach]) }) });
  return { url: `${config.publicUrl}/login?invite=${secret}` };
}

export function changeReach({ to, reaches }: { to: Reaching; reaches: Reach[] }, actor: Actor) {
  const [table, column, id] = "person" in to ? (["user", "email", to.person] as const) : (["team", "name", to.team] as const);
  const holder = authDb.query<{ name: string }, [string]>(`SELECT ${column} AS name FROM ${table} WHERE id = ?`).get(id);
  if (!holder) throw new HttpError(404, "person" in to ? "This person does not exist." : "This team does not exist.");
  ownersOnly(reaches, actor);
  const before = setReach(authDb, actor, to, reaches);
  audit(actor, "person" in to ? "Changed a person's access" : "Changed a team's access", { target: { type: "person" in to ? "person" : "team", id, name: holder.name }, permission: "people:manage", changes: changed({ access: words(before) }, { access: words(reaches) }) });
  return { ok: true };
}

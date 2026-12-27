import { type Database } from "bun:sqlite";
import { HttpError } from "../lib/http-error.ts";
import { holdsAcross } from "./can.ts";
import { canBeHeldBy, isPermission, isForMachines, PERMISSIONS, type Permission } from "./permissions.ts";
import { Refused } from "./refused.ts";
import { OWNER } from "./roles.ts";
import { addGrant, owners, rolesForPeople, type Holder } from "./store.ts";
import { type Access, type Doer, EVERYWHERE, type Scope } from "./types.ts";

/** A role and where it holds. An organisation role always holds everywhere. */
export type Gift = { role: string; on: Scope; expires?: number };
type RoleRow = { id: string; name: string; level: "org" | "project"; permissions: string };

const roleOf = (db: Database, id: string) => {
  const role = db.query<RoleRow, [string]>("SELECT id, name, level, permissions FROM role WHERE id = ?").get(id);
  if (!role) throw new HttpError(404, "This role does not exist.");
  return { ...role, permissions: (JSON.parse(role.permissions) as unknown[]).filter(isPermission) };
};

type Kind = "person" | "machine";
const kindOf = (to: Holder): Kind => ("service" in to ? "machine" : "person");
const mayManage = (by: Access, kind: Kind, on: Scope) => (kind === "machine" ? holdsAcross(by, "keys:manage", on) : holdsAcross(by, "people:manage", EVERYWHERE) || holdsAcross(by, "project-access:manage", on));

const toManage = (kind: Kind): Permission => (kind === "machine" ? "keys:manage" : "project-access:manage");
const placeOf = ({ project }: Scope) => ({ ...(project && { project }) });

/** Nobody gives more than they have. What only machines hold comes with the right to make their keys. */
export const missingToGive = (by: Access, permissions: readonly Permission[], kind: Kind, on: Scope) =>
  permissions.filter((permission) => canBeHeldBy(permission, kind) && !holdsAcross(by, isForMachines(permission) ? "keys:manage" : permission, on));

/** Refuses what this person may not give. Returns the gift as it will be kept. */
export function checkGift(db: Database, by: Doer, kind: Kind, gift: Gift): Gift {
  const role = roleOf(db, gift.role);
  if (gift.expires !== undefined && gift.expires <= Date.now()) throw new HttpError(400, "This access would have ended already.");
  if (gift.on.project && !db.query("SELECT 1 FROM project WHERE id = ? AND archived_at IS NULL").get(gift.on.project)) throw new HttpError(404, "This project does not exist.");
  const on = role.level === "org" ? EVERYWHERE : gift.on;
  if (!mayManage(by.access, kind, on)) throw new Refused("You cannot give access here.", toManage(kind), placeOf(on));
  const [missing] = missingToGive(by.access, role.permissions, kind, on);
  if (missing) throw new Refused(`You cannot give the role ${role.name}, because you do not have this right yourself: ${PERMISSIONS[missing].says}.`, missing, placeOf(on));
  return { ...gift, on };
}

/** Gives a role, and returns the grant's id. An owner is a person, so that someone answers for it. */
export function give(db: Database, by: Doer, to: Holder, gift: Gift) {
  if (gift.role === OWNER && !("user" in to)) throw new HttpError(400, "Only a person can be an owner.");
  return addGrant(db, { to, ...checkGift(db, by, kindOf(to), gift), source: "manual", by: by.name });
}

/** The roles of a project this person may give there, the widest first. */
export const rolesToGive = (db: Database, by: Access, on: Scope) =>
  mayManage(by, "person", on) ? rolesForPeople(db).filter(({ id, level }) => level === "project" && !missingToGive(by, roleOf(db, id).permissions, "person", on).length) : [];

type GrantRow = { id: string; role: string; user: string | null; team: string | null; service: string | null; project: string | null; environments: string | null };
const GRANT = "SELECT id, role_id AS role, user_id AS user, team_id AS team, service_account_id AS service, project_id AS project, environments FROM access_grant";
const holderOf = ({ user, team, service }: GrantRow): Holder => (user ? { user } : team ? { team } : { service: service! });
const scopeOf = ({ project, environments }: GrantRow): Scope => ({ project, environments: environments === null ? null : new Set(JSON.parse(environments) as string[]) });

/** What a team was given, as someone would give it again. */
export const giftsOf = (db: Database, { team }: { team: string }): Gift[] => db.query<GrantRow, [string]>(`${GRANT} WHERE team_id = ?`).all(team).map((grant) => ({ role: grant.role, on: scopeOf(grant) }));

/** One piece of access, with the names people know. `team`: it comes from being in that team. */
export type Held = { id: string; holder: { type: "person" | "team" | "machine"; id: string; name: string }; role: { id: string; name: string }; project: { id: string; name: string } | null; environments: string[] | null; from: "manual" | "directory" | "file" | "v1"; by: string | null; at: number; expires: number | null };
type HeldRow = Omit<Held, "holder" | "role" | "project" | "environments"> & { type: Held["holder"]["type"]; holder: string; holderName: string; role: string; roleName: string; project: string | null; projectName: string | null; environments: string | null };
const HELD = `SELECT g.id, g.source AS "from", g.created_by AS by, g.created_at AS at, g.expires_at AS expires, g.role_id AS role, r.name AS roleName, g.project_id AS project, p.name AS projectName, g.environments,
  CASE WHEN g.user_id IS NOT NULL THEN 'person' WHEN g.team_id IS NOT NULL THEN 'team' ELSE 'machine' END AS type,
  coalesce(g.user_id, g.team_id, g.service_account_id) AS holder, coalesce(nullif(u.name, ''), u.email, t.name, s.name) AS holderName
  FROM access_grant g JOIN role r ON r.id = g.role_id LEFT JOIN project p ON p.id = g.project_id LEFT JOIN user u ON u.id = g.user_id LEFT JOIN team t ON t.id = g.team_id LEFT JOIN service_account s ON s.id = g.service_account_id
  WHERE (g.expires_at IS NULL OR g.expires_at > unixepoch() * 1000)`;
const held = ({ type, holder, holderName, role, roleName, project, projectName, environments, ...row }: HeldRow): Held => ({
  ...row,
  holder: { type, id: holder, name: holderName },
  role: { id: role, name: roleName },
  project: project === null ? null : { id: project, name: projectName! },
  environments: environments === null ? null : (JSON.parse(environments) as string[]),
});
/** Everything someone has, theirs first and then what their teams give them. */
export const heldByPerson = (db: Database, user: string) => db.query<HeldRow, [string, string]>(`${HELD} AND (g.user_id = ? OR g.team_id IN (SELECT team_id FROM team_member WHERE user_id = ?)) ORDER BY g.user_id IS NULL, g.created_at`).all(user, user).map(held);
export const heldByTeam = (db: Database, team: string) => db.query<HeldRow, [string]>(`${HELD} AND g.team_id = ? ORDER BY g.created_at`).all(team).map(held);
/** Every person and team with access to a project, those who have it everywhere included. */
export const heldOnProject = (db: Database, project: string) => db.query<HeldRow, [string]>(`${HELD} AND g.service_account_id IS NULL AND (g.project_id IS NULL OR g.project_id = ?) ORDER BY g.project_id IS NULL, holderName`).all(project).map(held);

/** Whether it was given to this person by hand, and this one may take it back. What a team or the directory gives is changed there. */
export const mayTake = (by: Access, { holder, role, project, environments, from }: Held) =>
  holder.type === "person" && (from === "manual" || from === "v1") && role.id !== OWNER && mayManage(by, "person", { project: project?.id ?? null, environments: environments && new Set(environments) });

function takeAway(db: Database, by: Doer, grant: GrantRow) {
  const lackingOwner = grant.role === OWNER && !holdsAcross(by.access, "owners:manage", EVERYWHERE);
  if (lackingOwner || !mayManage(by.access, kindOf(holderOf(grant)), scopeOf(grant))) throw new Refused("You cannot take this access away.", lackingOwner ? "owners:manage" : toManage(kindOf(holderOf(grant))), placeOf(scopeOf(grant)));
  db.query("DELETE FROM access_grant WHERE id = ?").run(grant.id);
}

export const take = (db: Database, by: Doer, id: string) =>
  keepingAnOwner(db, () => {
    const grant = db.query<GrantRow, [string]>(`${GRANT} WHERE id = ?`).get(id);
    if (!grant) throw new HttpError(404, "This access was already taken away.");
    const [before] = db.query<HeldRow, [string]>(`${HELD} AND g.id = ?`).all(id).map(held);
    takeAway(db, by, grant);
    return before;
  });

/** Replaces what a person was given by hand. Null leaves their account with nothing. What comes from their teams or the company directory stays. */
export const setRole = (db: Database, by: Doer, user: string, gift: Gift | null) =>
  keepingAnOwner(db, () => {
    for (const grant of db.query<GrantRow, [string]>(`${GRANT} WHERE user_id = ? AND source IN ('manual', 'v1')`).all(user)) takeAway(db, by, grant);
    if (gift) give(db, by, { user }, gift);
  });

/** Any change that could leave the server without an owner goes through here, and then does not happen. */
export function keepingAnOwner<T>(db: Database, change: () => T): T {
  return db.transaction(() => {
    const before = owners(db).length;
    const result = change();
    if (before && !owners(db).length) throw new HttpError(409, "Vigie needs at least one owner.");
    return result;
  })();
}

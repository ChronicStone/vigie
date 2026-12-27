import { heldByTeam } from "../access/grants.ts";
import { addRole, changeRole, removeRole, type RoleInput, roles } from "../access/own-roles.ts";
import { type Permission, PERMISSIONS } from "../access/permissions.ts";
import { archiveProject, changeEnvironment, changeProject, createEnvironment, createProject, type ProjectChange } from "../access/projects.ts";
import { type Role } from "../access/roles.ts";
import { addTeam, joinTeam, leaveTeam, removeTeam, renameTeam, teams } from "../access/teams.ts";
import { authDb } from "../state/auth-db.ts";
import { audit, changed, type Target } from "../state/audit.ts";
import { type Actor } from "./http.ts";

const nameOfPerson = (id: string) => authDb.query<{ email: string }, [string]>("SELECT email FROM user WHERE id = ?").get(id)?.email;
const person = (id: string): Target => ({ type: "person", id, name: nameOfPerson(id) });
const team = ({ id, name }: { id: string; name: string }): Target => ({ type: "team", id, name });

// ── Teams ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const listTeams = () => teams(authDb).map((each) => ({ ...each, access: heldByTeam(authDb, each.id) }));

export function createTeam(name: string, actor: Actor) {
  const made = addTeam(authDb, actor, name);
  audit(actor, "Created a team", { target: team(made), permission: "people:manage" });
  return made;
}
export function nameTeam({ id, name }: { id: string; name: string }, actor: Actor) {
  const { before, after } = renameTeam(authDb, actor, id, name);
  audit(actor, "Renamed a team", { target: team(after), permission: "people:manage", changes: changed(before, after) });
  return after;
}
export function deleteTeam(id: string, actor: Actor) {
  audit(actor, "Deleted a team", { target: team(removeTeam(authDb, actor, id)), permission: "people:manage" });
  return { ok: true };
}
export function setTeamMember({ id, person: user, member }: { id: string; person: string; member: boolean }, actor: Actor) {
  const { name } = (member ? joinTeam : leaveTeam)(authDb, actor, id, user);
  audit(actor, member ? "Added a person to a team" : "Took a person out of a team", { target: person(user), permission: "people:manage", changes: { team: { before: member ? null : name, after: member ? name : null } } });
  return { ok: true };
}

// ── Roles ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Every right with its sentence, so a screen never writes its own. */
export const listRoles = () => ({ roles: roles(authDb), rights: Object.entries(PERMISSIONS).map(([id, right]) => ({ id: id as Permission, level: right.level, says: right.says, needs: "needs" in right ? (right.needs as readonly Permission[]) : [], forMachines: "for" in right && right.for === "machines" })) });

const role = ({ id, name }: Role): Target => ({ type: "role", id, name });
export function createRole(input: RoleInput & { level: Role["level"] }, actor: Actor) {
  const made = addRole(authDb, actor, input);
  audit(actor, "Created a role", { target: role(made), permission: "roles:manage", changes: changed({}, { rights: made.permissions }) });
  return made;
}
export function editRole({ id, ...input }: RoleInput & { id: string }, actor: Actor) {
  const { before, after } = changeRole(authDb, actor, id, input);
  audit(actor, "Changed a role", { target: role(after), permission: "roles:manage", changes: changed({ name: before.name, rights: before.permissions.toSorted() }, { name: after.name, rights: after.permissions.toSorted() }) });
  return after;
}
export function deleteRole(id: string, actor: Actor) {
  audit(actor, "Deleted a role", { target: role(removeRole(authDb, actor, id)), permission: "roles:manage" });
  return { ok: true };
}

// ── Projects and environments ────────────────────────────────────────────────────────────────────────────────────────

export function addProject(input: { name: string; slug: string }, actor: Actor) {
  const made = createProject(authDb, actor, input);
  audit(actor, "Created a project", { target: { type: "project", id: made.id, name: made.name }, permission: "projects:create", at: { project: made.id } });
  return made;
}
export function editProject({ id, ...change }: ProjectChange & { id: string }, actor: Actor) {
  const { before, after } = changeProject(authDb, actor, id, change);
  audit(actor, "Changed a project", { target: { type: "project", id, name: after.name }, permission: "project:manage", at: { project: id }, changes: changed({ name: before.name, agents: before.agents }, { name: after.name, agents: after.agents }) });
  return after;
}
export function setProjectArchived({ id, archived }: { id: string; archived: boolean }, actor: Actor) {
  const { name } = archiveProject(authDb, actor, id, archived);
  audit(actor, archived ? "Archived a project" : "Brought a project back", { target: { type: "project", id, name }, permission: "projects:create", at: { project: id } });
  return { ok: true };
}
export function addEnvironment({ project, ...input }: { project: string; key: string; label: string; protected: boolean }, actor: Actor) {
  const after = createEnvironment(authDb, actor, project, input);
  audit(actor, "Added an environment", { target: { type: "environment", id: input.key, name: input.label }, permission: "project:manage", at: { project, environment: input.key }, changes: changed({}, { protected: input.protected }) });
  return after;
}
export function editEnvironment({ project, key, ...change }: { project: string; key: string; label?: string; protected?: boolean }, actor: Actor) {
  const { before, after } = changeEnvironment(authDb, actor, project, key, change);
  audit(actor, "Changed an environment", { target: { type: "environment", id: key, name: after.label }, permission: "project:manage", at: { project, environment: key }, changes: changed(before, after) });
  return after;
}

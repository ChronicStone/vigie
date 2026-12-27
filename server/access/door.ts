import { HttpError } from "../lib/http-error.ts";
import { can, reach, refusal } from "./can.ts";
import { labelOf } from "./environment-words.ts";
import { type OrganisationPermission, type Permission, PERMISSIONS, type ProjectPermission } from "./permissions.ts";
import { Refused } from "./refused.ts";
import { DEFAULT_PROJECT } from "./store.ts";
import { type Access, type Place } from "./types.ts";
import { authDb } from "../state/auth-db.ts";

/** What a request said about where it wants to go. */
export type Asked = { project?: string; environment?: string };

/**
 * Lets a request in at one place, or refuses it. When it did not say where and may only go to one project, or to one
 * environment, that is where it goes.
 */
export function enter(access: Access, permission: ProjectPermission, asked: Asked = {}): Place {
  const project = projectOf(access, permission, asked.project);
  const environment = asked.environment ?? onlyEnvironment(access, permission, project);
  const place = { project, ...(environment && { environment }) };
  allow(access, permission, place);
  return place;
}

/** For something that exists already, so where it is does not depend on what the request says. */
export function allow(access: Access, permission: ProjectPermission, place: Place) {
  if (!can(access, permission, place)) throw refused(access, permission, place);
}

/** For what belongs to the project as a whole and says nothing of an environment, such as the names of its dashboards. */
export function visit(access: Access, permission: ProjectPermission, asked?: string): string {
  const project = projectOf(access, permission, asked);
  if (!reach(access, permission).some((scope) => scope.project === null || scope.project === project)) throw refused(access, permission, { project });
  return project;
}

/** For what is about the whole server. */
export function administer(access: Access, permission: OrganisationPermission) {
  if (!can(access, permission)) throw refused(access, permission);
}

function projectOf(access: Access, permission: ProjectPermission, asked: string | undefined) {
  if (asked) return asked;
  const projects = new Set(reach(access, permission).map(({ project }) => project));
  if (projects.size === 0 || projects.has(null)) return DEFAULT_PROJECT;
  if (projects.size > 1) throw new HttpError(400, "Say which project.");
  return [...projects][0]!;
}

function onlyEnvironment(access: Access, permission: ProjectPermission, project: string) {
  const scopes = reach(access, permission).filter((scope) => scope.project === null || scope.project === project);
  const known = scopes.map(({ environments }) => environments);
  if (known.some((environments) => environments === null)) return undefined;
  const all = new Set(known.flatMap((environments) => [...environments!]));
  return all.size === 1 ? [...all][0] : undefined;
}

function refused(access: Access, permission: Permission, place?: Place) {
  if (!access.allowances.length) return new Refused("Nobody has given you access yet. Ask an owner of this Vigie.", permission, place);
  // For someone without any access to it, the project does not exist.
  if (place && refusal(access, place) === "hidden") return new Refused("This project does not exist.", permission, place, 404);
  return new Refused(`You may not do this${place?.environment ? ` in ${labelOf(authDb, place.project ?? DEFAULT_PROJECT, place.environment)}` : ""}. It needs the right to: ${PERMISSIONS[permission].says}.`, permission, place);
}

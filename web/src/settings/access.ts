import type { Held } from "@server/access/grants.ts";
import type { Reach } from "@server/access/reach.ts";
import { envLabel } from "../lib/scope.ts";

export type Project = { id: string; name: string; environments: { key: string; label: string }[] };
export type RoleName = { id: string; name: string; level: "org" | "project"; permissions: readonly string[] };
export const pieceOf = ({ role, project, environments }: Held): Reach => ({ role: role.id, project: project?.id ?? null, environments });

/** The role held in each environment. An environment that is not in it has none. */
export type Roles = Readonly<Record<string, string>>;
/** What someone holds, as the screen shows it: project by project, and in the projects that will be made. */
export type Access = { in: Readonly<Record<string, Roles>>; next: Roles };

const everyKey = (projects: readonly Project[]) => [...new Set(projects.flatMap(({ environments }) => environments.map(({ key }) => key)))];
const widthOf = (roles: readonly RoleName[]) => (id: string | undefined) => (id === undefined ? -1 : (roles.find((role) => role.id === id)?.permissions.length ?? 0));

/** Where several meet, the widest is shown: that is what they may do. */
export function readAccess(pieces: readonly Reach[], projects: readonly Project[], roles: readonly RoleName[]): Access {
  const wide = widthOf(roles);
  const sorted = pieces.toSorted((a, b) => wide(a.role) - wide(b.role));
  const held = (keys: readonly string[], isHere: (project: string | null) => boolean) => Object.fromEntries(sorted.filter(({ project }) => isHere(project)).flatMap(({ role, environments }) => (environments ?? keys).filter((key) => keys.includes(key)).map((key) => [key, role])));
  return { in: Object.fromEntries(projects.map(({ id, environments }) => [id, held(environments.map(({ key }) => key), (project) => project === null || project === id)])), next: held(everyKey(projects), (project) => project === null) };
}

/**
 * As few pieces as say it. A role on all the environments of a project covers those to come. Access only adds up: with less in one
 * project than everywhere, "everywhere" cannot stay, so each project is then named and those to come have none.
 */
export function writeAccess(access: Access, projects: readonly Project[], roles: readonly RoleName[]): Reach[] {
  const wide = widthOf(roles);
  const holds = projects.every(({ id, environments }) => environments.every(({ key }) => wide(access.in[id]?.[key]) >= wide(access.next[key])));
  const next = holds ? access.next : {};
  const pieces = (project: string | null, keys: readonly string[], held: Roles) => {
    const byRole = Map.groupBy(keys.filter((key) => held[key]), (key) => held[key]!);
    return [...byRole].map(([role, at]): Reach => ({ role, project, environments: at.length === keys.length ? null : at }));
  };
  return [
    ...pieces(null, everyKey(projects), next),
    ...projects.flatMap(({ id, environments }) => pieces(id, environments.map(({ key }) => key), Object.fromEntries(Object.entries(access.in[id] ?? {}).filter(([key, role]) => next[key] !== role)))),
  ];
}

const mapRoles = (roles: Roles, to: string): Roles => Object.fromEntries(Object.keys(roles).map((key) => [key, to]));
/** Another role in the same places. */
export const withRole = (access: Access, role: string): Access => ({ in: Object.fromEntries(Object.entries(access.in).map(([id, held]) => [id, mapRoles(held, role)])), next: mapRoles(access.next, role) });
/** Every role in it, once. */
export const rolesIn = ({ in: held, next }: Access) => [...new Set([...Object.values(held), next].flatMap((roles) => Object.values(roles)))];

/** What an environment is called on every page. One that its project has no more is said as the top bar knows it. */
export const labelIn = (project: Pick<Project, "environments"> | undefined, key: string) => project?.environments.find((one) => one.key === key)?.label ?? envLabel(key);

const and = new Intl.ListFormat("en-GB", { type: "conjunction" });
/** "Every environment", "prod and staging", "None". */
export function whereOf(held: Roles, environments: Project["environments"]) {
  const here = environments.filter(({ key }) => held[key]);
  if (!here.length) return "None";
  return here.length === environments.length && here.length > 1 ? "Every environment" : and.format(here.map(({ label }) => label));
}

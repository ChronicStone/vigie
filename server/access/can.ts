import { canBeHeldBy, isProjectPermission, needsOf, organisationPermissions, projectPermissions, type OrganisationPermission, type Permission, type ProjectPermission } from "./permissions.ts";
import { type Access, type Allowance, type Place, type Principal, type Scope } from "./types.ts";

type Of<T extends Principal["type"]> = Omit<Extract<Principal, { type: T }>, "type">;

/** On this machine without sign-in: whoever opens Vigie owns it. */
export const localAccess = (): Access => {
  const everything = new Set([...organisationPermissions, ...projectPermissions]);
  return { principal: { type: "local" }, allowances: heldBy("person", [{ project: null, environments: null, permissions: everything }]) };
};

export const personAccess = (person: Of<"person">, granted: readonly Allowance[]): Access => ({ principal: { type: "person", ...person }, allowances: heldBy("person", granted) });

/** A token has what it was created with, as long as its account still has it too. */
export const serviceAccess = (service: Of<"service">, granted: readonly Allowance[], limit: Allowance): Access => ({
  principal: { type: "service", ...service },
  allowances: heldBy("machine", overlap(granted, [limit])),
});

/** An agent has what its person agreed to, as long as the person still has it too. */
export const agentAccess = (agent: Of<"agent">, granted: readonly Allowance[], limits: readonly Allowance[]): Access => ({
  principal: { type: "agent", ...agent },
  allowances: heldBy("machine", overlap(granted, limits)),
});

export function can(access: Access, permission: OrganisationPermission): boolean;
export function can(access: Access, permission: ProjectPermission, at: Place): boolean;
export function can(access: Access, permission: Permission, at?: Place) {
  return access.allowances.some((allowance) => allowance.permissions.has(permission) && (at ? covers(allowance, at) : coversEverything(allowance)));
}

/** Held in every project and environment of the scope, future ones included when the scope says all. */
export const holdsAcross = (access: Access, permission: Permission, scope: Scope) =>
  access.allowances.some(({ permissions, project, environments }) => permissions.has(permission) && (project === null || project === scope.project) && (environments === null || (scope.environments?.isSubsetOf(environments) ?? false)));

/** The rights to offer on screen for one project: held in any part of it, or on the whole server. */
export const heldIn = (access: Access, project: string | undefined): Permission[] => {
  const held = access.allowances.filter((allowance) => allowance.project === null || allowance.project === project).flatMap(({ permissions }) => [...permissions]);
  return [...new Set(held)];
};

/** How to answer a refusal. "hidden": as if the project did not exist, because for this person it does not. */
export const refusal = (access: Access, at: Place): "hidden" | "missing" => (access.allowances.some(({ project }) => project === null || project === at.project) ? "missing" : "hidden");

/** Everywhere a right holds, for lists, menus and queries. Empty means nowhere. */
export function reach(access: Access, permission: ProjectPermission): Scope[] {
  const byProject = new Map<string | null, ReadonlySet<string> | null>();
  for (const { project, environments, permissions } of access.allowances) {
    if (!permissions.has(permission)) continue;
    const known = byProject.get(project);
    byProject.set(project, known === null || environments === null ? null : environments.union(known ?? new Set()));
  }
  const inAll = byProject.get(null);
  if (inAll === null) return [{ project: null, environments: null }];
  const scopes = [...byProject].map(([project, environments]) => ({ project, environments }));
  return inAll ? scopes.filter(({ project, environments }) => project === null || !environments?.isSubsetOf(inAll)) : scopes;
}

const covers = (scope: Scope, at: Place) => (scope.project === null || scope.project === at.project) && (scope.environments === null || (at.environment !== undefined && scope.environments.has(at.environment)));
const coversEverything = (scope: Scope) => scope.project === null && scope.environments === null;

/** Drops the rights this kind of holder never has, then those whose prerequisite is missing. */
function heldBy(holder: "person" | "machine", allowances: readonly Allowance[]) {
  return allowances.flatMap((allowance) => {
    const whole = coversEverything(allowance);
    const held = [...allowance.permissions].filter((permission) => canBeHeldBy(permission, holder) && (whole || isProjectPermission(permission)));
    const permissions = new Set(held.filter((permission) => needsOf(permission).every((needed) => held.includes(needed))));
    return permissions.size ? [{ ...allowance, permissions }] : [];
  });
}

/** What both sides allow. */
function overlap(granted: readonly Allowance[], limits: readonly Allowance[]): Allowance[] {
  return granted.flatMap((a) =>
    limits.flatMap((b) => {
      if (a.project !== null && b.project !== null && a.project !== b.project) return [];
      const environments = a.environments && b.environments ? a.environments.intersection(b.environments) : (a.environments ?? b.environments);
      if (environments?.size === 0) return [];
      return [{ project: a.project ?? b.project, environments, permissions: a.permissions.intersection(b.permissions) }];
    }),
  );
}

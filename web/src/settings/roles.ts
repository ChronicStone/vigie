import { isProjectPermission, PERMISSIONS, type Permission } from "../access/rights.ts";
import type { rolesPageFn } from "../fns/settings.ts";
import { counted } from "./words.ts";

export type Roles = Awaited<ReturnType<typeof rolesPageFn>>;
export type Role = Roles["roles"][number];
export type Right = Roles["rights"][number];

export const GROUPS = ["Read", "Change", "Project", "Organisation"] as const;
export const groupOf = ({ id, level }: Pick<Right, "id" | "level">): (typeof GROUPS)[number] => (level === "organisation" ? "Organisation" : id === "telemetry:send" || id.endsWith(":manage") ? "Project" : id.endsWith(":write") || id === "tasks:act" ? "Change" : "Read");

/** All there are, in the order the server gives them: what a right says is known before who has it. */
export const RIGHTS = Object.entries(PERMISSIONS).map(([id, { level, says }]): Right => ({ id: id as Permission, level, says, needs: [], forMachines: false }));

export const isForKeys = ({ permissions }: Pick<Role, "permissions">) => permissions.every((right) => right === "telemetry:send");
/** Who has it, in words: "2 people", "3 keys". */
export const heldBy = (role: Role, keys: number) => (isForKeys(role) ? (keys ? counted(keys, "key") : "No key") : role.people ? counted(role.people, "person", "people") : "Nobody");

/** The owners choose the owners, and only a machine sends telemetry: no role made here can. A role on projects cannot act on the whole organisation. */
export const isOffered = (right: Pick<Right, "id" | "forMachines">, level: Role["level"]) => right.id !== "owners:manage" && !right.forMachines && (level !== "project" || isProjectPermission(right.id));

/** What these rights are, family by family: a yes or a no for each there is. */
export const familiesOf = (permissions: readonly string[]) => GROUPS.map((name) => ({ name, has: RIGHTS.filter((right) => groupOf(right) === name).map(({ id }) => permissions.includes(id)) }));

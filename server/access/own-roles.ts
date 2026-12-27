import { type Database } from "bun:sqlite";
import { HttpError } from "../lib/http-error.ts";
import { holdsAcross } from "./can.ts";
import { administer } from "./door.ts";
import { isForMachines, isPermission, isProjectPermission, needsOf, type Permission, PERMISSIONS } from "./permissions.ts";
import { Refused } from "./refused.ts";
import { type Role } from "./roles.ts";
import { saveRole } from "./store.ts";
import { type Doer, EVERYWHERE } from "./types.ts";

/** Roles made on this server, beside those that come with Vigie. */
export type ListedRole = Role & { builtIn: boolean; canChange: boolean; holders: number };
type Row = { id: string; name: string; says: string; level: Role["level"]; builtIn: number; permissions: string; holders: number };

const SELECT = `SELECT r.id, r.name, r.says, r.level, r.built_in AS builtIn, r.permissions,
  (SELECT count(*) FROM access_grant WHERE role_id = r.id) + (SELECT count(*) FROM company_sign_in WHERE newcomers ->> '$.gift.role' = r.id) AS holders FROM role r`;
/** A role from V1 says what V1 allowed. Giving someone a role of today replaces it. */
const canChange = ({ id, builtIn }: { id: string; builtIn: number }) => !builtIn && !id.startsWith("v1-");
const read = ({ permissions, builtIn, ...row }: Row): ListedRole => ({ ...row, builtIn: Boolean(builtIn), canChange: canChange({ id: row.id, builtIn }), permissions: (JSON.parse(permissions) as unknown[]).filter(isPermission) }) as ListedRole;

/** By what they may do: the widest first, what is about one project before what is about the organisation, and last those of machines. */
export const roles = (db: Database) => db.query<Row, []>(`${SELECT} ORDER BY r.permissions = '["telemetry:send"]', json_array_length(r.permissions) DESC, r.level = 'org', r.name`).all().map(read);

function roleToChange(db: Database, id: string) {
  const row = db.query<Row, [string]>(`${SELECT} WHERE r.id = ?`).get(id);
  if (!row) throw new HttpError(404, "This role does not exist.");
  if (!canChange(row)) throw new HttpError(409, "This role comes with Vigie and stays as it is. Make one of your own.");
  return read(row);
}

export type RoleInput = { name: string; says: string; permissions: readonly Permission[] };

function checkRole(db: Database, by: Doer, level: Role["level"], { name, permissions }: RoleInput, before?: ListedRole) {
  if (!name.trim()) throw new HttpError(400, "Give the role a name.");
  if (db.query("SELECT 1 FROM role WHERE lower(name) = lower(?) AND id != ?").get(name.trim(), before?.id ?? "")) throw new HttpError(409, `There is a role called ${name.trim()} already.`);
  if (!permissions.length) throw new HttpError(400, "Choose at least one right.");
  for (const permission of permissions) {
    const { says } = PERMISSIONS[permission];
    if (level === "project" && !isProjectPermission(permission)) throw new HttpError(400, `"${says}" is about the whole server, so a role for projects cannot hold it.`);
    if (permission === "owners:manage" || isForMachines(permission)) throw new HttpError(400, `"${says}" cannot be in a role made here.`);
    const missing = needsOf(permission).find((needed) => !permissions.includes(needed));
    if (missing) throw new HttpError(400, `"${says}" needs "${PERMISSIONS[missing].says}" too.`);
    if (!before?.permissions.some((held) => held === permission) && !holdsAcross(by.access, permission, EVERYWHERE)) throw new Refused(`You cannot put this right in a role, because you do not have it everywhere yourself: ${says}.`, permission);
  }
}

export function addRole(db: Database, by: Doer, { level, ...input }: RoleInput & { level: Role["level"] }) {
  administer(by.access, "roles:manage");
  checkRole(db, by, level, input);
  const role = { id: crypto.randomUUID(), level, name: input.name.trim(), says: input.says.trim(), permissions: [...new Set(input.permissions)] } as Role;
  saveRole(db, role);
  return role;
}

/** Everyone who has it gets the new rights on their next request. */
export function changeRole(db: Database, by: Doer, id: string, input: RoleInput) {
  administer(by.access, "roles:manage");
  const before = roleToChange(db, id);
  checkRole(db, by, before.level, input, before);
  const after = { id, level: before.level, name: input.name.trim(), says: input.says.trim(), permissions: [...new Set(input.permissions)] } as Role;
  saveRole(db, after);
  return { before, after };
}

export function removeRole(db: Database, by: Doer, id: string) {
  administer(by.access, "roles:manage");
  const role = roleToChange(db, id);
  if (role.holders) throw new HttpError(409, "Someone still has this role. Give them another one first.");
  db.query("DELETE FROM role WHERE id = ?").run(id);
  return role;
}

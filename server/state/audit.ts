import { nowAsked } from "../access/asking.ts";
import { type Permission } from "../access/permissions.ts";
import { type Access, type Doer, type Place } from "../access/types.ts";
import { redactValue } from "../lib/redact.ts";
import { db } from "./db.ts";

/** Who did what, where, and with what result. Rows are only ever added, and removed once they are old enough. */
export type AuditResult = "done" | "refused" | "failed";
export type AuditRow = {
  id: number;
  at: number;
  actor_type: "person" | "service" | "agent" | "system" | "unknown";
  actor_id: string | null;
  actor_name: string;
  on_behalf_of: string | null;
  door: string;
  action: string;
  permission: Permission | null;
  project_id: string | null;
  environment: string | null;
  target_type: string | null;
  target_id: string | null;
  target_name: string | null;
  changes: string | null;
  result: AuditResult;
  reason: string | null;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
};

/** Someone who came in through a door. */
export type Comer = Doer & { through: string };
export type Target = { type: string; id?: string | number; name?: string };
export type Change = { before: unknown; after: unknown };
type Details = { target?: Target; permission?: Permission; at?: Partial<Place>; changes?: Record<string, Change>; result?: AuditResult; reason?: string };

type Identity = Pick<AuditRow, "actor_type" | "actor_id" | "on_behalf_of">;
function identityOf({ principal }: Access): Identity {
  switch (principal.type) {
    case "local":
      return { actor_type: "person", actor_id: "local", on_behalf_of: null };
    case "person":
      return { actor_type: "person", actor_id: principal.userId, on_behalf_of: null };
    case "service":
      return { actor_type: "service", actor_id: principal.tokenId, on_behalf_of: null };
    case "agent":
      return { actor_type: "agent", actor_id: principal.grantId, on_behalf_of: principal.userId };
  }
}

const insert = db.query(`
  INSERT INTO audit_event (at, actor_type, actor_id, actor_name, on_behalf_of, door, action, permission, project_id, environment, target_type, target_id, target_name, changes, result, reason, ip, user_agent, request_id)
  VALUES ($at, $actor_type, $actor_id, $actor_name, $on_behalf_of, $door, $action, $permission, $project_id, $environment, $target_type, $target_id, $target_name, $changes, $result, $reason, $ip, $user_agent, $request_id)`);

function write(who: Identity & { actor_name: string; door: string }, action: string, { target, permission, at, changes, result = "done", reason }: Details) {
  const asked = nowAsked();
  const row: Omit<AuditRow, "id"> = {
    ...who,
    at: Date.now(),
    action,
    permission: permission ?? null,
    project_id: at?.project ?? null,
    environment: at?.environment ?? null,
    target_type: target?.type ?? null,
    target_id: target?.id === undefined ? null : String(target.id),
    target_name: target?.name ?? null,
    changes: changes && Object.keys(changes).length ? JSON.stringify(changes) : null,
    result,
    reason: reason?.slice(0, 500) ?? null,
    ip: asked?.ip ?? null,
    user_agent: asked?.userAgent?.slice(0, 300) ?? null,
    request_id: asked?.id ?? null,
  };
  insert.run(Object.fromEntries(Object.entries(row).map(([name, value]) => [`$${name}`, value])));
}

/** What someone did, or was refused. */
export const audit = (by: Comer, action: string, details: Details = {}) => write({ ...identityOf(by.access), actor_name: by.name, door: by.through }, action, details);
/** What Vigie did on its own. */
export const auditVigie = (action: string, details: Details = {}) => write({ actor_type: "system", actor_id: null, on_behalf_of: null, actor_name: "Vigie", door: "system" }, action, details);
/** What someone we could not recognise tried, such as signing in with a wrong password. */
export const auditStranger = (name: string, action: string, details: Details = {}) => write({ actor_type: "unknown", actor_id: null, on_behalf_of: null, actor_name: name, door: "app" }, action, details);

const written = (key: string, value: unknown) => (value === null || value === undefined || typeof value === "number" || typeof value === "boolean" ? (value ?? null) : redactValue(key, typeof value === "string" ? value : JSON.stringify(value)).slice(0, 1000));

/** The fields that differ, with secrets masked. A field left out of `after` did not change. */
export function changed(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, Change> {
  const differs = Object.keys(after).filter((key) => after[key] !== undefined && JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key]));
  return Object.fromEntries(differs.map((key) => [key, { before: written(key, before[key]), after: written(key, after[key]) }]));
}

/** What gives, takes or uses a way in. Something done without a right is about someone's own account. */
const ACCESS = ["people:manage", "roles:manage", "keys:manage", "sign-in:manage", "owners:manage", "project-access:manage", "agents:manage", "audit:read"] as const satisfies Permission[];
export const AUDIT_KINDS = ["access", "changes", "refused"] as const;

export type AuditFilter = { kind?: (typeof AUDIT_KINDS)[number]; from?: number; to?: number; actor?: string; action?: string; project?: string; result?: AuditResult; text?: string };

/** Escaped, so what someone searches for is never a pattern. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

function conditions(filter: AuditFilter & { before?: number }) {
  const parts = ["1"];
  const values: (string | number)[] = [];
  const add = (sql: string, ...given: (string | number)[]) => {
    parts.push(sql);
    values.push(...given);
  };
  if (filter.before !== undefined) add("id < ?", filter.before);
  if (filter.from !== undefined) add("at >= ?", filter.from);
  if (filter.to !== undefined) add("at <= ?", filter.to);
  // An agent acts for someone: asking about a person finds what their agents did too.
  if (filter.actor) add("(actor_id = ? OR on_behalf_of = ?)", filter.actor, filter.actor);
  if (filter.action) add("action = ?", filter.action);
  if (filter.project) add("project_id = ?", filter.project);
  if (filter.result) add("result = ?", filter.result);
  if (filter.kind === "refused") add("result <> 'done'");
  else if (filter.kind) add(`(permission IS NULL OR permission IN (${ACCESS.map(() => "?").join()})) = ${filter.kind === "access" ? 1 : 0}`, ...ACCESS);
  if (filter.text) add("(actor_name LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' OR target_name LIKE ? ESCAPE '\\')", ...Array<string>(3).fill(containing(filter.text)));
  return { where: parts.join(" AND "), values };
}

/** Newest first. `next` continues where this page stops, whatever is written meanwhile. */
export function auditPage(filter: AuditFilter & { before?: number; limit?: number }): { rows: AuditRow[]; next: number | null } {
  const { where, values } = conditions(filter);
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  const rows = db.query<AuditRow, (string | number)[]>(`SELECT * FROM audit_event WHERE ${where} ORDER BY id DESC LIMIT ?`).all(...values, limit + 1);
  return { rows: rows.slice(0, limit), next: rows.length > limit ? rows[limit - 1]!.id : null };
}

export const auditCount = (filter: AuditFilter) => {
  const { where, values } = conditions(filter);
  return db.query<{ n: number }, (string | number)[]>(`SELECT count(*) AS n FROM audit_event WHERE ${where}`).get(...values)!.n;
};

/** Everything that matches, a page at a time, so an export of years never sits in memory. */
export function* everyAudit(filter: AuditFilter): Generator<AuditRow> {
  let before: number | undefined;
  do {
    const page = auditPage({ ...filter, before, limit: 500 });
    yield* page.rows;
    before = page.next ?? undefined;
  } while (before !== undefined);
}

/** Rows written after this one, oldest first, for sending them on. */
export const auditAfter = (id: number, limit: number) => db.query<AuditRow, [number, number]>("SELECT * FROM audit_event WHERE id > ? ORDER BY id LIMIT ?").all(id, limit);
export const lastAudit = () => db.query<{ id: number }, []>("SELECT coalesce(max(id), 0) AS id FROM audit_event").get()!.id;

/** `upTo`: rows after it are still to be sent somewhere, so they stay. */
export const forgetAudit = (olderThan: number, upTo = Number.MAX_SAFE_INTEGER) => db.query("DELETE FROM audit_event WHERE at < ? AND id <= ?").run(olderThan, upTo).changes;

import { isPermission, PERMISSIONS } from "../access/permissions.ts";
import { dayStart } from "../lib/by-day.ts";
import { HttpError } from "../lib/http-error.ts";
import { ownNames } from "../lib/own-names.ts";
import { type AuditFilter, auditCount, auditPage, type AuditRow, type Change } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";

export type AuditLine = { id: number; at: number; by: AuditRow["actor_type"]; who: string; actor: string | null; did: string; to: string; where: string; result: AuditRow["result"] };

/** "prod" for an environment, "Shop" for a whole project. */
function placesOf() {
  const projects = new Map(authDb.query<{ id: string; name: string }, []>("SELECT id, name FROM project").all().map(({ id, name }) => [id, name]));
  const labels = new Map(authDb.query<{ project: string; key: string; label: string }, []>("SELECT project_id AS project, key, label FROM environment").all().map(({ project, key, label }) => [`${project} ${key}`, label]));
  return ({ project_id: id, environment: key }: AuditRow) => ({ project: id === null ? null : (projects.get(id) ?? id), environment: key === null ? null : (labels.get(`${id} ${key}`) || key) });
}

/** The library's words, in ours. */
const WHY: Record<string, string> = ownNames({ "Invalid email or password": "Wrong e-mail or password", "Invalid code": "Wrong code" });
const whyOf = (reason: string | null) => (reason === null ? "" : (WHY[reason] ?? reason));

/** Something refused says which right was missing: that is what was wanted. */
const toOf = (row: AuditRow) => (row.result === "refused" && isPermission(row.permission) ? PERMISSIONS[row.permission].says : (row.target_name ?? (row.result === "done" ? "" : whyOf(row.reason))));

const lineOf = (place: ReturnType<typeof placesOf>) => (row: AuditRow): AuditLine => ({ id: row.id, at: row.at, by: row.actor_type, who: row.actor_name, actor: row.actor_id, did: row.action, to: toOf(row), where: place(row).environment ?? "", result: row.result });

/** Enough to choose from. Someone who did nothing lately is found by name. */
const MOST = 40;
export type AuditActor = { id: string; name: string; type: AuditRow["actor_type"] };
const actors = () => db.query<AuditActor, []>(`SELECT actor_id AS id, actor_name AS name, actor_type AS type, max(id) AS last FROM audit_event WHERE actor_id IS NOT NULL GROUP BY actor_id ORDER BY last DESC LIMIT ${MOST}`).all().map(({ id, name, type }) => ({ id, name, type }));

const DAY = 86_400_000;
/** All that a day holds of it, when a page stops inside that day. */
function lastDay(filter: AuditFilter, at: number, zone: string) {
  const from = dayStart(at, zone);
  return auditCount({ ...filter, from: Math.max(from, filter.from ?? 0), to: Math.min(dayStart(from + 1.5 * DAY, zone) - 1, filter.to ?? Number.MAX_SAFE_INTEGER) });
}

export function auditList({ before, limit = 100, zone, ...filter }: AuditFilter & { before?: number; limit?: number; /** Where its reader lives. */ zone?: string }) {
  const { rows, next } = auditPage({ ...filter, before, limit });
  return { rows: rows.map(lineOf(placesOf())), next, ...(zone && next !== null && { lastDay: lastDay(filter, rows.at(-1)!.at, zone) }), ...(before === undefined && { refused: auditCount({ ...filter, kind: "refused" }), actors: actors() }) };
}

type Difference = { field: string; before: string | null; after: string | null };
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const said = (value: unknown): string | null => {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) return value.map((one) => (isObject(one) ? JSON.stringify(one) : String(one))).join(", ") || null;
  return isObject(value) ? JSON.stringify(value) : String(value);
};
/** A thing kept as text is read again, so only what differs inside it is shown. One cut short stays as it is. */
function read(value: unknown): unknown {
  if (typeof value !== "string" || !/^[[{]/.test(value)) return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}
export function differences(field: string, { before, after }: Change): Difference[] {
  const [was, is] = [read(before), read(after)];
  if (isObject(was) || isObject(is)) {
    if ([was, is].every((one) => isObject(one) || one === null || one === undefined)) {
      const [old, now] = [isObject(was) ? was : {}, isObject(is) ? is : {}];
      return [...new Set([...Object.keys(old), ...Object.keys(now)])].flatMap((key) => differences(`${field}.${key}`, { before: old[key], after: now[key] }));
    }
  }
  const [from, to] = [said(was), said(is)];
  return from === to ? [] : [{ field, before: from, after: to }];
}

/** One line in full: from where, with what, and what it changed. */
export function auditEntry(id: number) {
  const row = db.query<AuditRow, [number]>("SELECT * FROM audit_event WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "This line is no longer kept.");
  const place = placesOf();
  const changes = row.changes === null ? {} : (JSON.parse(row.changes) as Record<string, Change>);
  return {
    ...lineOf(place)(row),
    ...place(row),
    onBehalfOf: row.on_behalf_of && (authDb.query<{ name: string }, [string]>("SELECT name FROM user WHERE id = ?").get(row.on_behalf_of)?.name ?? null),
    reason: row.reason && whyOf(row.reason),
    ip: row.ip,
    userAgent: row.user_agent,
    changes: Object.entries(changes).flatMap(([field, change]) => differences(field, change)),
  };
}

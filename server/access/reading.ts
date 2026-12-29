import { AsyncLocalStorage } from "node:async_hooks";
import { TELEMETRY_TABLES } from "../state/telemetry-tables.ts";
import { reach } from "./can.ts";
import { type ProjectPermission } from "./permissions.ts";
import { type Access, type OfProject } from "./types.ts";

/**
 * What may be read while something runs: one project, in some or all of its environments. `people` says where they are
 * shown as who they are. Everywhere else, and when it is left out, they are aliases: see `personal.ts`.
 */
export type Reading = { project: OfProject; environments: ReadonlySet<string> | null; people?: "shown" | ReadonlySet<string> } | "everything" | "nothing";

const current = new AsyncLocalStorage<Reading>();
/** A command or a script reads for itself. A server that answers people must say who reads, every time. */
let unlessTold: Reading = "everything";
export const mustSayWhoReads = () => void (unlessTold = "nothing");

/** Runs something that reads no more than this, in every query it leads to. */
export const reading = <T>(what: Reading, run: () => T): T => current.run(what, run);
/** For Vigie's own work, such as checking every alert. */
export const forVigie = <T>(run: () => T): T => current.run("everything", run);
export const nowReading = () => current.getStore() ?? unlessTold;
/** The same words for all those who may read the same, whatever the order their rights came in: for the name of an answer that is kept. */
export function whoReads(): string {
  const what = nowReading();
  if (typeof what === "string") return what;
  const { project, environments, people = new Set<string>() } = what;
  return JSON.stringify([project.id, environments && [...environments].toSorted(), people === "shown" ? people : [...people].toSorted()]);
}
/** Something called later, from a stream or a timer, that must read what is readable now. */
export const stillReading = <A extends unknown[], R>(run: (...args: A) => R) => {
  const what = nowReading();
  return (...args: A): R => reading(what, () => run(...args));
};

/** Where a right holds in one project: null for all of it. */
function environmentsWith(access: Access, permission: ProjectPermission, project: string) {
  const scopes = reach(access, permission).filter((scope) => scope.project === null || scope.project === project);
  return scopes.some(({ environments }) => environments === null) ? null : new Set(scopes.flatMap(({ environments }) => [...environments!]));
}

/** What someone may read of one project. Typing SQL is a right of its own, which can hold in fewer places. */
export function readingOf(access: Access, project: OfProject, permission: "telemetry:read" | "sql:run" = "telemetry:read"): Reading {
  const environments = environmentsWith(access, permission, project.id);
  if (environments?.size === 0) return "nothing";
  const people = environmentsWith(access, "personal-data:read", project.id);
  const everyone = people === null || (environments !== null && environments.isSubsetOf(people));
  return { project, environments, people: everyone ? "shown" : people };
}

/** Whether a row may be read. For rows that arrive on their own, without a query. */
export function covers(what: Reading, row: { Project: string; Environment: string }) {
  if (typeof what === "string") return what === "everything";
  return row.Project === what.project.dataKey && (what.environments?.has(row.Environment) ?? true);
}

const quote = (text: string) => `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
/** The same limit as ClickHouse reads it: a condition on the two columns every telemetry table has. */
function condition(what: Reading) {
  if (typeof what === "string") return what === "everything" ? null : "0";
  const project = `Project = ${quote(what.project.dataKey)}`;
  return what.environments ? `${project} AND Environment IN (${[...what.environments].map(quote).join(", ")})` : project;
}

/** Settings that make ClickHouse apply the limit itself, wherever a query reads a table: through a view, a join or an alias. */
export function limits(what: Reading = nowReading()): Record<string, string> {
  const only = condition(what);
  if (only === null) return {};
  const filters = TELEMETRY_TABLES.map((table) => `${quote(table)}: ${quote(only)}`);
  return { additional_table_filters: `{${filters.join(", ")}}` };
}

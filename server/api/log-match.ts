import { ownNames } from "../lib/own-names.ts";
import { jobLine, wantedOfJob } from "../lib/job-word.ts";
import { hasPattern } from "./log-pattern.ts";
import { type Kinds, ownIn, valueOf } from "../lib/field-kinds.ts";
import { cuts, HOT, KINDS, levelsOf, parseSearch, type Filter } from "./log-search.ts";

/** A line as it arrives, before the store has it. */
export interface Arriving { TraceId: string; ServiceName: string; ServiceVersion: string; InstanceId: string; SeverityText: string; Body: string; BodyTemplate?: string; Kinds?: Kinds }
type Attributes = Record<string, string>;

export const kindOf = (a: Attributes) => (a["vigie.is"] ? "operation" : a.method ? "request" : a["task.kind"] ? "task" : a.operation ? "operation" : "log");
/** A job that failed says so at info level. Whoever looks for errors wants to see it. */
export const levelOf = (row: Pick<Arriving, "SeverityText">, a: Attributes) => (a.outcome === "failed" && kindOf(a) === "task" ? "error" : row.SeverityText);

/** The columns the store makes out of the fields of a line. */
const COLUMNS: Record<string, (row: Arriving, a: Attributes) => string | undefined> = ownNames({
  SeverityText: (row) => row.SeverityText, ServiceName: (row) => row.ServiceName, ServiceVersion: (row) => row.ServiceVersion, InstanceId: (row) => row.InstanceId, TraceId: (row) => row.TraceId, Body: (row) => row.Body,
  Kind: (_, a) => (kindOf(a) === "operation" ? a.operation : kindOf(a)), Operation: (_, a) => a.operation, Outcome: (_, a) => a.outcome, Method: (_, a) => a.method, Route: (_, a) => a["route.pattern"], TaskKind: (_, a) => a["task.kind"], TaskId: (_, a) => a["task.id"], UserId: (_, a) => a["user.id"], AccountId: (_, a) => a["workspace.accountId"],
  Status: (_, a) => a.status ?? "0", DurationMs: (_, a) => a.durationMs || a.duration || "0", DbQueries: (_, a) => a["db.queries"] ?? "0",
});

function holds({ op, values }: Filter, text: string, number: number | null, isThere: boolean): boolean {
  const wanted = values[0] ?? "";
  switch (op) {
    case "is":
    case "not": return values.includes(text);
    case "contains":
    case "not_contains": return text.toLowerCase().includes(wanted.toLowerCase());
    case "starts": return text.startsWith(wanted);
    case "exists":
    case "missing": return isThere;
    case "gt": return number !== null && number > Number(wanted);
    case "gte": return number !== null && number >= Number(wanted);
    case "lt": return number !== null && number < Number(wanted);
    case "lte": return number !== null && number <= Number(wanted);
  }
}
const numberOf = (text: string) => (text.trim() === "" || Number.isNaN(Number(text)) ? null : Number(text));

/** What the lists of an event hold under a name: each sku for `cart.lines.sku`. */
function inLists(a: Attributes, field: string): unknown[] {
  return cuts(field).flatMap(({ list, path }) => {
    if (!a[list]?.startsWith("[")) return [];
    try {
      const all: unknown = JSON.parse(a[list]);
      const found = Array.isArray(all) ? all.map((one) => path.reduce<unknown>((held, part) => (typeof held === "object" && held !== null ? (held as Record<string, unknown>)[part] : undefined), one)) : [];
      return path.length ? found.filter((one) => one !== undefined && one !== null) : found;
    } catch {
      return [];
    }
  });
}
function matches(filter: Filter, row: Arriving, a: Attributes) {
  const column = HOT[filter.field];
  const isNot = filter.op === "not" || filter.op === "not_contains" || filter.op === "missing";
  if (column === "Kind" && filter.values.some((value) => KINDS.includes(value)) && filter.values.includes(kindOf(a))) return !isNot;
  if (column) {
    const text = COLUMNS[column]?.(row, a) ?? "";
    const ofJob = column === "Body" && kindOf(a) === "task" && filter.values.some(wantedOfJob) && { ...filter, values: filter.values.map((value) => wantedOfJob(value) ?? value) };
    return (holds(filter, text, numberOf(text), text !== "") || (ofJob && holds(ofJob, jobLine(text, a), null, true))) !== isNot;
  }
  const text = ownIn(a, filter.field);
  const kind = ownIn(row.Kinds, filter.field);
  const { is } = valueOf(text, kind);
  const found = (kind === "null" && (filter.op === "is" || filter.op === "not") && filter.values.includes("null")) || holds(filter, text ?? "", is === "number" ? Number(text) : null, text !== undefined) || inLists(a, filter.field).some((one) => { const said = typeof one === "string" ? one : JSON.stringify(one); return holds(filter, said, typeof one === "number" ? one : null, filter.field in a === false); });
  return found !== isNot;
}

/** The filters of the page, for lines that never went through the store. The same answer as `logFilter`, line by line. */
export function liveFilter(input: { q: string; level: string; services: string; pattern: string }) {
  const { filters, text } = parseSearch(input.q);
  const levels = levelsOf(input.level);
  const services = input.services.split(",").filter(Boolean);
  const said = text.toLowerCase();
  const ofJob = wantedOfJob(said);
  const ofShape = input.pattern ? hasPattern(input.pattern) : null;
  return (row: Arriving, a: Attributes) =>
    (!services.length || services.includes(row.ServiceName)) &&
    (!levels.length || levels.includes(levelOf(row, a))) &&
    filters.every((filter) => matches(filter, row, a)) &&
    (!said || row.Body.toLowerCase().includes(said) || Object.values(a).some((value) => value.toLowerCase().includes(said)) || (ofJob !== undefined && kindOf(a) === "task" && jobLine(row.Body, a).toLowerCase().includes(ofJob))) &&
    (!ofShape || ofShape({ body: row.Body, template: row.BodyTemplate ?? "", kind: kindOf(a), level: row.SeverityText, operation: a.operation, route: a["route.pattern"] }));
}

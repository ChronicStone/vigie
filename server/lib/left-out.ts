import { isTaken, refusedFrom } from "./failed-call.ts";

/**
 * What a project chose not to keep: events of one kind and name, all of them or all but a part. Pure, so that the same
 * code decides what goes when an event arrives and what a new rule would do to those of today.
 *
 * What failed always stays, and so does every event of a job: a run whose end is missing looks stuck for ever.
 */
export const LEAVABLE = ["request", "line", "span", "metric"] as const;
export type Leavable = (typeof LEAVABLE)[number];
/** `name` may hold `*`. `keep`: how many in a hundred stay. */
export type LeaveOut = { kind: Leavable; name: string; keep: number };
export const ruleId = ({ kind, name }: Pick<LeaveOut, "kind" | "name">) => `${kind}:${name}`;

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Read the same way here and by ClickHouse. */
export const patternFor = (name: string) => `^${name.trim().split("*").map(literal).join("[\\s\\S]*")}$`;

const MOST = 100;
const LONGEST = 300;
export function problemOf(rule: LeaveOut, others: readonly LeaveOut[] = []): string | null {
  const name = rule.name.trim();
  if (!name) return "Fill this in";
  if (name.length > LONGEST) return `Keep it under ${LONGEST} characters`;
  if (/^[*\s/]*$/.test(name)) return "This would leave out everything";
  if (rule.kind === "metric" && rule.keep > 0) return "A metric is kept whole or not at all: with samples missing, its sums are wrong";
  if (others.some((other) => ruleId(other) === ruleId({ ...rule, name }))) return "This is in the list already";
  if (others.length >= MOST) return `Keep at most ${MOST}: each reads every event`;
  return null;
}

type Fields = Record<string, string>;
export type Arrived = { TraceId?: string; EventId?: string; Body?: string; SpanName?: string; SpanKind?: string; StatusCode?: string; SeverityText?: string; SeverityNumber?: number; MetricName?: string; LogAttributes?: Fields; SpanAttributes?: Fields; EventsName?: readonly string[] };

/** Null for what a run is told by: its start and its end are lines, and with some apps a word on a span. */
function kindOf(row: Arrived): Leavable | null {
  if (row.MetricName !== undefined) return "metric";
  if (row.SpanName !== undefined) return row.SpanAttributes?.["task.id"] || row.EventsName?.includes("task.recorded") ? null : "span";
  const a = row.LogAttributes ?? {};
  return a["vigie.is"] ? "line" : a.method ? "request" : a["task.kind"] || a["task.id"] ? null : "line";
}
/** What a rule may call it. A request goes by its route, with or without the method in front. */
function namesOf(row: Arrived, kind: Leavable): string[] {
  if (kind === "metric") return [row.MetricName ?? ""];
  if (kind === "span") return [row.SpanName ?? ""];
  if (kind === "line") return [row.Body ?? ""];
  const a = row.LogAttributes!;
  const route = a["route.pattern"] || (a.path ?? "").replace(/[?#].*$/, "");
  return [route, `${a.method} ${route}`];
}
const FAILED = ["failed", "error"];
const GRAVE = ["error", "err", "fatal", "critical", "crit", "alert", "emergency", "emerg", "panic"];
/** Any of these on an event says that something broke, whatever its level. */
const SAYS = ["error.message", "error.name", "exception.message", "exception.type", "vigie.fingerprint"];
/** Each way an app says that something failed, the same as `FAILS` says it to ClickHouse. */
function wentWrong(row: Arrived) {
  const a = row.LogAttributes ?? row.SpanAttributes ?? {};
  if (SAYS.some((name) => a[name])) return true;
  if (row.SpanName === undefined) return Number(row.SeverityNumber ?? 0) >= 17 || GRAVE.includes((row.SeverityText ?? "").toLowerCase()) || Number(a.status ?? 0) >= 500 || FAILED.includes(a.outcome ?? "");
  const status = Number(a["http.response.status_code"] || a["http.status_code"] || 0);
  // To an app that calls another, a 404 is a call that failed: Dependencies counts it so.
  return row.StatusCode === "Error" || (status >= (row.SpanKind === "Server" ? 500 : 400) && !isTaken(a)) || Boolean(row.EventsName?.includes("exception"));
}
const listed = (words: readonly string[]) => words.map((word) => `'${word}'`).join(", ");
const saysIn = (column: string) => SAYS.map((name) => `${column}['${name}'] != ''`).join(" OR ");
export const FAILS = {
  line: `(SeverityNumber >= 17 OR lower(SeverityText) IN (${listed(GRAVE)}) OR Status >= 500 OR Outcome IN (${listed(FAILED)}) OR ${saysIn("LogAttributes")})`,
  span: `(StatusCode = 'Error' OR ${refusedFrom("if(SpanKind = 'Server', 500, 400)")} OR has(EventsName, 'exception') OR ${saysIn("SpanAttributes")})`,
};

/** The events of one trace stay together, or go together. */
function lot(text: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  // The last step spreads ids that differ only at their end.
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  return ((hash ^ (hash >>> 16)) >>> 0) % 100;
}

/** Ready to run on every event: which rule leaves this one out, if any. Of those that match, the one that keeps least decides. */
export function leavingWith(rules: readonly LeaveOut[]) {
  const ready = Map.groupBy(rules.toSorted((a, b) => a.keep - b.keep).map((rule) => ({ rule, id: ruleId(rule), pattern: new RegExp(patternFor(rule.name), "i") })), ({ rule }) => rule.kind);
  return (row: Arrived): string | null => {
    const kind = kindOf(row);
    const mine = kind && ready.get(kind);
    if (!mine) return null;
    const names = namesOf(row, kind);
    const found = mine.find(({ pattern }) => names.some((name) => pattern.test(name)));
    if (!found || wentWrong(row)) return null;
    return found.rule.keep > 0 && lot(row.TraceId || row.EventId || "") < found.rule.keep ? null : found.id;
  };
}

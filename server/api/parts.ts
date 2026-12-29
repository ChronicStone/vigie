import { registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { cacheCallOf, doesOf } from "../lib/said-calls.ts";
import { type SpanRow } from "./traces.ts";

/** What a call waits for. Code is what is left once every wait is taken away. */
export const PARTS = ["code", "database", "provider", "cache"] as const;
export type PartName = (typeof PARTS)[number];
export type Parts = Record<PartName, number>;

export const IS_CACHE = "SpanAttributes['db.system'] IN ('redis', 'valkey', 'memcached', 'dragonfly')";
/** Only a span that waits for something else: a statement, a cache, a call to a provider. */
export const PART = `multiIf(DbStatement != '' AND NOT ${IS_CACHE}, 'database', ${IS_CACHE}, 'cache', PeerHost != '' AND SpanKind = 'Client' AND SpanAttributes['db.system'] = '', 'provider', '')`;

/** Calls made at the same time add up to more than the time that went by: the waits then share it. */
export function partsOf(took: number, waits: Partial<Parts>): Parts {
  const [database, provider, cache] = [waits.database ?? 0, waits.provider ?? 0, waits.cache ?? 0];
  const waited = database + provider + cache;
  const fit = waited > took && waited > 0 ? took / waited : 1;
  return { code: Math.max(0, took - waited * fit), database: database * fit, provider: provider * fit, cache: cache * fit };
}

export type Waits = { trace: string; database: number; provider: number; cache: number; queries: number; most: number; hash: string };
/** For each trace: how long it waited, how many statements it ran, and the one it ran most. */
export const WAITS = (traces: string) => `SELECT TraceId AS trace, sumIf(ms, part = 'database') AS database, sumIf(ms, part = 'provider') AS provider, sumIf(ms, part = 'cache') AS cache, sumIf(n, part = 'database') AS queries, maxIf(n, part = 'database') AS most, toString(argMaxIf(hash, n, part = 'database')) AS hash
  FROM (SELECT TraceId, ${PART} AS part, if(part = 'database', DbStatementHash, 0) AS hash, count() AS n, sum(Duration) / 1e6 AS ms FROM spans WHERE Timestamp >= toDateTime64({from:String}, 3) - INTERVAL 1 HOUR AND Timestamp <= toDateTime64({to:String}, 3) + INTERVAL 1 HOUR AND Environment = {env:String} AND TraceId IN (${traces}) AND part != '' GROUP BY TraceId, part, hash) GROUP BY trace`;

/**
 * What a call did itself, of what its whole trace did: a page that opens calls the app twenty times in one trace. An app
 * that counts says on the line of each call how many statements it ran, for how long, and how often the same one.
 * `told`: its release of the app counts, so that a call without any ran none. `when`: the lines that say so.
 */
export const SAID = (when: string) => `DbQueries AS asked, toFloat64OrNull(LogAttributes['db.durationMs']) AS spent, toUInt32OrZero(LogAttributes['db.repeatedQueries']) AS again, (ServiceName, ServiceVersion) IN (SELECT ServiceName, ServiceVersion FROM logs WHERE ${when} AND DbQueries > 0 GROUP BY ServiceName, ServiceVersion) AS told`;
export type Said = { asked: number; spent: number | null; again: number; told: number };
/** One that counts and leaves out how long, or how often, has what its trace says. */
export const OWN = {
  most: "multiIf(NOT told, w.most, asked = 0, 0, again > 0, again, least(w.most, asked))",
  database: "multiIf(NOT told, w.database, asked = 0, 0, ifNull(spent, w.database))",
};
export const ownOf = (waits: Waits | undefined, { asked, spent, told }: Said): Partial<Waits> => (!told ? (waits ?? {}) : { ...waits, database: asked === 0 ? 0 : (spent ?? waits?.database ?? 0) });

export async function waitsOf(traces: string[], params: { from: string; to: string; env: string }) {
  if (!traces.length) return new Map<string, Waits>();
  const rows = await query<Waits>(WAITS("SELECT arrayJoin({traces:Array(String)})"), { params: { ...params, traces } });
  return new Map(rows.map((row) => [row.trace, row]));
}

export type StepKind = "service" | "database" | "provider" | "cache" | "queue";
export type CallStep = { id: string; kind: StepKind; name: string; start: number; duration: number; times: number; marks: [number, number][]; failed: boolean; place: Place | null; hash: string; statement: string };
export type Place = { path: string; line: number; name: string };

export const placeOf = (attrs: Record<string, string>): Place | null => {
  const path = attrs["code.file.path"] ?? attrs["code.filepath"];
  return path ? { path, line: Number(attrs["code.line.number"] ?? attrs["code.lineno"] ?? 0), name: attrs["code.function.name"] ?? attrs["code.function"] ?? "" } : null;
};
export const kindOfSpan = (span: Pick<SpanRow, "statement" | "peer" | "kind" | "attrs">): StepKind =>
  /^(redis|valkey|memcached|dragonfly)$/.test(span.attrs["db.system"] ?? "") ? "cache" : span.statement ? "database" : span.peer && span.kind === "Client" ? "provider" : span.kind === "Producer" ? "queue" : "service";

export function statementName(statement: string) {
  const { verb, table } = doesOf(statement);
  return table ? `${verb} ${table}`.trim() : statement.slice(0, 40);
}
const STEP_NAME: Record<StepKind, (span: SpanRow) => string> = {
  database: (span) => statementName(span.statement),
  cache: (span) => cacheCallOf(span.attrs["redis.command"] ?? span.attrs["db.query.text"] ?? span.name),
  provider: (span) => `${registry.catalog.providers[span.peer] ?? span.peer} ${span.attrs["provider.operation"] ?? pathOf(span.attrs["url.full"] ?? "")}`.trim(),
  queue: (span) => span.name,
  service: (span) => span.attrs["code.function.name"] ?? span.name,
};
function pathOf(url: string) {
  try { return new URL(url).pathname; } catch { return ""; }
}

/** When a function works by itself: its time, less the time of what it calls. */
function withoutChildren(span: SpanRow, children: SpanRow[]) {
  const alone: [start: number, took: number][] = [];
  let at = span.start;
  for (const child of children.toSorted((a, b) => a.start - b.start)) {
    if (child.start - at > 0.05) alone.push([at, child.start - at]);
    at = Math.max(at, child.start + child.duration);
  }
  const end = span.start + span.duration;
  if (end - at > 0.05) alone.push([at, end - at]);
  return alone;
}

const MOST = 12;
/** The steps of one call in the order they ran. The same statement asked again and again is one step with its number of times. */
export function stepsOf(spans: SpanRow[]) {
  const root = spans.find(({ parent }) => !parent) ?? spans[0];
  if (!root) return { steps: [], lasted: 0, more: 0 };
  const children = Map.groupBy(spans, ({ parent }) => parent);
  const steps: CallStep[] = [];
  for (const span of spans.toSorted((a, b) => a.start - b.start)) {
    if (span.id === root.id) continue;
    const kind = kindOfSpan(span);
    const alone = kind === "service" ? withoutChildren(span, children.get(span.id) ?? []) : [];
    const own = alone.reduce((sum, [, took]) => sum + took, 0);
    // A function that only passes the call on is not a step.
    if (kind === "service" && (own < 1 || own < root.duration * 0.03) && span.status !== "Error") continue;
    const at = span.start - root.start;
    const last = steps.at(-1);
    if (last && kind === "database" && last.hash === span.hash && last.kind === kind) {
      last.times++;
      last.marks.push([at, span.duration]);
      last.duration += span.duration;
      last.failed ||= span.status === "Error";
      continue;
    }
    steps.push({ id: span.id, kind, name: STEP_NAME[kind](span), start: at, duration: kind === "service" ? own : span.duration, times: 1, marks: kind === "service" ? alone.map(([start, took]) => [start - root.start, took]) : [[at, span.duration]], failed: span.status === "Error", place: placeOf(span.attrs), hash: span.hash, statement: span.statement });
  }
  const kept = new Set(steps.length <= MOST ? steps : steps.toSorted((a, b) => Number(b.failed) - Number(a.failed) || b.duration - a.duration).slice(0, MOST));
  return { steps: steps.filter((step) => kept.has(step)), lasted: root.duration, more: steps.length - kept.size };
}

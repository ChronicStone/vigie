import { ownNames } from "../lib/own-names.ts";
import { query, queryWithStats } from "../lib/clickhouse.ts";
import { type Frame, isWithin, readTables } from "../lib/sql-tables.ts";
import type { Json } from "../../sdk/v1.ts";
import { counters, histograms } from "../query/since-start.ts";
import { raw, sql } from "../query/sql.ts";
import { dt, HttpError, scopeOf, scopeParams, type ScopeInput } from "./http.ts";

const UNION = `(SELECT MetricName, MetricUnit, MetricDescription, ServiceName, Environment, TimeUnix, 'Gauge' AS Type, 0 AS Counts FROM metrics_gauge
  UNION ALL SELECT MetricName, MetricUnit, MetricDescription, ServiceName, Environment, TimeUnix, 'Sum' AS Type, NOT (AggregationTemporality = 2 AND NOT IsMonotonic) AS Counts FROM metrics_sum
  UNION ALL SELECT MetricName, MetricUnit, MetricDescription, ServiceName, Environment, TimeUnix, 'Histogram' AS Type, 0 AS Counts FROM metrics_histogram)`;

export async function metricList(input: ScopeInput) {
  const scope = scopeOf(input);
  return query<{ name: string; unit: string; description: string; type: "Gauge" | "Sum" | "Histogram"; /** It counts what happens. A sum that also goes down, such as the open connections, is a level. */ counts: 0 | 1; lastSeen: number; points: number }>(
    `SELECT MetricName AS name, any(MetricUnit) AS unit, any(MetricDescription) AS description, any(Type) AS type, toUInt8(min(Counts)) AS counts, toUnixTimestamp(max(TimeUnix)) * 1000 AS lastSeen, count() AS points FROM ${UNION} WHERE TimeUnix >= toDateTime64({from:String}, 3) AND Environment = {env:String} GROUP BY name ORDER BY name`,
    { params: scopeParams(scope) },
  );
}

export async function metricAttributes(input: ScopeInput & { name: string }) {
  const scope = scopeOf(input);
  return query<{ key: string; values: number }>(
    `SELECT key, uniqExact(val) AS values FROM (SELECT arrayJoin(Attributes) AS kv, kv.1 AS key, kv.2 AS val FROM (SELECT Attributes, TimeUnix, Environment, MetricName FROM metrics_gauge UNION ALL SELECT Attributes, TimeUnix, Environment, MetricName FROM metrics_sum UNION ALL SELECT Attributes, TimeUnix, Environment, MetricName FROM metrics_histogram) WHERE MetricName = {name:String} AND Environment = {env:String} AND TimeUnix >= toDateTime64({from:String}, 3)) GROUP BY key ORDER BY key`,
    { params: { ...scopeParams(scope), name: input.name } },
  );
}

const AGG: Record<string, string> = ownNames({ latest: "argMax(Value, TimeUnix)", avg: "avg(Value)", min: "min(Value)", max: "max(Value)", sum: "sum(Value)", rate: "sum(Value)" });
function ofHistogram(agg: string) {
  const known: Record<string, string> = { avg: "sum(Mean * Weight) / sum(Weight)", count: "sum(Weight)", sum: "sum(Mean * Weight)", min: "min(Least)", max: "max(Most)" };
  if (Object.hasOwn(known, agg)) return raw(known[agg]!);
  const rank = Number(agg.replace(/^p/, "")) / 100;
  if (!(rank > 0 && rank < 1)) throw new HttpError(400, `A histogram has no ${agg}. Ask p50, p95, p99, avg, min, max, sum or count.`);
  return raw(`quantileTDigestWeighted(${rank})(Value, Weight)`);
}
export type SeriesPoint = { t: number; series: string; v: number };

export async function metricSeries(input: ScopeInput & { name: string; type: string; agg: string; groupBy?: string; filters?: Record<string, string> }) {
  const scope = scopeOf(input);
  const { name, type, agg, groupBy } = input;
  const params: Record<string, any> = { ...scopeParams(scope), name, group: groupBy ?? "" };
  const group = groupBy === "service.name" ? "toString(ServiceName)" : groupBy ? "Attributes[{group:String}]" : "''";
  let cond = "MetricName = {name:String} AND Environment = {env:String} AND TimeUnix >= toDateTime64({from:String}, 3) AND TimeUnix <= toDateTime64({to:String}, 3)";
  Object.entries(input.filters ?? {}).forEach(([key, value], index) => {
    if (!/^[\w.\-]+$/.test(key)) throw new HttpError(400, "Bad attribute name");
    params[`fk${index}`] = key;
    params[`fv${index}`] = value;
    cond += ` AND Attributes[{fk${index}:String}] = {fv${index}:String}`;
  });
  const t = "toUnixTimestamp(toStartOfInterval(TimeUnix, toIntervalSecond({bucket:UInt32}))) * 1000";
  if (type === "Histogram" || (type === "Sum" && (agg === "sum" || agg === "rate"))) {
    const during = { environment: scope.env, from: scope.from, to: scope.to + 1, cell: scope.bucket * 1000, reads: groupBy && groupBy !== "service.name" ? [groupBy] : [] };
    const conditions = [sql`MetricName = ${name}`, ...Object.entries(input.filters ?? {}).map(([key, value]) => sql`Attributes[${key}] = ${value}`)];
    const by = groupBy === "service.name" ? raw("toString(ServiceName)") : groupBy ? sql`Attributes[${groupBy}]` : raw("''");
    const read = sql`SELECT toUnixTimestamp(toStartOfInterval(TimeUnix, toIntervalSecond(${raw(String(scope.bucket))}))) * 1000 AS t, ${by} AS series, ${type === "Sum" ? raw("sum(Added)") : ofHistogram(agg)} AS v FROM (${type === "Sum" ? counters(during, conditions) : histograms(during, conditions, true)}) GROUP BY t, series HAVING isNotNull(v) ORDER BY t`.render();
    return query<SeriesPoint>(read.text, { params: read.params });
  }
  return query<SeriesPoint>(`SELECT ${t} AS t, ${group} AS series, ${AGG[agg] ?? AGG.avg} AS v FROM ${type === "Sum" ? "metrics_sum" : "metrics_gauge"} WHERE ${cond} GROUP BY t, series ORDER BY t`, { params });
}

/** What the console and agents may read. Anything else is refused by name, with the valid list. */
export const CONSOLE_TABLES: Record<string, string[]> = ownNames({
  events: ["Timestamp", "EventId", "TraceId", "ServiceName", "Environment", "ServiceVersion", "Kind", "Body", "Operation", "Outcome", "Status", "Method", "Route", "DurationMs", "TaskKind", "TaskId", "UserId", "AccountId", "Fingerprint", "Fields"],
  requests: ["Timestamp", "TraceId", "ServiceName", "Environment", "Method", "Route", "Status", "DurationMs", "Outcome", "DbQueries", "UserId", "AccountId"],
  task_attempts: ["Timestamp", "TaskId", "TaskKind", "Key", "Attempt", "Run", "Outcome", "Type", "Code", "Worker", "DurationMs", "SubjectType", "SubjectId", "CausedBy", "TraceId", "Environment", "AccountId"],
  queries: ["Timestamp", "TraceId", "ServiceName", "Environment", "Statement", "Hash", "DurationMs", "StatusCode", "TaskKind", "TaskId", "UserId", "AccountId"],
  provider_calls: ["Timestamp", "TraceId", "ServiceName", "Environment", "Provider", "Operation", "Host", "Status", "DurationMs", "Failed", "TaskKind", "TaskId"],
  task_mirror: ["Id", "Kind", "Key", "State", "AccountId", "SubjectType", "SubjectId", "RunAt", "Attempts", "Runs", "Code", "WaitReason", "CausedBy", "TraceId", "CreatedAt", "UpdatedAt", "SettledAt"],
  switch_changes: ["Key", "Enabled", "PreviousEnabled", "Reason", "UserId", "CreatedAt"],
  spans: ["Timestamp", "TraceId", "SpanId", "ParentSpanId", "SpanName", "SpanKind", "ServiceName", "Environment", "Duration", "StatusCode", "HttpRoute", "HttpStatus", "DbStatement", "PeerHost", "TaskKind", "UserId", "AccountId", "SpanAttributes"],
  logs: ["Timestamp", "TraceId", "SeverityText", "ServiceName", "Environment", "Kind", "Body", "Operation", "Outcome", "Status", "Method", "Route", "DurationMs", "DbQueries", "TaskKind", "TaskId", "UserId", "AccountId", "LogAttributes"],
  metrics_gauge: ["TimeUnix", "MetricName", "MetricUnit", "ServiceName", "Environment", "Attributes", "Value"],
  metrics_sum: ["TimeUnix", "MetricName", "ServiceName", "Environment", "Attributes", "Value", "Added", "AggregationTemporality", "StartUnix"],
  metrics_histogram: ["TimeUnix", "MetricName", "ServiceName", "Environment", "Attributes", "Count", "Sum", "NewCount", "NewSum", "BucketCounts", "ExplicitBounds", "AggregationTemporality", "StartUnix"],
  req_1m: ["Minute", "Environment", "ServiceName", "Method", "Route", "StatusClass", "Outcome", "Requests", "Duration", "Quantiles"],
  task_1m: ["Minute", "Environment", "TaskKind", "Outcome", "Attempts", "Duration", "Quantiles"],
  query_1m: ["Minute", "Environment", "ServiceName", "Hash", "Statement", "Operation", "Calls", "Errors", "Duration"],
  trace_index: ["TraceId", "Environment", "Day", "Start", "End", "Spans", "Errors", "Services"],
  run_events: ["Timestamp", "Environment", "TaskId", "TaskKind", "Said", "Settled", "Failed", "Outcome", "TaskKey", "Subject", "AccountId", "RunAt", "Worker", "Reason", "TraceId"],
  edges_5m: ["Bucket", "Environment", "Caller", "Callee", "CalleeKind", "Calls", "Errors"],
});

export type ConsoleColumn = { name: string; /** As the store writes it: `LowCardinality(String)`. Empty: it could not be asked. */ type: string };
/** The same tables, each column with its type. */
export async function consoleTables(): Promise<Record<string, ConsoleColumn[]>> {
  const rows = await query<{ of: string; name: string; type: string }>("SELECT table AS of, name, type FROM system.columns WHERE database = currentDatabase() AND table IN {tables:Array(String)}", { params: { tables: Object.keys(CONSOLE_TABLES) } }).catch(() => []);
  const types = new Map(rows.map(({ of, name, type }) => [`${of}.${name}`, type]));
  return Object.fromEntries(Object.entries(CONSOLE_TABLES).map(([table, columns]) => [table, columns.map((name) => ({ name, type: types.get(`${table}.${name}`) ?? "" }))]));
}

export function checkConsoleSql(sql: string) {
  const clean = sql.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ").trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(clean)) throw new HttpError(400, "Only SELECT queries run here.");
  if (clean.includes(";")) throw new HttpError(400, "Run one statement at a time.");
  const { tables, compared, unclear, given } = readTables(clean);
  const unknown = (name: string) => new HttpError(400, `Unknown table ${name}. You can read: ${Object.keys(CONSOLE_TABLES).join(", ")}.`);
  const isGiven = (name: string, frame?: Frame) => given.some((one) => one.name === name && (!frame || isWithin(frame, one.frame)));
  for (const { name, before, frame } of tables) {
    const whole = [...before, name].join(".");
    if (!(before.length === 0 && isGiven(name, frame)) && !Object.hasOwn(CONSOLE_TABLES, whole)) throw unknown(whole);
  }
  for (const { name, before, isAlone } of compared) if (before.some((part) => /^(system|information_schema)$/i.test(part)) || (isAlone && !before.length && !isGiven(name) && !Object.hasOwn(CONSOLE_TABLES, name))) throw unknown([...before, name].join("."));
  if (unclear.length) throw new HttpError(400, `Name the table itself: ${unclear[0]} cannot be read here.`);
  if (/\b(url|file|s3|remote|remoteSecure|mysql|postgresql|input|hdfs|azureBlobStorage|cluster|executable)\s*\(/i.test(clean)) throw new HttpError(400, "Table functions are not allowed here.");
  if (/system\./i.test(clean)) throw new HttpError(400, "System tables are not available here.");
  return clean;
}

export type ConsoleResult = { rows: Record<string, Json>[]; columns: { name: string; type: string }[]; elapsed: number; rowsRead: number };

/** For SQL that someone just typed, see `typingSql`. The SQL of a dashboard is also read by people who see aliases. */
export async function runConsole(input: ScopeInput & { sql: string }): Promise<ConsoleResult> {
  const scope = scopeOf(input, 60);
  const expanded = input.sql
    .replace(/\$__timeFilter\(([\w.]+)\)/g, (_, column) => `${column} >= toDateTime64({from:String}, 3) AND ${column} < toDateTime64({to:String}, 3)`)
    .replace(/\$__bucket\(([\w.]+)\)/g, (_, column) => `toUnixTimestamp(toStartOfInterval(${column}, toIntervalSecond(${scope.bucket}))) * 1000`)
    .replace(/\$__env\b/g, "{env:String}");
  const sql = checkConsoleSql(expanded);
  const result = await queryWithStats<Record<string, Json>>(sql, { params: { from: dt(scope.from), to: dt(scope.to), env: scope.env }, timeout: 10, maxRows: 10_000, readonly: true, aliases: true });
  return { rows: result.data, columns: result.meta, elapsed: Math.round(result.statistics.elapsed * 1000), rowsRead: result.statistics.rows_read };
}

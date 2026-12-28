import { ownNames } from "../lib/own-names.ts";
import { databaseFigures } from "../database-figures.ts";
import { query } from "../lib/clickhouse.ts";
import { tableOf } from "../lib/said-calls.ts";
import { minuteWhere, previousMinutes } from "./backend.ts";
import { bucketOf, bucketTimes, dt, HttpError, scopeOf, scopeParams, where, type Scope, type ScopeInput } from "./http.ts";
import { type Place } from "./parts.ts";
import { changeOf, codeAt, FEWEST, heardWhole, lateOf, linedOn, MANY_QUERIES, minutesOf, momentsFor, MS, type RouteFault, type Side } from "./routes.ts";

const P95 = "quantilesTDigestMerge(0.5, 0.95)(Quantiles)[2]";
const HASH = "toUInt64OrZero({hash:String})";
/** Who asked: the route, or the kind of job. */
const ENTRY = "if(Kind = 'task', TaskKind, concat(Method, ' ', Route))";
const ENTRY_LOGS = "Environment = {env:String} AND Kind IN ('request', 'task')";
/** How often one call runs a statement is read from the last minutes: it is one figure, and spans are many. */
const LATEST = 15 * 60_000;

export type StatementFault = RouteFault | { kind: "stuck"; took: number; n: number };
/** `usual` is the median run, `longest` the longest one and `held` how many took over a second. */
type Facts = { calls: number; failed: number; each: number; usual: number; lateCalls: number; lateFailed: number; lateUsual: number; beforeUsual: number; times: number; longest: number; held: number };
/**
 * What is wrong with a statement now, the worst first. Failing: three errors and one in a hundred, lately. Queries: the usual call runs it
 * ten times or more, for 30 ms in all. Slower: its median is half as long again as earlier in the period, by 20 ms or more.
 * Stuck: a run took a second or more, over twenty times the usual one. It waited for something, a lock most often, and we never say which.
 */
const isRepeated = (times: number, each: number) => times >= MANY_QUERIES && times * each >= 30;
export function statementFault(one: Facts): StatementFault | null {
  if (one.lateFailed >= 3 && one.lateFailed >= one.lateCalls * 0.01) return { kind: "failing", n: one.failed };
  if (isRepeated(one.times, one.each)) return { kind: "queries", n: one.times };
  if (one.lateCalls >= FEWEST && one.calls - one.lateCalls >= FEWEST && one.lateUsual >= one.beforeUsual * 1.5 && one.lateUsual - one.beforeUsual >= 20) return { kind: "slower", times: one.lateUsual / one.beforeUsual };
  if (one.longest >= 1000 && one.longest >= one.usual * 20) return { kind: "stuck", took: one.longest, n: one.held };
  return null;
}
const RANK = { failing: 4, queries: 3, slower: 2, stuck: 1 } as const;
const TOTALS = (late: string) => `sum(Calls) AS calls, sum(Errors) AS failed, sum(Duration) AS total, sum(Duration) / greatest(sum(Calls), 1) AS each, sumIf(Calls, ${late}) AS lateCalls, sumIf(Errors, ${late}) AS lateFailed,
  quantilesTDigestMerge(0.5, 0.95)(Quantiles)[1] AS usual, quantilesTDigestMergeIf(0.5, 0.95)(Quantiles, ${late})[1] AS lateUsual, quantilesTDigestMergeIf(0.5, 0.95)(Quantiles, NOT ${late})[1] AS beforeUsual`;
const LONGEST = "max(Duration) / 1e6 AS longest, count() AS held";
const LATE = "Minute >= toDateTime64({late:String}, 3)";
const paramsOf = (scope: Scope) => ({ ...scopeParams(scope), late: dt(lateOf(scope)), latest: dt(Math.max(scope.from, scope.to - LATEST)), prevFrom: dt(scope.from - (scope.to - scope.from)) });
const LATEST_SPANS = (scope: Scope) => `${where(scope)} AND Timestamp >= toDateTime64({latest:String}, 3) AND DbStatement != ''`;

const ENGINES: Record<string, string> = ownNames({ postgresql: "Postgres", postgres: "Postgres", mysql: "MySQL", mariadb: "MariaDB", sqlite: "SQLite", mssql: "SQL Server", "microsoft.sql_server": "SQL Server", mongodb: "MongoDB", clickhouse: "ClickHouse", cockroachdb: "CockroachDB", redis: "Redis", valkey: "Valkey", memcached: "Memcached", dragonfly: "Dragonfly" });
export const engineName = (system: string) => ENGINES[system] ?? system;

export async function statementList(input: ScopeInput) {
  const scope = scopeOf(input, 60);
  const params = paramsOf(scope);
  const [rows, long, again, series, [before], pool, [engine], held] = await Promise.all([
    query<Omit<Facts, "times" | "longest" | "held"> & { hash: string; statement: string; total: number }>(`SELECT toString(Hash) AS hash, any(Statement) AS statement, ${TOTALS(LATE)} FROM query_1m WHERE ${minuteWhere(scope)} GROUP BY Hash ORDER BY total DESC LIMIT 5000`, { params }),
    query<{ hash: string; longest: number; held: number }>(`SELECT toString(DbStatementHash) AS hash, ${LONGEST} FROM spans WHERE ${where(scope)} AND DbStatement != '' AND Duration >= 1000000000 GROUP BY hash`, { params }),
    query<{ hash: string; times: number }>(`SELECT toString(hash) AS hash, quantileExact(0.5)(n) AS times FROM (SELECT DbStatementHash AS hash, TraceId, count() AS n FROM spans WHERE ${LATEST_SPANS(scope)} AND TraceId != '' GROUP BY hash, TraceId) GROUP BY hash HAVING times > 1`, { params }),
    query<{ t: number; calls: number; failed: number; each: number }>(`SELECT ${bucketOf("Minute")} AS t, sum(Calls) AS calls, sum(Errors) AS failed, sum(Duration) / greatest(sum(Calls), 1) AS each FROM query_1m WHERE ${minuteWhere(scope)} GROUP BY t`, { params }),
    query<{ first: number; calls: number; each: number }>(`SELECT ${MS("min(Minute)")} AS first, sum(Calls) AS calls, sum(Duration) / greatest(sum(Calls), 1) AS each FROM query_1m WHERE ${previousMinutes(scope)}`, { params }),
    query<{ t: number; used: number; open: number }>(
      `SELECT t, sumIf(value, state = 'used') AS used, sum(value) AS open FROM (SELECT ${bucketOf("TimeUnix")} AS t, Attributes['state'] AS state, Attributes['service.instance.id'] AS machine, avg(Value) AS value
       FROM metrics_gauge WHERE ${where(scope, "TimeUnix")} AND MetricName = 'db.client.connection.count' GROUP BY t, state, machine) GROUP BY t`,
      { params },
    ),
    query<{ name: string }>(`SELECT SpanAttributes['db.system'] AS name FROM spans WHERE ${LATEST_SPANS(scope)} AND SpanAttributes['db.system'] != '' LIMIT 1`, { params }),
    databaseFigures(scope),
  ]);
  const minutes = minutesOf(scope);
  const longest = new Map(long.map((row) => [row.hash, row]));
  const times = new Map(again.map((row) => [row.hash, row.times]));
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const calls = rows.reduce((sum, row) => sum + row.calls, 0);
  const list = rows.map((row) => ({
    hash: row.hash, statement: row.statement.trim(), table: tableOf(row.statement), reads: /^\s*(select|with|show|explain)\b/i.test(row.statement),
    perMinute: row.calls / minutes, each: row.each, share: total ? row.total / total : 0, failed: row.failed,
    fault: statementFault({ longest: 0, held: 0, ...longest.get(row.hash), ...row, times: times.get(row.hash) ?? 0 }),
  }));
  list.sort((a, b) => (b.fault ? RANK[b.fault.kind] : 0) - (a.fault ? RANK[a.fault.kind] : 0) || b.share - a.share);
  const slots = bucketTimes(scope);
  const lined = linedOn(slots);
  const connections = pool.toSorted((a, b) => a.t - b.t).at(-1);
  return {
    engine: ENGINES[engine?.name ?? ""] ?? "The database",
    rows: list,
    calls: calls / minutes, each: calls ? total / calls : 0, failed: rows.reduce((sum, row) => sum + row.failed, 0),
    previous: before?.calls && heardWhole(before.first, scope) ? { calls: before.calls / minutes, each: before.each } : null,
    connections: connections ? { used: connections.used, open: connections.open } : null,
    holds: held?.now ?? null,
    series: { holds: held?.series ?? { size: [], deadlocks: [], cached: [] }, calls: lined(series, (row) => row.calls, 0), each: lined(series, (row): number | null => row.each, null), failed: lined(series, (row) => row.failed, 0), connections: lined(pool, (row): number | null => row.used, null) },
  };
}
export type StatementList = Awaited<ReturnType<typeof statementList>>;
export type StatementRow = StatementList["rows"][number];

export type RunsOrder = "slow" | "failed" | "latest" | "rows";
const ORDER: Record<RunsOrder, { of?: string; by: string }> = { slow: { by: "took DESC" }, failed: { of: "AND StatusCode = 'Error'", by: "at DESC" }, latest: { by: "at DESC" }, rows: { by: "rows DESC, took DESC" } };
/** Enough calls to say who asks. A busy statement is read on a share of its traces, and counted back. */
const ENOUGH = 40_000;
/** So many requests are listed, each by the first of its calls: one that runs it thirty times would fill the list alone. */
const LISTED = 50;

export async function statementPage(input: ScopeInput & { hash: string; runs?: RunsOrder }) {
  const ONE = `Hash = ${HASH}`;
  const runsOf = input.runs ?? "slow";
  const whole = scopeOf(input, 60);
  const [{ calls: ran } = { calls: 0 }] = await query<{ calls: number }>(`SELECT sum(Calls) AS calls FROM query_1m WHERE ${minuteWhere(whole)} AND ${ONE}`, { params: { ...paramsOf(whole), hash: input.hash } });
  if (!ran) throw new HttpError(404, "This query did not run in this period.");
  const scope = scopeOf(input, momentsFor(ran));
  const params = { ...paramsOf(scope), hash: input.hash };
  const MINE = `${where(scope)} AND DbStatement != '' AND DbStatementHash = ${HASH}`;
  const [[all], [before], [every], series] = await Promise.all([
    query<Omit<Facts, "times" | "longest" | "held"> & { statement: string; total: number; p95: number }>(`SELECT any(Statement) AS statement, ${P95} AS p95, ${TOTALS(LATE)} FROM query_1m WHERE ${minuteWhere(scope)} AND ${ONE}`, { params }),
    query<{ first: number; calls: number; each: number; share: number }>(`SELECT ${MS(`minIf(Minute, ${ONE})`)} AS first, sumIf(Calls, ${ONE}) AS calls, sumIf(Duration, ${ONE}) / greatest(calls, 1) AS each, sumIf(Duration, ${ONE}) / greatest(sum(Duration), 0.001) AS share FROM query_1m WHERE ${previousMinutes(scope)}`, { params }),
    query<{ total: number }>(`SELECT sum(Duration) AS total FROM query_1m WHERE ${minuteWhere(scope)}`, { params }),
    query<{ t: number; calls: number; failed: number; each: number; p95: number; share: number }>(`SELECT ${bucketOf("Minute")} AS t, sumIf(Calls, ${ONE}) AS calls, sumIf(Errors, ${ONE}) AS failed, sumIf(Duration, ${ONE}) / greatest(calls, 1) AS each, quantilesTDigestMergeIf(0.5, 0.95)(Quantiles, ${ONE})[2] AS p95, sumIf(Duration, ${ONE}) / greatest(sum(Duration), 0.001) AS share FROM query_1m WHERE ${minuteWhere(scope)} GROUP BY t`, { params }),
  ]);
  if (!all?.calls) throw new HttpError(404, "This query did not run in this period.");
  const some = Math.max(1, Math.ceil(all.calls / ENOUGH));
  const asked = some > 1 ? `AND cityHash64(TraceId) % ${some} = 0` : "";
  const [versions, callers, runs, places, [spread], rows, [failure], [long]] = await Promise.all([
    query<Side & { version: string; at: number }>(`SELECT ServiceVersion AS version, ${MS("min(Timestamp)")} AS at, count() AS calls, countIf(StatusCode = 'Error') AS failed, quantileTDigest(0.95)(Duration) / 1e6 AS p95, count() / uniq(TraceId) AS queries FROM spans WHERE ${MINE} AND ServiceVersion != '' GROUP BY version ORDER BY at DESC LIMIT 10`, { params }),
    query<{ entry: string; job: number; part: number; times: number }>(
      `SELECT l.entry AS entry, l.job AS job, sum(s.n) / sum(sum(s.n)) OVER () AS part, quantileExact(0.5)(s.n) AS times FROM (SELECT TraceId, count() AS n FROM spans WHERE ${MINE} ${asked} GROUP BY TraceId) AS s
       INNER JOIN (SELECT TraceId, any(${ENTRY}) AS entry, any(Kind = 'task') AS job FROM logs WHERE ${where(scope)} AND ${ENTRY_LOGS} ${asked} AND TraceId IN (SELECT TraceId FROM spans WHERE ${MINE} ${asked}) GROUP BY TraceId) AS l ON s.TraceId = l.TraceId GROUP BY entry, job ORDER BY part DESC LIMIT 20`,
      { params },
    ),
    query<{ trace: string; at: number; took: number; failed: number; rows: number }>(`SELECT * FROM (SELECT TraceId AS trace, ${MS("Timestamp")} AS at, Duration / 1e6 AS took, StatusCode = 'Error' AS failed, toUInt64OrZero(SpanAttributes['db.response.returned_rows']) AS rows FROM spans WHERE ${MINE} ${ORDER[runsOf].of ?? ""} ORDER BY ${ORDER[runsOf].by} LIMIT ${LISTED * 100}) ORDER BY ${ORDER[runsOf].by} LIMIT 1 BY trace LIMIT ${LISTED}`, { params }),
    query<Place & { n: number }>(
      `SELECT if(SpanAttributes['code.file.path'] != '', SpanAttributes['code.file.path'], SpanAttributes['code.filepath']) AS path, toUInt32OrZero(if(SpanAttributes['code.line.number'] != '', SpanAttributes['code.line.number'], SpanAttributes['code.lineno'])) AS line,
       any(if(SpanAttributes['code.function.name'] != '', SpanAttributes['code.function.name'], SpanAttributes['code.function'])) AS name, count() AS n FROM spans WHERE ${MINE} AND Timestamp >= toDateTime64({latest:String}, 3) AND path != '' GROUP BY path, line ORDER BY n DESC LIMIT 5`,
      { params },
    ),
    query<{ times: number }>(`SELECT quantileExact(0.5)(n) AS times FROM (SELECT count() AS n FROM spans WHERE ${MINE} AND Timestamp >= toDateTime64({latest:String}, 3) GROUP BY TraceId)`, { params }),
    query<{ t: number; rows: number; known: number }>(`SELECT ${bucketOf("Timestamp")} AS t, avg(toFloat64OrZero(SpanAttributes['db.response.returned_rows'])) AS rows, count() AS known FROM spans WHERE ${MINE} AND SpanAttributes['db.response.returned_rows'] != '' ${asked} GROUP BY t`, { params }),
    query<{ text: string }>(`SELECT StatusMessage AS text FROM spans WHERE ${MINE} AND StatusCode = 'Error' AND StatusMessage != '' ORDER BY Timestamp DESC LIMIT 1`, { params }),
    query<{ longest: number; held: number }>(`SELECT ${LONGEST} FROM spans WHERE ${MINE} AND Duration >= 1000000000`, { params }),
  ]);
  const change = changeOf(versions, scope.from);
  /** Nobody ran it before this release. */
  const born = versions.length === 1 && !before?.calls && versions[0]!.at > scope.from + 2 * scope.bucket * 1000 ? { version: versions[0]!.version, at: versions[0]!.at } : null;
  const out = born ?? change;
  const listed = { params: { ...params, traces: [...new Set(runs.map(({ trace }) => trace))] } };
  const [from, again, sides] = await Promise.all([
    runs.length ? query<{ trace: string; entry: string; job: number }>(`SELECT TraceId AS trace, any(${ENTRY}) AS entry, any(Kind = 'task') AS job FROM logs WHERE ${ENTRY_LOGS} AND TraceId IN {traces:Array(String)} GROUP BY trace`, listed) : [],
    runs.length ? query<{ trace: string; times: number }>(`SELECT TraceId AS trace, count() AS times FROM spans WHERE ${MINE} AND TraceId IN {traces:Array(String)} GROUP BY trace`, listed) : [],
    out ? query<{ since: number; first: number; calls: number; each: number; share: number }>(`SELECT Minute >= toStartOfMinute(toDateTime64({out:String}, 3)) AS since, ${MS("min(Minute)")} AS first, sumIf(Calls, ${ONE}) AS calls, sumIf(Duration, ${ONE}) / greatest(calls, 1) AS each, sumIf(Duration, ${ONE}) / greatest(sum(Duration), 0.001) AS share FROM query_1m WHERE ${minuteWhere(scope)} GROUP BY since`, { params: { ...params, out: dt(out.at) } }) : [],
  ]);
  const entries = new Map(from.map((one) => [one.trace, one]));
  const together = new Map(again.map((one) => [one.trace, one.times]));
  /** What it did a minute on one side of the release, from the first minute anything was heard there. */
  const sideOf = (since: 0 | 1) => {
    const side = sides.find((one) => Number(one.since) === since);
    return side?.calls ? { perMinute: side.calls / Math.max(1, ((since ? scope.to : out!.at) - side.first) / 60_000), each: side.each, share: side.share } : null;
  };
  const after = sideOf(1);
  const minutes = minutesOf(scope);
  const slots = bucketTimes(scope);
  const lined = linedOn(slots);
  const known = rows.reduce((sum, row) => sum + row.known, 0);
  return {
    hash: input.hash, statement: all.statement.trim(), table: tableOf(all.statement),
    perMinute: all.calls / minutes, each: all.each, p95: all.p95, failed: all.failed, calls: all.calls, share: every?.total ? all.total / every.total : 0,
    /** What one run brings back, when the driver says it. */
    rows: known ? rows.reduce((sum, row) => sum + row.rows * row.known, 0) / known : null,
    previous: before && before.calls >= FEWEST && heardWhole(before.first, scope) ? { perMinute: before.calls / minutes, each: before.each, share: before.share } : null,
    fault: statementFault({ ...all, longest: long?.longest ?? 0, held: long?.held ?? 0, times: spread?.times ?? 0 }),
    change, born,
    /** The last release of the period that runs it, and what it does on each side of it. `before` is null when nobody ran it then. */
    release: out && after ? { version: out.version, at: out.at, before: sideOf(0), after } : null,
    releases: versions.filter(({ at }) => at > scope.from + scope.bucket * 1000).map(({ version, at }) => ({ version, at })),
    failure: failure?.text ?? null,
    start: slots[0] ?? scope.from, step: scope.bucket * 1000,
    series: {
      calls: lined(series, (row) => row.calls, 0), failed: lined(series, (row) => row.failed, 0), share: lined(series, (row) => row.share, 0),
      each: lined(series, (row): number | null => (row.calls ? row.each : null), null), p95: lined(series, (row): number | null => (row.calls ? row.p95 : null), null), rows: lined(rows, (row): number | null => row.rows, null),
    },
    /** Traces are not kept as long as counts are: each has its part of every call. */ callers: callers.map(({ part, job, ...one }) => ({ ...one, job: Boolean(job), perMinute: (part * all.calls) / minutes, isRepeated: isRepeated(one.times, all.each) })),
    /** Which calls these are: the page keeps the last list out while the next one comes. */ listed: runsOf,
    list: runs.map(({ failed, ...run }) => ({ ...run, /** How often the same request, or the same run of a job, ran it. */ times: together.get(run.trace) ?? 1, isRepeated: isRepeated(together.get(run.trace) ?? 1, all.each), failed: Boolean(failed), entry: entries.get(run.trace)?.entry ?? "", job: Boolean(entries.get(run.trace)?.job) })),
    places: await Promise.all(places.slice(0, 2).map(async ({ n, ...place }) => ({ ...place, n, source: await codeAt(place, versions[0]?.version) }))),
  };
}
export type StatementPage = Awaited<ReturnType<typeof statementPage>>;
export type StatementRun = StatementPage["list"][number];

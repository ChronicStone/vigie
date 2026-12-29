import { callOf } from "../answers/time-lanes.ts";
import { issueSql } from "../state/grouping.ts";
import { linesOf } from "../definitions/known.ts";
import { accountName, loadPeople, personName } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { sourceAround } from "../lib/source.ts";
import { readable } from "../state/readable.ts";
import { minuteWhere, previousMinutes } from "./backend.ts";
import { bucketOf, bucketTimes, dt, HttpError, MS, scopeOf, scopeParams, where, type Scope, type ScopeInput } from "./http.ts";
import { titleOf } from "./issues.ts";
import { OWN, ownOf, type Parts, partsOf, type Place, stepsOf, WAITS, waitsOf } from "./parts.ts";
import { type IssueDb } from "./reliability.ts";
import { heldMinutes, underPressure } from "./route-pressure.ts";
import { keptOf, traceLanes } from "./time-lanes.ts";
import { readTrace } from "./traces.ts";

const P95 = "quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)[2]";
/** What a route does now is read from its last calls: what it did this morning must not hide it. */
const LAST_CALLS = 24;
/** Enough calls to compare a route with itself. */
export const FEWEST = 20;
export const MANY_QUERIES = 10;

export type RouteFault = { kind: "failing"; n: number } | { kind: "queries"; n: number } | { kind: "slower"; times: number };
type RouteFacts = { calls: number; failed: number; lateCalls: number; lateFailed: number; lateP95: number; beforeP95: number; most: number; took: number; database: number };

/**
 * What is wrong with a route now, the worst first. Failing: three errors and one call in a hundred, lately, or, for a
 * route that few people call, three errors in the period and still one call in twenty. Queries: its usual call runs
 * one statement ten times or more, for over a fifth of its time and 30 ms. Slower: half as long again as earlier in the period, by 50 ms or more.
 */
export function faultOf(route: RouteFacts): RouteFault | null {
  if ((route.lateFailed >= 3 && route.lateFailed >= route.lateCalls * 0.01) || (route.lateFailed >= 1 && route.failed >= 3 && route.lateFailed >= route.lateCalls * 0.05)) return { kind: "failing", n: route.failed };
  if (route.most >= MANY_QUERIES && route.database > Math.max(30, route.took * 0.2)) return { kind: "queries", n: route.most };
  if (route.lateCalls >= FEWEST && route.calls - route.lateCalls >= FEWEST && route.lateP95 >= route.beforeP95 * 1.5 && route.lateP95 - route.beforeP95 >= 50) return { kind: "slower", times: route.lateP95 / route.beforeP95 };
  return null;
}
const RANK = { failing: 3, queries: 2, slower: 1 } as const;

/** "Was 0.1 a minute" is false when the period before was not heard from its start: a new install, a new route. */
export const heardWhole = (first: number, scope: Scope) => first < scope.from - (scope.to - scope.from) * 0.8;
export const minutesOf = (scope: Scope) => Math.max(1, (scope.to - scope.from) / 60_000);
/** The last sixth of the period, and never less than a quarter of an hour. */
export const lateOf = (scope: Scope) => Math.max(scope.from, scope.to - Math.max(15 * 60_000, (scope.to - scope.from) / 6));

export async function routeList(input: ScopeInput) {
  const scope = scopeOf(input, 24);
  const params = { ...scopeParams(scope), late: dt(lateOf(scope)) };
  const late = "Minute >= toDateTime64({late:String}, 3)";
  const digest = (when: string) => `quantilesTDigestMergeIf(0.5, 0.95, 0.99)(Quantiles, ${when})[2]`;
  const sample = `SELECT TraceId, Method, Route, DurationMs, ServiceName, DbQueries AS asked FROM logs WHERE ${where(scope)} AND Kind = 'request' AND Route != '' AND TraceId != '' ORDER BY Timestamp DESC LIMIT ${LAST_CALLS} BY Method, Route`;
  const [rows, waits, [others]] = await Promise.all([
    query<{ method: string; route: string; p95: number } & Pick<RouteFacts, "calls" | "failed" | "lateCalls" | "lateFailed" | "lateP95" | "beforeP95">>(
      `SELECT Method AS method, Route AS route, sum(Requests) AS calls, ${P95} AS p95, sumIf(Requests, StatusClass >= 500) AS failed, sumIf(Requests, ${late}) AS lateCalls, sumIf(Requests, StatusClass >= 500 AND ${late}) AS lateFailed, ${digest(late)} AS lateP95, ${digest(`NOT ${late}`)} AS beforeP95
       FROM req_1m WHERE ${minuteWhere(scope)} AND Route != '' GROUP BY method, route ORDER BY calls DESC LIMIT 2000`,
      { params },
    ),
    query<{ method: string; route: string; took: number; database: number; provider: number; cache: number; most: number }>(
      `SELECT Method AS method, Route AS route, avg(DurationMs) AS took, avg(${OWN.database}) AS database, avg(w.provider) AS provider, avg(w.cache) AS cache, quantileExact(0.5)(${OWN.most}) AS most
       FROM (SELECT *, max(asked) OVER (PARTITION BY ServiceName) > 0 AS told FROM (${sample})) AS s LEFT JOIN (${WAITS(`SELECT TraceId FROM (${sample})`)}) AS w ON w.trace = s.TraceId GROUP BY method, route`,
      { params },
    ),
    query<{ refused: number; unknown: number }>(`SELECT countIf(Outcome = 'denied') AS refused, countIf(Route = '') AS unknown FROM logs WHERE ${where(scope)} AND Kind = 'request'`, { params }),
  ]);
  const now = new Map(waits.map((row) => [`${row.method} ${row.route}`, row]));
  const minutes = minutesOf(scope);
  const list = rows.map(({ method, route, calls, p95, failed, ...late }) => {
    const id = `${method} ${route}`;
    const seen = now.get(id);
    const took = seen?.took ?? 0;
    return { id, method, route, calls, perMinute: calls / minutes, p95, failed: failed / calls, parts: partsOf(took, seen ?? {}), took, fault: faultOf({ calls, failed, ...late, most: seen?.most ?? 0, took, database: seen?.database ?? 0 }) };
  });
  list.sort((a, b) => (b.fault ? RANK[b.fault.kind] : 0) - (a.fault ? RANK[a.fault.kind] : 0) || b.calls * b.took - a.calls * a.took);
  return { rows: list, refused: others?.refused ?? 0, unknown: others?.unknown ?? 0 };
}
export type RouteRow = Awaited<ReturnType<typeof routeList>>["rows"][number];

/** What the app turned away, and the addresses nobody serves. */
export async function turnedAway(input: ScopeInput & { which: "refused" | "unknown" }) {
  const scope = scopeOf(input);
  const what = input.which === "refused" ? "Outcome = 'denied'" : "Route = ''";
  return query<{ method: string; path: string; why: string; n: number; last: number; from: number }>(
    `SELECT Method AS method, if(Route != '', Route, LogAttributes['path']) AS path, LogAttributes['reason'] AS why, count() AS n, ${MS("max(Timestamp)")} AS last, uniqExactIf(if(AccountId != '', AccountId, UserId), AccountId != '' OR UserId != '') AS from
     FROM logs WHERE ${where(scope)} AND Kind = 'request' AND ${what} GROUP BY method, path, why ORDER BY n DESC LIMIT 1000`,
    { params: scopeParams(scope) },
  );
}
export type TurnedAway = Awaited<ReturnType<typeof turnedAway>>[number];

export type Side = { calls: number; failed: number; p95: number; queries: number };
const share = (side: Side) => side.failed / side.calls;
/** Four failures in 300 calls after none in 250 is luck. The gap must be three times what luck makes, or an hour with one bad moment is a bad release. */
function moreThanLuck(before: Side, after: Side) {
  const pooled = (before.failed + after.failed) / (before.calls + after.calls);
  return share(after) - share(before) >= 3 * Math.sqrt(pooled * (1 - pooled) * (1 / before.calls + 1 / after.calls));
}
/** What a release made worse, side against side. */
export const worseThan = (before: Side, after: Side) => ({
  slower: after.p95 >= before.p95 * 1.5 && after.p95 - before.p95 >= 30,
  failing: after.failed >= 3 && share(after) > share(before) * 1.5 + 0.005 && moreThanLuck(before, after),
  queries: after.queries >= before.queries * 2 && after.queries - before.queries >= 5,
});
/** Each side of a release, when both had enough calls to be compared. */
export function changeOf(versions: readonly (Side & { version: string; at: number })[], from: number) {
  const [after, ...older] = versions.toSorted((a, b) => b.at - a.at);
  const before = older[0];
  if (!after || !before || after.at <= from || after.calls < FEWEST || before.calls < FEWEST) return null;
  return { version: after.version, at: after.at, before, after, ...worseThan(before, after) };
}

/** How many moments a chart of this many calls has: with a call or two in each, a line is only noise and holes. */
export const momentsFor = (calls: number) => Math.min(60, Math.max(12, Math.floor(calls / 6)));

/** One value for each moment of the period, and `none` where nothing was read. A time or a share is not said of the step that still fills: two calls of it are not a fall. What began in it has no other step to fall from, and is said. */
export const linedOn = (times: readonly number[], now = Date.now()) => <T extends { t: number }, V>(rows: readonly T[], read: (row: T) => V, none: V) => {
  const by = new Map(rows.map((row) => [row.t, row]));
  const step = times.length > 1 ? times[1]! - times[0]! : 0;
  const over = times.map((t) => (by.has(t) && (none !== null || t + step <= now) ? read(by.get(t)!) : none));
  const last = by.get(times.at(-1)!);
  return last && over.every((value) => value === none) ? over.with(-1, read(last)) : over;
};

export type CallsOrder = "slow" | "failed" | "latest" | "queries";
const ORDER: Record<CallsOrder, string> = { slow: "ORDER BY DurationMs DESC", failed: "AND Status >= 500 ORDER BY Timestamp DESC", latest: "ORDER BY Timestamp DESC", queries: "ORDER BY DbQueries DESC, Timestamp DESC" };
const CALLS = 50;

export async function routePage(input: ScopeInput & { method: string; route: string; calls?: CallsOrder }) {
  const { method, route } = input;
  const whole = scopeOf(input, 60);
  const [{ calls: heard } = { calls: 0 }] = await query<{ calls: number }>(`SELECT sum(Requests) AS calls FROM req_1m WHERE ${minuteWhere(whole)} AND Method = {method:String} AND Route = {route:String}`, { params: { ...scopeParams(whole), method, route } });
  if (!heard) throw new HttpError(404, "Nobody called this route in this period.");
  const scope = scopeOf(input, momentsFor(heard));
  const params = { ...scopeParams(scope), method, route, prevFrom: dt(scope.from - (scope.to - scope.from)), late: dt(lateOf(scope)) };
  const ONE = "Method = {method:String} AND Route = {route:String}";
  const MINE = `${where(scope)} AND Kind = 'request' AND ${ONE}`;
  const SLOT = bucketOf("Timestamp");
  const few = `SELECT TraceId, DurationMs, DbQueries, ${SLOT} AS t FROM logs WHERE ${MINE} AND TraceId != '' ORDER BY cityHash64(TraceId) LIMIT 12 BY t`;
  const lasts = `SELECT TraceId, DbQueries AS asked FROM logs WHERE ${MINE} AND TraceId != '' ORDER BY Timestamp DESC LIMIT ${LAST_CALLS}`;
  // The other routes of its service say whether it tells at all: this one may never ask.
  const TOLD = `(SELECT max(DbQueries) > 0 FROM logs WHERE ${where(scope)} AND Kind = 'request' AND ServiceName IN (SELECT ServiceName FROM req_1m WHERE ${minuteWhere(scope)} AND ${ONE}))`;
  const totals = (when: string) => query<Omit<Side, "queries"> & { first: number }>(`SELECT ${MS("min(Minute)")} AS first, sum(Requests) AS calls, sumIf(Requests, StatusClass >= 500) AS failed, ${P95} AS p95 FROM req_1m WHERE ${when} AND ${ONE}`, { params });
  const late = "Timestamp >= toDateTime64({late:String}, 3)";
  await loadPeople();
  const [[all], [previous], [asked], series, split, versions, releases, calls, latest, statuses, machines, [spread], [problem], held] = await Promise.all([
    totals(minuteWhere(scope)),
    totals(previousMinutes(scope)),
    query<{ queries: number; lateCalls: number; lateFailed: number; lateP95: number; beforeP95: number; hit: number }>(`SELECT avg(DbQueries) AS queries, countIf(${late}) AS lateCalls, countIf(Status >= 500 AND ${late}) AS lateFailed, quantileTDigestIf(0.95)(DurationMs, ${late}) AS lateP95, quantileTDigestIf(0.95)(DurationMs, NOT ${late}) AS beforeP95, uniqExactIf(if(AccountId != '', AccountId, UserId), Status >= 500 AND (AccountId != '' OR UserId != '')) AS hit FROM logs WHERE ${MINE}`, { params }),
    query<{ t: number; calls: number; failed: number; p95: number }>(`SELECT ${bucketOf("Minute")} AS t, sum(Requests) AS calls, sumIf(Requests, StatusClass >= 500) AS failed, ${P95} AS p95 FROM req_1m WHERE ${minuteWhere(scope)} AND ${ONE} GROUP BY t`, { params }),
    query<{ t: number; took: number; queries: number; database: number; provider: number; cache: number }>(`SELECT t, avg(DurationMs) AS took, avg(DbQueries) AS queries, avg(${OWN.database}) AS database, avg(w.provider) AS provider, avg(w.cache) AS cache FROM (SELECT *, DbQueries AS asked, ${TOLD} AS told FROM (${few})) AS s LEFT JOIN (${WAITS(`SELECT TraceId FROM (${few})`)}) AS w ON w.trace = s.TraceId GROUP BY t`, { params }),
    query<Side & { version: string; at: number }>(`SELECT ServiceVersion AS version, ${MS("min(Timestamp)")} AS at, count() AS calls, countIf(Status >= 500) AS failed, quantileTDigest(0.95)(DurationMs) AS p95, avg(DbQueries) AS queries FROM logs WHERE ${MINE} AND ServiceVersion != '' GROUP BY version ORDER BY at DESC LIMIT 10`, { params }),
    query<{ version: string; at: number }>(`SELECT ServiceVersion AS version, ${MS("min(Timestamp)")} AS at FROM logs WHERE ${where(scope)} AND ServiceName IN (SELECT ServiceName FROM req_1m WHERE ${minuteWhere(scope)} AND ${ONE}) AND ServiceVersion != '' GROUP BY version ORDER BY at`, { params }),
    query<{ trace: string; span: string; at: number; took: number; status: number; queries: number; account: string; user: string }>(`SELECT TraceId AS trace, SpanId AS span, ${MS("Timestamp")} AS at, DurationMs AS took, Status AS status, DbQueries AS queries, AccountId AS account, UserId AS user FROM logs WHERE ${MINE} ${ORDER[input.calls ?? "slow"]} LIMIT ${CALLS}`, { params }),
    query<{ trace: string; span: string; at: number; took: number; status: number; queries: number }>(`SELECT TraceId AS trace, SpanId AS span, ${MS("Timestamp")} AS at, DurationMs AS took, Status AS status, DbQueries AS queries FROM logs WHERE ${MINE} AND TraceId != '' ORDER BY Timestamp DESC LIMIT ${LAST_CALLS + 1}`, { params }),
    query<{ status: number; why: string; n: number }>(`SELECT Status AS status, anyIf(LogAttributes['reason'], LogAttributes['reason'] != '') AS why, count() AS n FROM logs WHERE ${MINE} GROUP BY status ORDER BY n DESC LIMIT 12`, { params }),
    query<{ name: string; calls: number; failed: number; p95: number }>(`SELECT InstanceId AS name, count() AS calls, countIf(Status >= 500) AS failed, quantileTDigest(0.95)(DurationMs) AS p95 FROM logs WHERE ${MINE} AND InstanceId != '' AND Timestamp >= toDateTime64({late:String}, 3) GROUP BY name ORDER BY name LIMIT 50`, { params }),
    query<{ most: number; tells: number }>(`SELECT quantileExact(0.5)(${OWN.most}) AS most, any(told) AS tells FROM (SELECT *, ${TOLD} AS told FROM (${lasts})) AS s INNER JOIN (${WAITS(`SELECT TraceId FROM (${lasts})`)}) AS w ON w.trace = s.TraceId`, { params }),
    query<{ fp: string; n: number }>(`SELECT ${issueSql(scope.env)} AS fp, count() AS n FROM logs WHERE ${MINE} AND Fingerprint != '' AND Status >= 500 GROUP BY fp ORDER BY n DESC LIMIT 1`, { params }),
    heldMinutes(scope, params),
  ]);
  if (!all?.calls || !asked) throw new HttpError(404, "Nobody called this route in this period.");

  const times = bucketTimes(scope);
  const lined = linedOn(times);
  const parts = lined(split, (row): Parts | null => partsOf(row.took, row), null);
  const lately = split.toSorted((a, b) => a.t - b.t).at(-1);
  const traces = calls.map(({ trace }) => trace).filter(Boolean);
  const [waits, lines, pressure] = await Promise.all([waitsOf(traces, params), linesOf("request", traces.map((id) => ({ id, names: [`${method} ${route}`, route] })), scope), underPressure(held, MINE, params)]);
  const fault = faultOf({ calls: all.calls, failed: all.failed, ...asked, most: spread?.most ?? 0, took: lately?.took ?? 0, database: lately?.database ?? 0 });

  // One call that shows the fault, by its trace: the last that failed, or the one in the middle of the last ones.
  const kept = await keptOf([...latest, ...calls]);
  const [last, listed] = [latest, calls].map((all) => all.filter(({ trace }) => kept.has(trace)));
  const usual = last!.filter(({ status }) => status < 400).toSorted((a, b) => (fault?.kind === "queries" ? a.queries - b.queries : a.took - b.took));
  const failing = fault?.kind === "failing" && [...last!, ...listed!].find(({ status }) => status >= 500);
  const middle = usual[Math.floor(usual.length / 2)];
  const example = failing || middle || last![0] || listed![0] || latest[0];
  const [story, lanes] = example?.trace ? await Promise.all([readTrace(example.trace), traceLanes(example.trace, example.span)]) : [null, null];
  const call = example ? { trace: example.trace, at: example.at, took: example.took, status: example.status, hasFailed: example.status >= 500, isUsual: example === middle, lanes } : null;

  const issue = problem?.fp ? readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE fingerprint = ?").get(problem.fp) : null;
  const again = story && stepsOf([...callOf(story.spans, example!.span)]).steps.toSorted((a, b) => b.times - a.times)[0];
  const repeated = again && again.times >= MANY_QUERIES ? again : null;
  const version = versions[0]?.version;
  const change = changeOf(versions, scope.from);
  return {
    method, route,
    perMinute: all.calls / minutesOf(scope), calls: all.calls, failed: all.failed, hit: asked.hit, p95: all.p95, queries: asked.queries,
    previous: previous && previous.calls >= FEWEST && heardWhole(previous.first, scope) ? { perMinute: previous.calls / minutesOf(scope), p95: previous.p95, failed: previous.failed / previous.calls } : null,
    fault, change,
    start: times[0] ?? scope.from, step: scope.bucket * 1000,
    series: {
      calls: lined(series, (row) => row.calls, 0), failed: lined(series, (row) => row.failed, 0),
      p95: lined(series, (row): number | null => row.p95, null),
      queries: lined(split, (row): number | null => row.queries, null), parts,
    },
    releases: releases.filter(({ at }) => at > scope.from + scope.bucket * 1000),
    /** Which calls these are: the page keeps the last list out while the next one comes. */ listed: input.calls ?? "slow",
    list: calls.map(({ account, user, span: _, ...one }) => ({ ...one, customer: accountName(account) || personName(user) || account || user, parts: partsOf(one.took, ownOf(waits.get(one.trace), one.queries, Boolean(spread?.tells))), ...lines.get(one.trace) })),
    statuses, machines, pressure, call,
    issue: issue && { fp: issue.fingerprint, title: titleOf(issue), events: problem!.n, source: await sourceAround(issue.stack, version).catch(() => null), stack: issue.stack ?? "" },
    repeated: repeated && { ...repeated, source: repeated.place && (await codeAt(repeated.place, version)) },
  };
}
export type RoutePage = Awaited<ReturnType<typeof routePage>>;

/** The lines around a place a span names, read like the frame of a stack. */
export const codeAt = (place: Place, version: string | undefined) => (place.line ? sourceAround(`    at ${place.name || "here"} (${place.path}:${place.line}:1)`, version).catch(() => null) : null);

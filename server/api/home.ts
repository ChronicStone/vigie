import { config } from "../config.ts";
import { registry } from "../extensions/index.ts";
import { type Params, query } from "../lib/clickhouse.ts";
import { unreached } from "../sending.ts";
import { counters } from "../query/since-start.ts";
import { join, raw, sql, type Sql } from "../query/sql.ts";
import { readable } from "../state/readable.ts";
import { EXT_FAILED, minuteWhere } from "./backend.ts";
import { type Households, households } from "./households.ts";
import { agedSince, clockOf, DAY, FIGURES, GAUGE, lastOf, line, MINUTE, paramsOf, SLOT, type Clock } from "./clock.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { approvalsWaiting } from "../state/approvals.ts";
import { wishOf } from "../state/wish.ts";
import { projectHere } from "./place.ts";
import { type Actor, scopeOf, scopeParams, where, type Scope, type ScopeInput } from "./http.ts";
import { alertHistory } from "../alerts.ts";
import type { AlertRule } from "../../sdk/v1.ts";
import { issueList } from "./issues.ts";
import { GAVE_UP, queueBoard, WENT_THROUGH } from "./queues.ts";

/** What a figure is held against: the same hours, a day or a week before. */
export type Against = "day" | "week";
const BACK: Record<Against, number> = { day: DAY, week: 7 * DAY };
type Asked = ScopeInput & { against?: Against };
/** The same steps, so many days earlier. */
const earlier = (clock: Clock, back: number): Clock => {
  const moved = (scope: Scope) => ({ ...scope, from: scope.from - back, to: scope.to - back });
  return { ...clock, start: clock.start - back, scope: moved(clock.scope), counted: moved(clock.counted) };
};

const sum = (...columns: string[]) => columns.join(", ");
const QUANTILES = "quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)";
const REQUESTS = sum("sum(Requests) AS requests", "sumIf(Requests, StatusClass = 400) AS refused", "sumIf(Requests, StatusClass >= 500) AS failed", `${QUANTILES} AS took`);
type Requests = { requests: number; refused: number; failed: number; took: [number, number, number] };
const JOBS = sum("sumIf(Attempts, Outcome != 'failed') AS finished", "sumIf(Attempts, Outcome = 'failed') AS failed");
type Jobs = { finished: number; failed: number };
const jobsWhere = (scope: Scope) => minuteWhere({ ...scope, services: [] });

/** What the runtime and the libraries count by themselves. What is left was counted by the app on purpose: orders, sign-ups. */
const PLUMBING = "^(http|db|nodejs|v8js|v8|process|system|dns|rpc|messaging|otel|jvm|container|k8s|aws|faas|cache|redis|pg|postgresql|vigie)\\\\.";
const APPS_OWN = raw(`NOT match(MetricName, '${PLUMBING}')`);
/** Whether it measures anything at all, its memory included. */
const sendsMetrics = async (scope: Scope) => (await query(`SELECT 1 FROM (SELECT 1 FROM metrics_gauge WHERE ${where(scope, "TimeUnix")} LIMIT 1 UNION ALL SELECT 1 FROM metrics_sum WHERE ${where(scope, "TimeUnix")} LIMIT 1 UNION ALL SELECT 1 FROM metrics_histogram WHERE ${where(scope, "TimeUnix")} LIMIT 1)`, { params: scopeParams(scope) })).length > 0;
const ofServices = ({ services }: Scope) => (services.length ? [sql`ServiceName IN (${join(services.map((each) => sql`${each}`))})`] : []);
/** What the app counts by itself, and how much more each time. */
const COUNTED = (scope: Scope, cell: number) => counters({ environment: scope.env, from: scope.from, to: scope.to, cell, reads: [] }, [raw("IsMonotonic"), APPS_OWN, ...ofServices(scope)]);
/** A question written in two ways: with names for its period, and with its values kept apart. */
const asked = <Row>(of: Sql, params: Params) => { const { text, params: its } = of.render(); return query<Row>(text, { params: { ...params, ...its } }); };

const said = (name: string) => {
  const words = name.replace(/[._-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** Under this many, a percentage says more about chance than about the app. */
const ENOUGH = 50;
/** The same for one row of a list, which says less. */
const FEW = 20;

/** A customer is an account, and someone without one is a customer of their own: the same count as the page Customers. */
const CUSTOMERS = "uniqExactIf(AccountId, AccountId != '') AS accounts, uniqExactIf(UserId, AccountId = '' AND UserId != '') AS people, groupUniqArrayIf(5000)(UserId, AccountId = '' AND UserId != '') AS some";
type Customers = { accounts: number; people: number; some: string[] };
/** An error of a browser names a person and not their account. Those whose account is known are not one more. */
const counted = ({ accounts, people, some }: Customers, homes: Households) => accounts + people - some.filter((person) => homes.accountOf(person)).length;
async function customersOf(scope: Scope, homes: Households) {
  const [row] = await query<Customers>(`SELECT ${CUSTOMERS} FROM logs WHERE ${where(scope)}`, { params: scopeParams(scope) });
  if (!row) return 0;
  const met = [...new Set(row.some.flatMap((person) => homes.accountOf(person) ?? []))];
  // An account that only its browsers spoke of was here too.
  const [seen] = met.length ? await query<{ n: number }>(`SELECT uniqExact(AccountId) AS n FROM logs WHERE ${where(scope)} AND AccountId IN {met:Array(String)}`, { params: { ...scopeParams(scope), met } }) : [];
  return counted(row, homes) + met.length - (seen?.n ?? 0);
}

const PARTS = 10;
/**
 * Whether the other day was heard as much as this one. An app that is new since yesterday, or a store that was away, would
 * read as growth. A night in which nothing ever comes is no gap: it is one in both.
 */
async function heardAsMuch(scope: Scope, then: Scope) {
  const parts = async ({ from, to, ...rest }: Scope) => {
    const within = { ...rest, from, to };
    // The minutes of jobs do not say of which service they are, so they say nothing about one that was chosen.
    const jobs = within.services.length ? "" : ` UNION ALL SELECT Minute FROM task_1m WHERE ${jobsWhere(within)}`;
    const rows = await query<{ part: number }>(`SELECT DISTINCT intDiv((toUnixTimestamp(Minute) * 1000 - {start:Int64}) * ${PARTS}, {long:Int64}) AS part FROM (SELECT Minute FROM req_1m WHERE ${minuteWhere(within)}${jobs})`, { params: { ...scopeParams(within), start: from, long: Math.max(1, to - from) } });
    return new Set(rows.map(({ part }) => Number(part)));
  };
  const [now, before] = await Promise.all([parts(scope), parts(then)]);
  return now.difference(before).size <= now.size / PARTS;
}

async function totalsOf(scope: Scope, homes: Households, /** The same, for the tables by minute. */ byMinute = scope) {
  const params = scopeParams(scope);
  const minutes = scopeParams(byMinute);
  const [[requests], [jobs], customers, own] = await Promise.all([
    query<Requests>(`SELECT ${REQUESTS} FROM req_1m WHERE ${minuteWhere(byMinute)}`, { params: minutes }),
    query<Jobs>(`SELECT ${JOBS} FROM task_1m WHERE ${jobsWhere(byMinute)}`, { params: minutes }),
    customersOf(scope, homes),
    asked<{ name: string; n: number }>(sql`SELECT MetricName AS name, sum(Added) AS n FROM (${COUNTED(scope, 0)}) GROUP BY name ORDER BY name LIMIT 1`, params),
  ]);
  return { requests: requests?.requests ?? 0, refused: requests?.refused ?? 0, failed: requests?.failed ?? 0, took: requests?.requests ? requests.took : null, finished: jobs?.finished ?? 0, failedJobs: jobs?.failed ?? 0, customers, own: own[0] ? { name: said(own[0].name), n: own[0].n } : null };
}

/** The curve behind each figure. */
async function linesOf(clock: Clock, homes: Households) {
  const params = paramsOf(clock);
  const { scope } = clock;
  const [requests, jobs, customers, own] = await Promise.all([
    requestLines(clock),
    query<Jobs & { slot: number }>(`SELECT ${SLOT("Minute")} AS slot, ${JOBS} FROM task_1m WHERE ${jobsWhere(scope)} GROUP BY slot`, { params }),
    query<Customers & { slot: number }>(`SELECT ${SLOT("Timestamp")} AS slot, ${CUSTOMERS} FROM logs WHERE ${where(scope)} GROUP BY slot`, { params }),
    asked<{ slot: number; n: number }>(sql`SELECT ${raw(SLOT("TimeUnix"))} AS slot, sum(Added) AS n FROM (${COUNTED(scope, clock.step)}) WHERE MetricName = (SELECT min(MetricName) FROM (${COUNTED(scope, 0)})) GROUP BY slot`, params),
  ]);
  return {
    requests,
    jobs: { finished: line(clock, jobs, (row) => row.finished, 0), failed: line(clock, jobs, (row) => row.failed, 0) },
    customers: line(clock, customers, (row) => counted(row, homes), 0),
    own: line(clock, own, (row) => row.n, 0),
  };
}

/** The first level the app reads by itself: a temperature, the players online. Averaged over its instances, at each step. */
async function levelOf(clock: Clock) {
  const { scope } = clock;
  const from = sql`FROM metrics_gauge WHERE ${raw(where(scope, "TimeUnix"))} AND ${APPS_OWN}`;
  const rows = await asked<{ name: string; slot: number; v: number; latest: number }>(sql`SELECT any(MetricName) AS name, ${raw(SLOT("TimeUnix"))} AS slot, avg(Value) AS v, argMax(Value, TimeUnix) AS latest ${from} AND MetricName = (SELECT min(MetricName) ${from}) GROUP BY slot ORDER BY slot`, paramsOf(clock));
  return rows.length ? { name: said(rows[0]!.name), n: rows.at(-1)!.latest, values: line(clock, rows, (row) => row.v, null) } : null;
}

/** An app that was never asked anything and never ran a job: a script, a game, a sensor. What it has is the events it sends. */
async function eventsOnly(clock: Clock, then: Clock) {
  const [row] = await query<{ works: number }>("SELECT (SELECT count() FROM (SELECT 1 FROM req_1m WHERE Environment = {env:String} LIMIT 1)) + (SELECT count() FROM (SELECT 1 FROM task_1m WHERE Environment = {env:String} LIMIT 1)) AS works", { params: { env: clock.scope.env } });
  if (row?.works) return null;
  const count = async (scope: Scope) => (await query<{ n: number }>(`SELECT count() AS n FROM logs WHERE ${where(scope)}`, { params: scopeParams(scope) }))[0]?.n ?? 0;
  const drawn = async (of: Clock) => line(of, await query<{ slot: number; n: number }>(`SELECT ${SLOT("Timestamp")} AS slot, count() AS n FROM logs WHERE ${where(of.scope)} GROUP BY slot`, { params: paramsOf(of) }), (row) => row.n, 0);
  const [now, before, values, past, level, measures] = await Promise.all([count(clock.scope), count(then.scope), drawn(clock), drawn(then), levelOf(clock), sendsMetrics(clock.scope)]);
  // Heard all along that day too, or an app that began in the middle of it would read as growth.
  const heard = (values: readonly (number | null)[]) => values.filter(Boolean).length;
  return { now, before, values, level, measures, past: before && heard(past) >= heard(values) * (1 - 1 / PARTS) ? past : null };
}

/** The figures of the page and the curve behind each one, with the same hours of another day to compare them to. */
export async function homeFigures(input: Asked, clock = clockOf(input, FIGURES)) {
  const params = paramsOf(clock);
  const { scope } = clock;
  const then = earlier(clock, BACK[input.against ?? "week"]);
  // Counted by the minute, the last one of that day is whole, and the one of now is not: it is one of them when half of ours is over.
  const thenToo = { ...then.scope, to: then.scope.to - MINUTE / 2 };
  const homes = await households(input);
  const [now, before, lines, past, whole, releases] = await Promise.all([
    // Up to now, as the pages that list them: a failure of the last minutes is in the figure before it is in the curve.
    totalsOf(scope, homes),
    totalsOf(then.scope, homes, thenToo),
    linesOf(clock, homes),
    linesOf(then, homes),
    heardAsMuch(clock.counted, then.counted),
    // New here: nothing ran it during the same length of time before.
    query<{ version: string; at: number }>(`SELECT ServiceVersion AS version, toUnixTimestamp(min(Timestamp)) * 1000 AS at FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) - toIntervalSecond({span:UInt32}) AND Timestamp <= toDateTime64({to:String}, 3) AND ServiceVersion != '' GROUP BY version HAVING at >= {begin:Int64} ORDER BY at DESC LIMIT 6`, { params: { ...params, span: Math.round((scope.to - scope.from) / 1000), begin: scope.from } }),
  ]);
  const own = now.requests + now.finished + now.failedJobs ? null : await eventsOnly(clock, then);
  const any = now.requests + now.finished + now.failedJobs + now.customers + (own?.now ?? 0) > 0 || (own !== null && (now.own !== null || own.measures));
  // A sensor counts nothing: what it has is what it reads.
  const level = now.own ? null : (own?.level ?? null);
  // The first minute of a new app: all it sent is in the step that is still filling.
  const drawn = [lines.requests.all, lines.jobs.finished, lines.jobs.failed, lines.customers, own?.values ?? [], level?.values ?? []].some((values) => values.some(Boolean));
  if (any && !drawn && clock.full < clock.count) return homeFigures(input, { ...clock, full: clock.count, counted: clock.scope });
  const change = (value: (totals: typeof now) => number, sample: (totals: typeof now) => number) => (whole && sample(before) >= ENOUGH && value(before) > 0 ? value(now) / value(before) - 1 : null);
  return {
    start: clock.start,
    step: clock.step,
    any,
    /** Whether anything ever asked it something, or it ever ran a job. */
    works: own === null,
    totals: { ...now, own: level ? { name: level.name, n: level.n } : now.own, events: own?.now || null },
    /** `own` is read now and then, so it is its last value and not a sum. */
    reads: level !== null,
    changes: {
      requests: change((all) => all.requests, (all) => all.requests),
      failed: change((all) => all.failed / Math.max(1, all.requests), (all) => all.requests),
      took: change((all) => all.took?.[1] ?? 0, (all) => all.requests),
      jobs: change((all) => all.finished, (all) => all.finished),
      own: change((all) => all.own?.n ?? 0, (all) => all.own?.n ?? 0),
      customers: change((all) => all.customers, (all) => all.customers),
      events: own?.past && own.before >= ENOUGH ? own.now / own.before - 1 : null,
    },
    ...lines,
    ...(level && { own: level.values }),
    events: own?.values ?? [],
    /** The same, then. Nothing when it was not heard: a flat line at zero would say that nobody came. */
    past: whole && before.requests + before.finished + before.customers > 0 ? { requests: past.requests.all, failed: past.requests.share, took: past.requests.p95, jobs: past.jobs.finished, own: past.own, customers: past.customers, events: [] } : own?.past ? { requests: [], failed: [], took: [], jobs: [], own: past.own, customers: past.customers, events: own.past } : null,
    releases: releases.toReversed(),
  };
}

async function requestLines(clock: Clock, only?: { method: string; route: string }) {
  const rows = await query<Requests & { slot: number }>(`SELECT ${SLOT("Minute")} AS slot, ${REQUESTS} FROM req_1m WHERE ${minuteWhere(clock.scope)}${only ? " AND Method = {method:String} AND Route = {route:String}" : ""} GROUP BY slot`, { params: { ...paramsOf(clock), ...only } });
  const took = (which: 0 | 1 | 2) => line(clock, rows, (row) => (row.requests ? row.took[which] : null), null);
  return {
    all: line(clock, rows, (row) => row.requests, 0),
    refused: line(clock, rows, (row) => row.refused, 0),
    failed: line(clock, rows, (row) => row.failed, 0),
    share: line(clock, rows, (row) => (row.requests ? (row.failed / row.requests) * 100 : null), null),
    p50: took(0),
    p95: took(1),
    p99: took(2),
  };
}

/** The same curves for one route, on the same steps. */
export async function homeRoute(input: Asked & { method: string; route: string }) {
  // One route has few requests: fewer steps, or each one is chance.
  const clock = clockOf(input, 60);
  const only = { method: input.method, route: input.route };
  const [[all], lines, past] = await Promise.all([
    query<Requests>(`SELECT ${REQUESTS} FROM req_1m WHERE ${minuteWhere(clock.scope)} AND Method = {method:String} AND Route = {route:String}`, { params: { ...scopeParams(clock.scope), ...only } }),
    requestLines(clock, only),
    requestLines(earlier(clock, BACK[input.against ?? "week"]), only),
  ]);
  const totals = { requests: all?.requests ?? 0, refused: all?.refused ?? 0, failed: all?.failed ?? 0, took: all?.requests ? all.took : null };
  return { ...only, start: clock.start, step: clock.step, totals, ...lines, past: past.all.some(Boolean) ? { requests: past.all, failed: past.share, took: past.p95 } : null };
}

export type HomeList = "routes" | "services" | "queries" | "providers";
export type HomeRow = { id: string; lead: string; name: string; n: number; p95: number; failed: number; trend: (number | null)[]; /** Its p95 against the same hours of another day, when both had enough calls. */ change: number | null };
/** Enough to sort by any column, and still a small answer. The full list is one click away. */
const KEPT = 80;

/** What answers, asks and gets asked, with how long it takes. */
export async function homeList(input: Asked & { list: HomeList }) {
  const clock = clockOf(input, 40);
  const { scope } = clock;
  const params = paramsOf(clock);
  const P95 = "quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)[2]";
  const OUT = `${where(scope)} AND PeerHost != '' AND DbStatement = '' AND SpanAttributes['db.system'] = ''`;
  const WORK = `${where(scope)} AND Kind IN ('request', 'task') AND Outcome != 'skipped'`;
  const from = {
    routes: { table: "req_1m", where: `${minuteWhere(scope)} AND Route != ''`, time: "Minute", id: "concat(Method, ' ', Route)", lead: "any(Method)", name: "any(Route)", n: "sum(Requests)", failed: "sumIf(Requests, StatusClass >= 500)", p95: P95 },
    services: { table: "logs", where: WORK, time: "Timestamp", id: "ServiceName", lead: "''", name: "any(ServiceName)", n: `countIf(Kind = 'request' OR ${WENT_THROUGH})`, failed: `countIf(Status >= 500 OR (Kind = 'task' AND ${GAVE_UP}))`, p95: "quantileTDigest(0.95)(DurationMs)" },
    queries: { table: "query_1m", where: minuteWhere(scope), time: "Minute", id: "toString(Hash)", lead: "''", name: "any(Statement)", n: "sum(Calls)", failed: "sum(Errors)", p95: "quantilesTDigestMerge(0.5, 0.95)(Quantiles)[2]" },
    providers: { table: "spans", where: OUT, time: "Timestamp", id: "PeerHost", lead: "''", name: "any(PeerHost)", n: "count()", failed: `countIf(${EXT_FAILED})`, p95: "quantileTDigest(0.95)(Duration) / 1e6" },
  }[input.list];
  type Whole = { id: string; lead: string; name: string; n: number; failed: number; p95: number };
  const whole = (of: Clock) => query<Whole>(`SELECT ${from.id} AS id, ${from.lead} AS lead, ${from.name} AS name, ${from.n} AS n, ${from.failed} AS failed, ${from.p95} AS p95 FROM ${from.table} WHERE ${from.where} GROUP BY id`, { params: paramsOf(of) });
  const other = earlier(clock, BACK[input.against ?? "week"]);
  const [every, before, comparable] = await Promise.all([whole(clock), whole(other), heardAsMuch(clock.counted, other.counted)]);
  const then = new Map(before.map((row) => [row.id, row]));
  const changeOf = ({ id, n, p95 }: Whole) => {
    const was = then.get(id);
    return comparable && was && was.p95 > 0 && Math.min(n, was.n) >= FEW ? p95 / was.p95 - 1 : null;
  };
  const best = (value: (row: (typeof every)[number]) => number) => every.toSorted((a, b) => value(b) - value(a)).slice(0, KEPT / 4);
  const kept = [...new Set([...best((row) => row.p95), ...best((row) => row.n), ...best((row) => (row.failed ? row.failed / row.n : 0)), ...best((row) => changeOf(row) ?? 0)])];
  const points = kept.length ? await query<{ id: string; slot: number; p95: number }>(`SELECT ${from.id} AS id, ${SLOT(from.time)} AS slot, ${from.p95} AS p95 FROM ${from.table} WHERE ${from.where} AND id IN {ids:Array(String)} GROUP BY id, slot`, { params: { ...params, ids: kept.map(({ id }) => id) } }) : [];
  const trends = Map.groupBy(points, ({ id }) => id);
  return {
    list: input.list,
    total: every.length,
    rows: kept.map((row): HomeRow => ({ ...row, name: input.list === "providers" ? (registry.catalog.providers[row.id] ?? row.id) : row.name, failed: row.n ? row.failed / row.n : 0, change: changeOf(row), trend: line(clock, trends.get(row.id) ?? [], (point) => point.p95, null) })),
  };
}


/** What waits in each queue and for how long, at every step. Each worker reports the same totals: the highest is the one to believe. */
export async function homeQueues(input: ScopeInput) {
  const clock = clockOf(input, FIGURES);
  const { scope } = clock;
  const params = paramsOf(clock);
  const seen = where({ ...scope, services: [] }, "TimeUnix");
  const [{ queues: board }, depth, age] = await Promise.all([
    queueBoard(input),
    query<{ queue: string; slot: number; v: number }>(`SELECT Attributes['task.kind'] AS queue, ${SLOT("TimeUnix")} AS slot, max(Value) AS v FROM metrics_gauge WHERE ${GAUGE("backlog")} AND Attributes['task.state'] = 'due' AND ${seen} GROUP BY queue, slot`, { params }),
    query<{ queue: string; slot: number; v: number }>(`SELECT Attributes['task.kind'] AS queue, ${SLOT("TimeUnix")} AS slot, max(Value) AS v FROM metrics_gauge WHERE ${GAUGE("oldest_due_age")} AND ${seen} GROUP BY queue, slot`, { params }),
  ]);
  const depths = Map.groupBy(depth, ({ queue }) => queue);
  const ages = Map.groupBy(age, ({ queue }) => queue);
  // An app that only reports a total has one line, under no name.
  const named = [...new Set([...depths.keys(), ...ages.keys(), ...board.filter(({ waiting }) => waiting).map(({ id }) => id)])].filter(Boolean);
  const queues = (named.length ? named : depths.has("") || ages.has("") ? [""] : []).map((queue) => {
    const read = board.find(({ id }) => id === queue);
    const waiting = line(clock, depths.get(queue) ?? [], (row) => Math.round(row.v), null);
    const oldest = line(clock, ages.get(queue) ?? [], (row) => row.v * 1000, null);
    const now = { waiting: read?.waiting ?? lastOf(waiting) ?? 0, oldest: read?.oldest ?? lastOf(oldest) ?? 0 };
    // The gauges tell the past. What waits now is read from the runs, as on the page of Jobs, and the curves end on it.
    // A wait that goes on is worked out at every step below: written into the last one measured, it would jump there and then fall.
    for (const [values, value] of [[waiting, now.waiting], ...(now.oldest ? [] : [[oldest, 0] as const])] as const) values[Math.max(0, lastAt(values) === -1 ? clock.full - 1 : lastAt(values))] = value;
    return { queue, waiting, oldest: agedSince(oldest, clock, input.to, now.oldest), now };
  });
  const lateAfter = (registry.catalog.lateAfterSeconds ?? 300) * 1000;
  return { start: clock.start, step: clock.step, lateAfter, queues: queues.toSorted((a, b) => b.now.oldest - a.now.oldest || b.now.waiting - a.now.waiting).map((queue) => ({ ...queue, late: queue.now.oldest >= lateAfter })) };
}

const lastAt = (values: readonly (number | null)[]) => values.findLastIndex((value) => value !== null);
const LOUD = 5 * MINUTE;

type Reading = { service: string; instance: string; slot: number; v: number };
/** Old instrumentation says percent, MB and ms. The conventions say a share, bytes and seconds. Both are read, by the unit they came with. */
const IN_UNIT = "multiIf(MetricUnit = '1', Value * 100, MetricUnit = 'By', Value / 1048576, MetricUnit = 's', Value * 1000, Value)";
const readings = (clock: Clock, names: string[]) =>
  query<Reading>(`SELECT service, instance, slot, avg(reading) AS v FROM (SELECT ServiceName AS service, Attributes['service.instance.id'] AS instance, TimeUnix, any(${SLOT("TimeUnix")}) AS slot, sum(${IN_UNIT}) AS reading FROM metrics_gauge WHERE MetricName IN {names:Array(String)} AND ${where(clock.scope, "TimeUnix")} GROUP BY service, instance, MetricName, TimeUnix) GROUP BY service, instance, slot`, { params: { ...paramsOf(clock), names } });

/** The highest of all machines at each step. */
function worstOf(clock: Clock, rows: readonly Reading[]) {
  const slots = Map.groupBy(rows, ({ slot }) => Number(slot));
  return line(clock, [...slots].map(([slot, at]) => ({ slot, v: Math.max(...at.map(({ v }) => v)) })), (row) => row.v, null);
}

/** The machines and what runs on them. */
export async function homeMachines(input: ScopeInput) {
  const clock = clockOf(input, 90);
  const { scope } = clock;
  const params = paramsOf(clock);
  const CONNECTIONS = (table: string) => `SELECT ${SLOT("TimeUnix")} AS slot, Attributes['service.instance.id'] AS instance, MetricName AS name, TimeUnix, sum(Value) AS v FROM ${table} WHERE MetricName IN ('db.client.connection.count', 'db.client.connection.max') AND Attributes['state'] != 'idle' AND Attributes['db.client.connection.state'] != 'idle' AND ${where(scope, "TimeUnix")} GROUP BY slot, instance, name, TimeUnix`;
  const [cpu, memory, delay, connections] = await Promise.all([
    readings(clock, ["process.cpu.utilization"]),
    readings(clock, ["process.memory.usage"]),
    readings(clock, ["nodejs.eventloop.delay.p99"]),
    query<{ slot: number; used: number; most: number }>(`SELECT slot, sumIf(v, name = 'db.client.connection.count') AS used, sumIf(v, name = 'db.client.connection.max') AS most FROM (SELECT slot, instance, name, avg(v) AS v FROM (${CONNECTIONS("metrics_gauge")} UNION ALL ${CONNECTIONS("metrics_sum")}) GROUP BY slot, instance, name) GROUP BY slot`, { params }),
  ]);
  const most = Math.max(0, ...connections.map((row) => row.most));
  return {
    start: clock.start,
    step: clock.step,
    cpu: eachMachine(clock, cpu),
    memory: worstOf(clock, memory),
    connections: line(clock, connections, (row) => Math.round(row.used), null),
    mostConnections: most || null,
    delay: worstOf(clock, delay),
  };
}

/** Two machines are two lines. More of them are one line, the busiest, and one that fell silent without being replaced: it is wrong now. */
function eachMachine(clock: Clock, rows: readonly Reading[]) {
  const all = [...Map.groupBy(rows, ({ instance, service }) => instance || service)].map(([name, readings]) => {
    const slots = readings.map(({ slot }) => Number(slot));
    return { name, service: readings[0]!.service, first: Math.min(...slots), last: Math.max(...slots), readings };
  });
  // Next to the others: when none says anything any more, none of them is the one that fell.
  const end = Math.max(...all.map(({ last }) => last));
  const patience = Math.max(1, Math.ceil(LOUD / clock.step));
  const alive = all.filter(({ last }) => end - last <= patience);
  // One that a new release replaced is history.
  const silent = all.filter((one) => !alive.includes(one) && !all.some((other) => other.service === one.service && other.last > one.last && other.first >= one.last - patience));
  const own = (one: (typeof all)[number], quiet: boolean) => ({ name: one.name, silent: quiet, values: line(clock, one.readings, (row) => row.v, null) });
  if (alive.length + silent.length <= 2) return [...alive.map((one) => own(one, false)), ...silent.map((one) => own(one, true))].toSorted((a, b) => a.name.localeCompare(b.name));
  return [{ name: "Busiest", silent: false, values: worstOf(clock, alive.flatMap(({ readings }) => readings)) }, ...silent.toSorted((a, b) => b.last - a.last).slice(0, 1).map((one) => own(one, true))];
}

export type Need = {
  id: string;
  about: "queue" | "channel" | "alert" | "approval" | "issue";
  title: string;
  /** When it began. */
  since: number;
  /** The figure, its unit, and what it counts: 212 waiting, 10.9%, 64 times. */
  value: number | null;
  unit?: string;
  label?: string;
  why?: string;
  /** Why an agent asks. */
  reason?: string;
  trend: (number | null)[];
  to: string;
  /** What an agent waits a yes for. */
  asks?: { id: string; after: string | null };
};
const NEEDS = 2;

/** What waits for a person, most urgent first: work that is stuck, an alert that rings, an error nobody has seen yet. */
export async function homeNeeds(input: ScopeInput, actor: Actor) {
  const recent = { ...input, from: Math.max(input.from, input.to - 6 * 60 * MINUTE) };
  const [{ queues }, issues] = await Promise.all([queueBoard(recent), issueList(recent)]);
  const stuck = queues.filter(({ late, blocker }) => late || blocker);
  const needs: Need[] = stuck.map(({ id, noun, waiting, oldest, blocker, trend }) => ({
    id: `queue ${id}`,
    about: "queue",
    title: id || "Jobs",
    since: input.to - oldest,
    value: waiting,
    label: noun ? `${noun} waiting` : "waiting",
    why: blocker ? `${blocker.name} ${blocker.kind === "provider" ? "refuses" : "is silent"}` : undefined,
    trend: trend.waiting,
    to: id ? `/jobs/kinds/${encodeURIComponent(id)}` : "/jobs",
  }));
  // Nobody hears an alert while a channel refuses it.
  for (const [channel, waiting] of Map.groupBy(unreached(), (one) => one.channel)) {
    needs.push({ id: `channel ${channel}`, about: "channel", title: `${channel} cannot be reached`, since: Math.min(...waiting.map(({ since }) => since)), value: waiting.length, label: waiting.length === 1 ? "message waits" : "messages wait", why: waiting.at(-1)!.error, trend: [], to: "/settings/channels" });
  }
  const free = NEEDS - needs.length;
  if (free > 0) needs.push(...(await firing(recent)).slice(0, free));
  // Beside what is stuck, never behind it: an agent waits for this one, and only a person can answer.
  const asked = approvalsWaiting(actor).filter(({ place }) => place.environment === input.env && place.project === (projectHere() ?? DEFAULT_PROJECT));
  needs.splice(1, 0, ...asked.map((one): Need => ({ id: `approval ${one.id}`, about: "approval", title: wishOf(one).says, reason: wishOf(one).why ?? undefined, since: one.asked, value: Math.max(1, Math.round((one.expires - Date.now()) / (one.expires - Date.now() < 2 * 60 * MINUTE ? MINUTE : 60 * MINUTE))), unit: one.expires - Date.now() < 2 * 60 * MINUTE ? "min" : "h", label: "left", why: one.agent.name ?? undefined, trend: [], to: `/approvals/${one.id}`, asks: { id: one.id, after: one.after && (one.session?.pull ? `#${one.session.pull}` : "the fix") } })));
  for (const issue of issues.rows) {
    // One that grows is seen in the list below. These two ask for a decision.
    if (issue.state !== "New" && issue.state !== "Came back") continue;
    needs.push({ id: `issue ${issue.fp}`, about: "issue", title: issue.title, since: issue.began, value: issue.n, label: issue.n === 1 ? "time" : "times", why: issue.customers ? `${issue.customers} ${issue.customers === 1 ? "customer" : "customers"}` : undefined, trend: issue.trend, to: `/issues/${issue.fp}` });
  }
  return { needs: needs.slice(0, NEEDS), more: Math.max(0, needs.length - NEEDS) };
}

/** The history has no row where nothing happened, and its last step is still filling. */
function evenly(history: { t: number; v: number }[]): number[] {
  const times = history.map(({ t }) => Number(t));
  const step = Math.min(...times.slice(1).map((time, i) => time - times[i]!));
  if (!Number.isFinite(step) || step <= 0) return [];
  const curve = Array<number>((times.at(-1)! - times[0]!) / step).fill(0);
  history.slice(0, -1).forEach(({ t, v }) => (curve[(Number(t) - times[0]!) / step] = Number(v)));
  return curve;
}

/** Alerts watch one environment. The one about late work is left out: the queues are read above, with what is in them. */
async function firing(input: ScopeInput): Promise<Need[]> {
  if (input.env !== config.alertEnvironment) return [];
  const alerts = readable().query<{ id: string; name: string; value: number | null; rule: string; since: number | null }, []>("SELECT id, name, value, rule, since FROM alerts WHERE state = 'firing' AND paused = 0 ORDER BY since").all();
  return Promise.all(alerts.flatMap(({ id, name, value, rule: text, since }) => {
    const rule = JSON.parse(text) as AlertRule;
    if (rule.when.source === "oldest-due") return [];
    const limit = rule.sigma ? undefined : (rule.above ?? rule.below);
    return alertHistory(rule, scopeOf(input)).catch(() => []).then((history): Need => ({ id: `alert ${id}`, about: "alert", title: name, since: since ?? input.to, value, unit: rule.unit, why: limit === undefined ? undefined : `limit ${limit}${rule.unit === "%" ? "%" : rule.unit ? ` ${rule.unit}` : ""}`, trend: evenly(history), to: `/alerts/${id}` }));
  }));
}

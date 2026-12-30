import { TOOK } from "../lib/took.ts";
import { isHeld } from "../answers/blocked.ts";
import { registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { engineName } from "../lib/said-calls.ts";
import { IN_UNITS } from "./backend.ts";
import { type Clock, clockOf, line, MINUTE, paramsOf, SLOT } from "./clock.ts";
import { dt, HttpError, MS, type Scope, type ScopeInput, where } from "./http.ts";
import { MODULE } from "./map.ts";
import { GAVE_UP, WENT_THROUGH } from "./queues.ts";
import { openRuns, SILENT } from "./open-runs.ts";
import { IS_CACHE, PART, type PartName, type Place, statementName } from "./parts.ts";
import { latestReleases } from "./releases.ts";
import { codeAt, FEWEST, heardWhole, lateOf, MANY_QUERIES, minutesOf } from "./routes.ts";

const DAY = 1440 * MINUTE;
const WEEK = 7 * DAY;
/** Signs of life in one lane. */
const BEATS = 72;
const P95 = "quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)[2]";
/** A job is one that ended, as the page Jobs counts it. A try that is put back is neither done nor failed. */
const JOB_DONE = `Kind = 'task' AND ${WENT_THROUGH}`;
const JOB_FAILED = `Kind = 'task' AND ${GAVE_UP}`;
const CALL_FAILED = "Kind = 'request' AND Status >= 500";

/** What a machine says about itself, under the names apps give it, in MB, ms and %. */
const GAUGES = {
  cpu: ["process.cpu.utilization"],
  memory: ["process.memory.usage"],
  heap: ["v8.heap.used", "v8js.memory.heap.used"],
  loop: ["nodejs.eventloop.delay.p99"],
  busy: ["nodejs.eventloop.utilization"],
  connections: ["db.client.connection.count"],
} as const;
type Gauge = keyof typeof GAUGES;
const NAMES = Object.values(GAUGES).flat();
const gaugeOf = (name: string) => (Object.keys(GAUGES) as Gauge[]).find((key) => (GAUGES[key] as readonly string[]).includes(name))!;
const MACHINE = "Attributes['service.instance.id']";
/** Free connections of a pool are not work. */
const USED = "(MetricName != 'db.client.connection.count' OR Attributes['state'] IN ('used', '') AND Attributes['db.client.connection.state'] IN ('used', ''))";

export type Machine = {
  name: string;
  service: string;
  version: string;
  /** When it began to run this version, over the last week. */
  since: number;
  last: number;
  /** How much it did in each step, 0 to 1. null: it said nothing. */
  beats: (number | null)[];
  perMinute: number;
  cpu: number | null;
  memory: number | null;
  loop: number | null;
  /** Silent with these runs in its hands. A machine that stops with nothing to do is a deployment, or a scale down. */
  holds: number;
  stopped: boolean;
};

/** Every machine heard in the period, and those that went silent with work in their hands. */
async function machinesOf(scope: Scope, service = ""): Promise<Machine[]> {
  const step = (scope.to - scope.from) / BEATS;
  const params = { env: scope.env, from: dt(scope.from), to: dt(scope.to), start: scope.from, beat: Math.max(1, Math.round(step)), week: dt(scope.to - WEEK), now: dt(scope.to - 5 * MINUTE), service, names: NAMES, services: scope.services.length ? scope.services : undefined };
  const slot = (column: string) => `intDiv(${MS(column)} - {start:Int64}, {beat:Int64})`;
  const only = service ? " AND ServiceName = {service:String}" : scope.services.length ? " AND ServiceName IN {services:Array(String)}" : "";
  const during = (column: string) => `${column} >= toDateTime64({from:String}, 3) AND ${column} < toDateTime64({to:String}, 3) AND Environment = {env:String}${only}`;
  const [versions, did, said, now] = await Promise.all([
    query<{ service: string; name: string; version: string; first: number; last: number }>(`SELECT ServiceName AS service, InstanceId AS name, ServiceVersion AS version, ${MS("min(Timestamp)")} AS first, ${MS("max(Timestamp)")} AS last FROM logs WHERE Timestamp >= toDateTime64({week:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String}${only} AND InstanceId != '' GROUP BY service, name, version`, { params }),
    query<{ name: string; slot: number; n: number }>(`SELECT InstanceId AS name, ${slot("Timestamp")} AS slot, countIf(Kind = 'request' OR ${JOB_DONE}) AS n FROM logs WHERE ${during("Timestamp")} AND InstanceId != '' GROUP BY name, slot`, { params }),
    query<{ name: string; slot: number; last: number }>(`SELECT ${MACHINE} AS name, ${slot("TimeUnix")} AS slot, ${MS("max(TimeUnix)")} AS last FROM metrics_gauge WHERE ${during("TimeUnix")} AND MetricName IN {names:Array(String)} AND name != '' GROUP BY name, slot`, { params }),
    query<{ name: string; metric: string; value: number }>(`SELECT name, metric, argMax(value, at) AS value FROM (SELECT ${MACHINE} AS name, MetricName AS metric, TimeUnix AS at, sum(${IN_UNITS}) AS value FROM metrics_gauge WHERE ${during("TimeUnix")} AND TimeUnix >= toDateTime64({now:String}, 3) AND MetricName IN {names:Array(String)} AND name != '' GROUP BY name, metric, at) GROUP BY name, metric`, { params }),
  ]);
  const signs = Map.groupBy(said, ({ name }) => name);
  const known = [...Map.groupBy(versions, ({ service, name }) => `${service}/${name}`).values()].map((rows) => {
    const latest = rows.toSorted((a, b) => b.last - a.last)[0]!;
    return { ...latest, last: Math.max(latest.last, ...(signs.get(latest.name) ?? []).map(({ last }) => last)) };
  });
  // Reading what every run waits for costs more than the rest: only when a machine went silent.
  const quiet = known.filter(({ last }) => scope.to - last > SILENT && scope.to - last < DAY);
  const held = quiet.length ? Map.groupBy((await openRuns(scope)).filter(isHeld), ({ worker }) => worker) : new Map<string, unknown[]>();
  const shown = known.filter(({ name, last }) => last >= scope.from || held.has(name));
  const work = Map.groupBy(did, ({ name }) => name);
  const most = new Map([...Map.groupBy(shown, ({ service }) => service)].map(([of, rows]) => [of, Math.max(1, ...rows.flatMap(({ name }) => (work.get(name) ?? []).map(({ n }) => n)))]));
  const read = (name: string, gauge: Gauge) => now.find((row) => row.name === name && gaugeOf(row.metric) === gauge)?.value ?? null;
  return shown
    .map(({ service, name, version, first, last }): Machine => {
      const did = new Map((work.get(name) ?? []).map((row) => [Number(row.slot), row.n]));
      const heard = new Set((signs.get(name) ?? []).map((row) => Number(row.slot)));
      const [begins, ends] = [Math.min(...did.keys(), ...heard), Math.floor((last - scope.from) / step)];
      // Between two signs it was there: a machine with little to do does not speak in every step.
      const beats = Array.from({ length: BEATS }, (_, i) => (i < begins || i > ends ? null : (did.get(i) ?? 0) / most.get(service)!));
      const recent = Math.max(1, Math.round((5 * MINUTE) / step));
      const gone = scope.to - last > SILENT;
      const holds = gone ? (held.get(name)?.length ?? 0) : 0;
      return { name, service, version, since: first, last, beats, perMinute: Array.from({ length: recent }, (_, i) => did.get(BEATS - 1 - i) ?? 0).reduce((a, b) => a + b, 0) / ((recent * step) / MINUTE), cpu: read(name, "cpu"), memory: read(name, "memory"), loop: read(name, "loop"), holds, stopped: gone && !holds };
    })
    .toSorted((a, b) => b.holds - a.holds || Number(a.stopped) - Number(b.stopped) || a.service.localeCompare(b.service) || a.name.localeCompare(b.name, "en", { numeric: true }));
}

export type ServiceFault = { kind: "silent"; machine: string; since: number; holds: number } | { kind: "failing"; share: number; of: "calls" | "jobs" };
type Facts = { lateCalls: number; lateFailed: number; lateJobs: number; lateJobsFailed: number };
/** What is wrong with a service now: a machine silent with work in its hands, or five calls in a hundred that fail. One route that fails is said on its route. */
export function serviceFault(one: Facts, machines: readonly Machine[]): ServiceFault | null {
  const lost = machines.find(({ holds }) => holds > 0);
  if (lost) return { kind: "silent", machine: lost.name, since: lost.last, holds: lost.holds };
  return failingOf(one);
}
const failingOf = (one: Facts): ServiceFault | null => {
  const ended = one.lateJobs + one.lateJobsFailed;
  if (one.lateCalls >= FEWEST && one.lateFailed >= one.lateCalls * 0.05) return { kind: "failing", share: one.lateFailed / one.lateCalls, of: "calls" };
  if (ended >= FEWEST && one.lateJobsFailed >= ended * 0.05) return { kind: "failing", share: one.lateJobsFailed / ended, of: "jobs" };
  return null;
};

type Counted = { service: string; slot: number; calls: number; jobs: number; tries: number; events: number; failed: number; jobsFailed: number; lateCalls: number; lateFailed: number; lateJobs: number; lateJobsFailed: number };
const COUNTS = `countIf(Kind = 'request') AS calls, countIf(${JOB_DONE}) AS jobs, countIf(Kind = 'task') AS tries, count() AS events, countIf(${CALL_FAILED}) AS failed, countIf(${JOB_FAILED}) AS jobsFailed`;
const LATE = "Timestamp >= toDateTime64({late:String}, 3)";
const LATE_COUNTS = `countIf(Kind = 'request' AND ${LATE}) AS lateCalls, countIf(${CALL_FAILED} AND ${LATE}) AS lateFailed, countIf(${JOB_DONE} AND ${LATE}) AS lateJobs, countIf(${JOB_FAILED} AND ${LATE}) AS lateJobsFailed`;
const sumOf = <K extends string>(rows: readonly Record<K, number>[], key: K) => rows.reduce((sum, row) => sum + row[key], 0);

/** What it mostly does, and the word for it. */
const workOf = ({ calls, tries }: { calls: number; tries: number }): "calls" | "jobs" | "events" => (calls || tries ? (calls >= tries ? "calls" : "jobs") : "events");
export type Work = ReturnType<typeof workOf>;

/** Every service with its machines, the troubled ones first, and the databases and caches they share. */
export async function serviceBoard(input: ScopeInput) {
  const clock = clockOf(input, 72);
  // Calls to a store are counted by five minutes, from the first whole one of the period. They are drawn over the width of half a page: the step that still fills, which is left out, must not show as a hole at its end.
  const fine = clockOf(input, 288);
  const wide = Math.max(FIVE, fine.step);
  const first = Math.ceil(clock.scope.from / FIVE) * FIVE;
  const begin = wide === fine.step ? fine.start : first;
  const steps = { ...fine, start: begin, step: wide, full: Math.max(1, Math.floor((clock.scope.to - begin) / wide)) };
  const params = { ...paramsOf(clock), late: dt(lateOf(clock.scope)), first: dt(first), begin: dt(begin), wide };
  const [rows, times, machines, shared, [pool], [found]] = await Promise.all([
    query<Counted>(`SELECT ServiceName AS service, ${SLOT("Timestamp")} AS slot, ${COUNTS}, ${LATE_COUNTS} FROM logs WHERE ${where(clock.scope)} GROUP BY service, slot`, { params }),
    query<{ service: string; p95: number }>(`SELECT ServiceName AS service, ${P95} AS p95 FROM req_1m WHERE Minute >= toStartOfMinute(toDateTime64({from:String}, 3)) AND Minute < toDateTime64({to:String}, 3) AND Environment = {env:String} GROUP BY service`, { params }),
    machinesOf({ ...clock.scope, from: input.from }),
    query<{ system: string; kind: "database" | "cache"; slot: number; calls: number }>(`SELECT Callee AS system, CalleeKind AS kind, intDiv(toUnixTimestamp(Bucket) - toUnixTimestamp(toDateTime64({begin:String}, 3)), {wide:Int64} / 1000) AS slot, sum(Calls) AS calls FROM edges_5m WHERE Bucket >= toDateTime64({first:String}, 3) AND Bucket < toDateTime64({to:String}, 3) AND Environment = {env:String}${clock.scope.services.length ? " AND Caller IN {services:Array(String)}" : ""} AND CalleeKind IN ('database', 'cache') GROUP BY system, kind, slot`, { params }),
    query<{ used: number; open: number }>(`SELECT sum(used) AS used, sum(open) AS open FROM (SELECT ${MACHINE} AS machine, argMaxIf(Value, TimeUnix, Attributes['state'] = 'used') AS used, used + argMaxIf(Value, TimeUnix, Attributes['state'] = 'idle') AS open FROM metrics_gauge WHERE ${where(clock.scope, "TimeUnix")} AND TimeUnix >= toDateTime64({now:String}, 3) AND MetricName = 'db.client.connection.count' GROUP BY machine)`, { params: { ...params, now: dt(clock.scope.to - 5 * MINUTE) } }),
    query<{ hit: number; asked: number }>(`SELECT countIf(SpanAttributes['cache.hit'] = 'true') AS hit, countIf(SpanAttributes['cache.hit'] != '') AS asked FROM spans WHERE ${where(clock.scope)} AND ${LATE} AND ${IS_CACHE}`, { params }),
  ]);
  const services = [...Map.groupBy(rows, ({ service }) => service)].map(([name, of]) => {
    const total = { calls: sumOf(of, "calls"), jobs: sumOf(of, "jobs"), tries: sumOf(of, "tries"), lateCalls: sumOf(of, "lateCalls"), lateFailed: sumOf(of, "lateFailed"), lateJobs: sumOf(of, "lateJobs"), lateJobsFailed: sumOf(of, "lateJobsFailed") };
    const work = workOf(total);
    const own = machines.filter(({ service }) => service === name);
    const counted = line(clock, of, (row) => row[work], 0);
    return { name, work, perMinute: sumOf(of, work) / minutesOf(clock.scope), p95: total.calls ? (times.find(({ service }) => service === name)?.p95 ?? null) : null, series: counted, machines: own, fault: serviceFault(total, own) };
  });
  const stores = [...Map.groupBy(shared, ({ system }) => system)].map(([system, of]) => {
    const kind = of[0]!.kind;
    return { system, kind, name: engineName(system), perMinute: sumOf(of, "calls") / Math.max(1, (clock.scope.to - first) / MINUTE), series: line(steps, of, ({ calls }) => calls, 0) };
  });
  return {
    services: services.toSorted((a, b) => Number(Boolean(b.fault)) - Number(Boolean(a.fault)) || b.perMinute - a.perMinute),
    machines,
    stores: stores.toSorted((a, b) => b.perMinute - a.perMinute),
    pool: pool?.open ? pool : null,
    found: found?.asked ? found.hit / found.asked : null,
    start: clock.start,
    step: clock.step,
    /** Of the calls to a store. */
    shared: { start: begin, step: wide },
    now: clock.scope.to,
  };
}
const FIVE = 5 * MINUTE;
export type ServiceBoard = Awaited<ReturnType<typeof serviceBoard>>;
export type ServiceRow = ServiceBoard["services"][number];

/** Calls and jobs picked evenly over the period: enough to say where the time goes. */
const FEW = 1500;
const ENTRY = "(SpanKind IN ('Server', 'Consumer') OR ParentSpanId = '')";
const IN = (clock: Clock) => `${where(clock.scope)} AND ServiceName = {service:String}`;
const FEW_OF = (clock: Clock) => `SELECT TraceId FROM spans WHERE ${IN(clock)} AND ${ENTRY} AND TraceId != '' ORDER BY cityHash64(TraceId) LIMIT ${FEW}`;
const NAME = "SpanAttributes['code.function.name']";
const PATH = "if(SpanAttributes['code.file.path'] != '', SpanAttributes['code.file.path'], SpanAttributes['code.filepath'])";
const LINE = "toUInt32OrZero(if(SpanAttributes['code.line.number'] != '', SpanAttributes['code.line.number'], SpanAttributes['code.lineno']))";

export type Method = {
  id: string;
  name: string;
  /** The folder it is in: "cart" of app/modules/cart/price_list.ts. */
  module: string;
  perMinute: number;
  /** Its own time in one minute, less what it waits for and what it calls. null when only its waits say who asked. */
  own: number | null;
  waiting: number;
  /** Of the time of every call of this service. */
  share: number;
  fault: { kind: "queries"; n: number } | { kind: "failing"; share: number } | null;
};

/** The functions of a service that say so, from a sample of its calls. */
async function methodsOf(clock: Clock, service: string) {
  const params = { ...paramsOf(clock), service };
  const few = FEW_OF(clock);
  const traces = `${IN(clock)} AND TraceId IN (${few})`;
  const [functions, waits, [seen]] = await Promise.all([
    query<{ name: string; module: string; calls: number; own: number; failed: number }>(
      `SELECT s.name AS name, any(s.module) AS module, count() AS calls, sum(greatest(0, s.took - c.took)) AS own, countIf(s.failed) AS failed
       FROM (SELECT TraceId, SpanId, ${NAME} AS name, ${MODULE} AS module, Duration / 1e6 AS took, StatusCode = 'Error' AS failed FROM spans WHERE ${traces} AND name != '' AND SpanKind = 'Internal') AS s
       LEFT JOIN (SELECT TraceId, ParentSpanId, sum(Duration) / 1e6 AS took FROM spans WHERE ${traces} AND ParentSpanId != '' GROUP BY TraceId, ParentSpanId) AS c ON c.TraceId = s.TraceId AND c.ParentSpanId = s.SpanId GROUP BY name`,
      { params },
    ),
    query<{ name: string; module: string; took: number; calls: number; queries: number; database: number }>(
      `SELECT name, any(module) AS module, sum(took) AS took, count() AS calls, quantileExact(0.5)(queries) AS queries, quantileExact(0.5)(database) AS database
       FROM (SELECT ${NAME} AS name, any(${MODULE}) AS module, ParentSpanId, sum(Duration) / 1e6 AS took, countIf(${PART} = 'database') AS queries, sumIf(Duration, ${PART} = 'database') / 1e6 AS database FROM spans WHERE ${traces} AND name != '' AND ${PART} != '' GROUP BY name, TraceId, ParentSpanId) GROUP BY name`,
      { params },
    ),
    query<{ all: number; few: number; took: number }>(`SELECT count() AS all, countIf(TraceId IN (${few})) AS few, sumIf(Duration, TraceId IN (${few})) / 1e6 AS took FROM spans WHERE ${IN(clock)} AND ${ENTRY}`, { params }),
  ]);
  if (!seen?.few) return { methods: [], took: 0 };
  const perMinute = (n: number) => (n * (seen.all / seen.few)) / minutesOf(clock.scope);
  const asked = new Map(waits.map((row) => [row.name, row]));
  const methods = [...new Set([...functions, ...waits].map(({ name }) => name))].map((name): Method => {
    const [ran, waited] = [functions.find((row) => row.name === name), asked.get(name)];
    const queries = waited && waited.queries >= MANY_QUERIES && waited.database >= 30 ? waited.queries : 0;
    const failing = ran && ran.failed >= 3 && ran.failed >= ran.calls * 0.01 ? ran.failed / ran.calls : 0;
    return { id: name, name, module: ran?.module || waited?.module || "", perMinute: perMinute(ran?.calls ?? waited!.calls), own: ran ? perMinute(ran.own) : null, waiting: perMinute(waited?.took ?? 0), share: seen.took ? (ran?.own ?? 0) / seen.took : 0, fault: queries ? { kind: "queries", n: queries } : failing ? { kind: "failing", share: failing } : null };
  });
  return { methods, took: seen.took };
}

export async function serviceCode(input: ScopeInput & { name: string }) {
  const { methods } = await methodsOf(clockOf(input, 72), input.name);
  // The folder that works most comes first, and in it the function that works most.
  const weight = (one: Method) => (one.own ?? 0) + one.waiting;
  const folders = new Map([...Map.groupBy(methods, ({ module }) => module)].map(([module, of]) => [module, of.reduce((sum, one) => sum + weight(one), 0)]));
  return methods.toSorted((a, b) => folders.get(b.module)! - folders.get(a.module)! || a.module.localeCompare(b.module) || weight(b) - weight(a));
}

type Step = { kind: PartName; name: string; host: string; hash: string; times: number; took: number };
/** One function: how often it runs, what one run is made of, where it is written and who calls it. */
export async function methodPage(input: ScopeInput & { name: string; method: string }) {
  const clock = clockOf(input, 72);
  const params = { ...paramsOf(clock), service: input.name, method: input.method };
  const ITS = `${IN(clock)} AND ${NAME} = {method:String}`;
  const own = `SELECT TraceId, SpanId FROM spans WHERE ${ITS} AND SpanKind = 'Internal' ORDER BY cityHash64(SpanId) LIMIT 400`;
  const [series, [one], steps, inside, callers, [place]] = await Promise.all([
    query<{ slot: number; runs: number; waits: number }>(`SELECT ${SLOT("Timestamp")} AS slot, countIf(SpanKind = 'Internal') AS runs, uniqExactIf(TraceId, SpanKind != 'Internal') AS waits FROM spans WHERE ${ITS} GROUP BY slot`, { params }),
    query<{ runs: number; took: number; p95: number; failed: number; within: number }>(`SELECT count() AS runs, avg(s.took) AS took, quantileTDigest(0.95)(s.took) AS p95, countIf(s.failed) AS failed, avg(c.took) AS within FROM (SELECT TraceId, SpanId, Duration / 1e6 AS took, StatusCode = 'Error' AS failed FROM spans WHERE ${ITS} AND (TraceId, SpanId) IN (${own})) AS s LEFT JOIN (SELECT ParentSpanId, sum(Duration) / 1e6 AS took FROM spans WHERE ${IN(clock)} AND (TraceId, ParentSpanId) IN (${own}) GROUP BY ParentSpanId) AS c ON c.ParentSpanId = s.SpanId`, { params }),
    query<Step & { statement: string; runs: number }>(
      `SELECT part AS kind, multiIf(part = 'provider', toString(PeerHost), part = 'cache', if(command != '', splitByChar(' ', command)[1], toString(SpanName)), '') AS name, any(PeerHost) AS host, toString(if(part = 'database', DbStatementHash, 0)) AS hash, any(DbStatement) AS statement, count() AS times, sum(Duration) / 1e6 AS took, uniqExact(TraceId, ParentSpanId) AS runs
       FROM (SELECT ${PART} AS part, PeerHost, SpanAttributes['redis.command'] AS command, SpanName, DbStatementHash, DbStatement, Duration, TraceId, ParentSpanId FROM spans WHERE ${ITS} AND part != '' ORDER BY Timestamp DESC LIMIT 20000) GROUP BY kind, name, hash ORDER BY took DESC LIMIT 6`,
      { params },
    ),
    query<{ name: string; times: number; took: number }>(`SELECT ${NAME} AS name, count() AS times, sum(Duration) / 1e6 AS took FROM spans WHERE ${IN(clock)} AND SpanKind = 'Internal' AND name != '' AND (TraceId, ParentSpanId) IN (${own}) GROUP BY name ORDER BY took DESC LIMIT 6`, { params }),
    query<{ name: string; path: string; line: number; entry: string; n: number }>(`SELECT ${NAME} AS name, ${PATH} AS path, ${LINE} AS line, if(name != '', '', if(TaskKind != '', toString(TaskKind), toString(SpanName))) AS entry, count() AS n FROM spans WHERE ${IN(clock)} AND (TraceId, SpanId) IN (SELECT TraceId, ParentSpanId FROM spans WHERE ${ITS} AND (SpanKind != 'Internal' OR (TraceId, SpanId) IN (${own})) LIMIT 400) AND name != {method:String} GROUP BY name, path, line, entry ORDER BY n DESC LIMIT 5`, { params }),
    query<Place & { version: string }>(`SELECT ${PATH} AS path, ${LINE} AS line, ${NAME} AS name, ServiceVersion AS version FROM spans WHERE ${ITS} AND path != '' ORDER BY SpanKind = 'Internal' DESC, Timestamp DESC LIMIT 1`, { params }),
  ]);
  if (!series.length) throw new HttpError(404, "This function did not run in this period.");
  const alone = Boolean(one?.runs);
  const counted = line(clock, series, (row) => (alone ? row.runs : row.waits), 0);
  const runs = Math.max(1, one?.runs ?? 0);
  return {
    name: input.method,
    perMinute: sumOf(series, alone ? "runs" : "waits") / minutesOf(clock.scope),
    start: clock.start,
    step: clock.step,
    series: counted,
    /** What it says about itself. null when it only says who asks. */
    each: alone ? { took: one!.took, p95: one!.p95, own: Math.max(0, one!.took - one!.within), failed: one!.failed / one!.runs } : null,
    steps: [
      ...steps.map(({ runs, statement, ...step }) => ({ ...step, name: step.kind === "database" ? statementName(statement) : step.kind === "provider" ? (registry.catalog.providers[step.host] ?? step.host) : step.name, times: step.times / runs, took: step.took / runs })),
      ...inside.map(({ name, times, took }) => ({ kind: "code" as const, name, host: "", hash: "", times: times / runs, took: took / runs })),
    ].toSorted((a, b) => b.took - a.took),
    place: place ? { path: place.path, line: place.line, name: place.name } : null,
    source: place ? await codeAt(place, place.version) : null,
    callers: await Promise.all(callers.map(async ({ n, ...caller }) => ({ ...caller, source: caller.path && callers.length === 1 ? await codeAt({ path: caller.path, line: caller.line, name: caller.name }, place?.version) : null }))),
  };
}
export type MethodPage = Awaited<ReturnType<typeof methodPage>>;

/** Its memory only climbs: each third of the period stands a tenth above the one before. */
export function climbs(values: readonly (number | null)[]) {
  const said = values.filter((value) => value !== null);
  const third = Math.floor(said.length / 3);
  if (third < 5) return false;
  const [first, middle, last] = [0, 1, 2].map((i) => said.slice(i * third, (i + 1) * third).reduce((sum, value) => sum + value, 0) / third) as [number, number, number];
  return first > 0 && middle > first * 1.1 && last > middle * 1.1;
}
/** Everything a process does waits for its event loop. A fifth of the time over 100 ms, and its callers feel it. */
export const lags = (values: readonly (number | null)[]) => values.filter((value) => value !== null && value > 100).length > values.length / 5;

/** More lines than this say nothing one by one. */
const LINES = 6;
type Line = { name: string; values: (number | null)[]; now: number | null };
/** Each machine has its line. A crowd is drawn as its highest one and its middle one. */
export function linesOf(all: readonly Line[]): Line[] {
  if (all.length <= LINES) return [...all];
  const across = (pick: (sorted: number[]) => number) => (_: unknown, i: number) => {
    const at = all.flatMap(({ values }) => values[i] ?? []).toSorted((a, b) => a - b);
    return at.length ? pick(at) : null;
  };
  const drawn = (name: string, pick: (sorted: number[]) => number): Line => {
    const values = Array.from({ length: Math.max(...all.map(({ values }) => values.length)) }, across(pick));
    return { name, values, now: values.findLast((value) => value !== null) ?? null };
  };
  return [drawn("Highest", (at) => at.at(-1)!), drawn("Middle", (at) => at[Math.floor(at.length / 2)]!)];
}

/** A machine and what it did: how many in all, and in each step. */
export type Worked = Machine & { did: number; series: (number | null)[] };

export async function servicePage(input: ScopeInput & { name: string }) {
  const clock = clockOf(input, 90);
  const { from, to } = clock.scope;
  const params = { ...paramsOf(clock), service: input.name, names: NAMES, late: dt(lateOf(clock.scope)), before: dt(from - (to - from)) };
  const [rows, [before], machines, did, gauges, busy, waits, { methods }, [took], releases] = await Promise.all([
    query<Counted & { p95: number; last: number }>(`SELECT {service:String} AS service, ${MS("max(Timestamp)")} AS last, ${SLOT("Timestamp")} AS slot, ${COUNTS}, ${LATE_COUNTS}, quantileTDigestIf(0.95)(${TOOK}, Kind IN ('request', 'task')) AS p95 FROM logs WHERE ${IN(clock)} GROUP BY slot`, { params }),
    query<Omit<Counted, "service" | "slot"> & { first: number; p95: number }>(`SELECT ${MS("min(Timestamp)")} AS first, ${COUNTS}, quantileTDigestIf(0.95)(${TOOK}, Kind IN ('request', 'task')) AS p95 FROM logs WHERE Timestamp >= toDateTime64({before:String}, 3) AND Timestamp < toDateTime64({from:String}, 3) AND Environment = {env:String} AND ServiceName = {service:String}`, { params }),
    machinesOf({ ...clock.scope, from: input.from, services: [] }, input.name),
    query<{ machine: string; slot: number } & Pick<Counted, Work>>(`SELECT InstanceId AS machine, ${SLOT("Timestamp")} AS slot, countIf(Kind = 'request') AS calls, countIf(${JOB_DONE}) AS jobs, count() AS events FROM logs WHERE ${IN(clock)} AND InstanceId != '' GROUP BY machine, slot`, { params }),
    query<{ name: string; machine: string; slot: number; value: number }>(`SELECT name, machine, slot, avg(value) AS value FROM (SELECT MetricName AS name, ${MACHINE} AS machine, TimeUnix AS at, ${SLOT("TimeUnix")} AS slot, sum(${IN_UNITS}) AS value FROM metrics_gauge WHERE ${where(clock.scope, "TimeUnix")} AND ServiceName = {service:String} AND MetricName IN {names:Array(String)} AND machine != '' AND ${USED} GROUP BY name, machine, at, slot) GROUP BY name, machine, slot`, { params }),
    query<{ entry: string; job: number; took: number }>(`SELECT if(Kind = 'task', toString(TaskKind), concat(Method, ' ', if(Route = '', 'no route', Route))) AS entry, Kind = 'task' AS job, sum(DurationMs) AS took FROM logs WHERE ${IN(clock)} AND Kind IN ('request', 'task') GROUP BY entry, job ORDER BY took DESC LIMIT 6`, { params }),
    query<{ kind: "database" | "provider" | "cache"; name: string; took: number }>(`SELECT ${PART} AS kind, if(kind = 'provider', toString(PeerHost), SpanAttributes['db.system']) AS name, sum(Duration) / 1e6 AS took FROM spans WHERE ${IN(clock)} AND kind != '' GROUP BY kind, name ORDER BY took DESC LIMIT 5`, { params }),
    methodsOf(clock, input.name),
    query<{ p95: number }>(`SELECT quantileTDigestIf(0.95)(${TOOK}, Kind IN ('request', 'task')) AS p95 FROM logs WHERE ${IN(clock)}`, { params }),
    latestReleases(input.env, input.name, from),
  ]);
  if (!rows.length && !machines.length) throw new HttpError(404, "This service said nothing in this period.");
  const total = { calls: sumOf(rows, "calls"), jobs: sumOf(rows, "jobs"), jobsFailed: sumOf(rows, "jobsFailed"), tries: sumOf(rows, "tries"), lateCalls: sumOf(rows, "lateCalls"), lateFailed: sumOf(rows, "lateFailed"), lateJobs: sumOf(rows, "lateJobs"), lateJobsFailed: sumOf(rows, "lateJobsFailed") };
  const work = workOf(total);
  const FAILS = { calls: "failed", jobs: "jobsFailed", events: "jobsFailed" } as const;
  const failed = sumOf(rows, FAILS[work]);
  /** Of calls, the failed ones are among them. A job is done or failed. */
  const ended = (one: Pick<Counted, "calls" | "jobs" | "jobsFailed">) => (work === "jobs" ? one.jobs + one.jobsFailed : one.calls);
  const whole = before?.[work] && heardWhole(before.first, clock.scope) ? before : null;
  const lines = Object.fromEntries(
    (Object.keys(GAUGES) as Gauge[]).map((gauge) => {
      const of = Map.groupBy(gauges.filter(({ name }) => gaugeOf(name) === gauge), ({ machine }) => machine);
      const known = machines.map(({ name }) => name).filter((name) => of.has(name)).toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }));
      return [gauge, linesOf(known.map((name): Line => { const values = line(clock, of.get(name)!, (row) => row.value, null); return { name, values, now: values.findLast((value) => value !== null) ?? null }; }))];
    }),
  ) as Record<Gauge, Line[]>;
  const each = (gauge: Gauge) => Map.groupBy(gauges.filter(({ name }) => gaugeOf(name) === gauge), ({ machine }) => machine).values().map((of) => line(clock, of, (row) => row.value, null)).toArray();
  const byMachine = Map.groupBy(did, ({ machine }) => machine);
  // Before it came and after it stopped it did not do nothing: it was not there.
  const worked = machines.map((one): Worked => {
    const own = byMachine.get(one.name) ?? [];
    const [begins, ends] = [Math.min(...own.map(({ slot }) => Number(slot))), one.holds || one.stopped ? Math.floor((one.last - clock.start) / clock.step) : Infinity];
    return { ...one, did: sumOf(own, work), series: line(clock, own, (row) => row[work], 0).map((value, slot) => (slot < begins || slot > ends ? null : value)) };
  });
  return {
    name: input.name,
    work,
    perMinute: sumOf(rows, work) / minutesOf(clock.scope),
    failed: work === "events" ? 0 : failed / Math.max(1, ended(total)),
    p95: work === "events" ? null : (took?.p95 ?? null),
    previous: whole && { perMinute: whole[work] / minutesOf(clock.scope), failed: work === "events" ? 0 : whole[FAILS[work]] / Math.max(1, ended(whole)), p95: whole.p95 },
    start: clock.start,
    step: clock.step,
    now: to,
    series: { work: line(clock, rows, (row) => row[work], 0), failed: line(clock, rows, (row) => row[FAILS[work]], 0), p95: line(clock, rows, (row) => row.p95 || null, null) },
    lines,
    climbs: each("heap").some(climbs),
    lags: each("loop").some(lags),
    machines: worked,
    /** The last time it said anything. */
    last: Math.max(...rows.map(({ last }) => last), ...machines.map(({ last }) => last)),
    releases,
    fault: serviceFault(total, machines),
    failing: failingOf(total) !== null,
    version: machines.filter(({ stopped }) => !stopped).toSorted((a, b) => b.since - a.since)[0]?.version ?? releases.shown.find(({ now }) => now)?.version ?? "",
    busy: busy.map(({ entry, job, took }) => ({ entry, job: Boolean(job), took })),
    waits: waits.map(({ kind, name, took }) => ({ kind, id: name, name: kind === "provider" ? (registry.catalog.providers[name] ?? name) : engineName(name), took })),
    code: methods.filter(({ own }) => own).toSorted((a, b) => b.own! - a.own!).slice(0, 5).map(({ name, share }) => ({ name, share })),
  };
}
export type ServicePage = Awaited<ReturnType<typeof servicePage>>;

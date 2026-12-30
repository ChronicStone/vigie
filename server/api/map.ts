import { TOOK, WAITED } from "../lib/took.ts";
import { ownNames } from "../lib/own-names.ts";
import { hasSlot, isHeld } from "../answers/blocked.ts";
import { registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { slots } from "./app-runs.ts";
import { bucketTimes, dt, scopeOf, scopeParams, where, type Scope, type ScopeInput } from "./http.ts";
import { keep } from "./keep.ts";
import { failingSince, type Trouble } from "./map-trouble.ts";
import { readQueues } from "./queues.ts";

export type PlaceKind = "caller" | "service" | "module" | "queue" | "worker" | "database" | "table" | "cache" | "provider";
/** A row of the map. */
export type Place = {
  id: string;
  kind: PlaceKind;
  name: string;
  /** The service of a module or a worker, the database of a table. */
  in?: string;
  /** What comes in, at each step. Of a caller: what it asks for. */
  calls: number[];
  failed: number[];
  p95: number;
  /** Of a queue: how many wait now, since when in ms, and what they are: "orders". `putOff`: none waits, a provider refused them and they try again later. */
  waiting?: number;
  putOff?: true;
  oldest?: number;
  noun?: string;
  /** Of a worker: its processes, those that stopped first. */
  processes?: { name: string; last: number; calls: number[]; stopped: boolean; /** How many runs it has now, of how many it takes. */ running: number; slots: number }[];
  /** Of a service: how many processes answer now. */
  machines?: number;
  /** "31 of 48 connections" */
  fact?: string;
  trouble?: Trouble;
};
/** What goes from one place to another, over the whole period. */
export type Ribbon = { from: string; to: string; calls: number; failed: number };
export type MapRoute = { module: string; service: string; method: string; route: string; calls: number; failed: number; p95: number };
export type TrafficMap = {
  times: number[];
  /** Milliseconds between two of them. */
  step: number;
  /** How many minutes the counts stand for. */
  minutes: number;
  places: Place[];
  ribbons: Ribbon[];
  /** Which queue asks what of whom: its jobs run in a worker that has several queues. */
  through: { queue: string; to: string; calls: number }[];
  routes: MapRoute[];
};

type Points = [step: number, calls: number, failed: number][];

/**
 * Where a span was written says which module and which class it belongs to: `app/modules/checkout/payment.ts` is Payment, in checkout.
 * Nest and Adonis both keep one folder for each module, and one class in each file.
 */
export const FILE = "SpanAttributes['code.file.path']";
export const MODULE = `if(SpanAttributes['vigie.module'] != '', SpanAttributes['vigie.module'], extract(${FILE}, '^(?:.*/)?(?:modules|features|domains|src|app)/([^/.]+)/'))`;
export const moduleName = (folder: string) => folder.split(/[_-]/).filter(Boolean).map((part, index) => (index ? part : part[0]!.toUpperCase() + part.slice(1))).join(" ");

export const idOf = {
  caller: (name: string) => `caller:${name}`,
  service: (name: string) => `service:${name}`,
  worker: (service: string, instance: string) => `worker:${service}/${instance}`,
  queue: (kind: string) => `queue:${kind}`,
  module: (service: string, module: string) => `module:${service}/${module}`,
  class: (service: string, module: string, name: string) => `class:${service}/${module}/${name}`,
  table: (system: string, table: string) => `table:${system}/${table}`,
};

const SYSTEMS: Record<string, string> = ownNames({ postgresql: "Postgres", postgres: "Postgres", mysql: "MySQL", mariadb: "MariaDB", mongodb: "MongoDB", sqlite: "SQLite", redis: "Redis", valkey: "Valkey", memcached: "Memcached", clickhouse: "ClickHouse", elasticsearch: "Elasticsearch", opensearch: "OpenSearch", database: "Database" });
const CACHES = new Set(["redis", "valkey", "memcached"]);
/** What a call goes out to. A database is known by its system, a provider by its host. */
export const CALLEE = `multiIf(SpanAttributes['db.system.name'] != '', SpanAttributes['db.system.name'], SpanAttributes['db.system'] != '', SpanAttributes['db.system'], HasStatement, 'database', toString(PeerHost))`;
export const OUTBOUND = "(PeerHost != '' OR HasStatement)";
/** "api.paynest.example" is Paynest, until the catalogue says better. */
export const hostName = (host: string) => {
  const parts = host.split(":")[0]!.split(".");
  if (parts.length < 2 || parts.every((part) => /^\d+$/.test(part))) return host;
  const own = parts.at(-2)!;
  return own[0]!.toUpperCase() + own.slice(1);
};
/** Hosts of one company share its name: each adds the part of its address the others do not have. "Google maps", "Google drive". */
export function tellApart(hosts: readonly { host: string; name: string }[]): Map<string, string> {
  const alike = Map.groupBy(hosts, ({ name }) => name);
  return new Map(hosts.map(({ host, name }) => {
    const others = alike.get(name)!.filter((one) => one.host !== host).map((one) => one.host.split("."));
    const own = host.split(".").find((part, at) => others.every((parts) => parts[at] !== part));
    return [host, others.length ? (own ? `${name} ${own}` : host) : name];
  }));
}
export function calleeOf(callee: string): { id: string; kind: PlaceKind; name: string } {
  if (callee.startsWith("queue:")) return { id: callee, kind: "queue", name: callee.slice(6) };
  const name = SYSTEMS[callee];
  if (CACHES.has(callee)) return { id: `cache:${callee}`, kind: "cache", name: name! };
  if (name) return { id: `database:${callee}`, kind: "database", name };
  return { id: `provider:${callee}`, kind: "provider", name: registry.catalog.providers[callee] ?? hostName(callee) };
}

const CALLERS = { browsers: "Browsers", apps: "Apps", keys: "API keys", webhooks: "Webhooks", others: "Other clients", schedules: "Schedules" } as const;
/** Without the module of its handler, a route is known by its first word: /v1/orders/:id is Orders. */
export const areaOf = (route: string) => route.split("/").find((part) => /^[a-z]/i.test(part) && !/^(api|v\d+|public|internal)$/i.test(part)) ?? "other";

/** The step of a time, counted from the first one of the period. */
export const stepOf = (time: string) => `toUInt32(intDiv(toUnixTimestamp(${time}) - {start:UInt32}, {bucket:UInt32}))`;
const total = (values: readonly number[]) => values.reduce((all, one) => all + one, 0);

export function mapScope(input: ScopeInput) {
  const scope = scopeOf(input);
  const times = bucketTimes(scope);
  return { scope, times, step: scope.bucket * 1000, params: { ...scopeParams(scope), start: Math.floor(times[0]! / 1000) } };
}

type Requests = { service: string; method: string; route: string; caller: keyof typeof CALLERS; points: Points; p95: number };
const readRequests = (scope: Scope, params: object) =>
  query<Requests>(
    `SELECT service, method, route, caller, groupArray((step, calls, failed)) AS points, quantileTDigestMerge(0.95)(took) AS p95 FROM (
      SELECT ServiceName AS service, Method AS method, Route AS route,
        multiIf(match(Route, '(?i)webhook|/hooks?(/|$)'), 'webhooks', LogAttributes['apiKey.id'] != '', 'keys', LogAttributes['userAgent.browser.name'] != '', 'browsers', UserId != '', 'apps', 'others') AS caller,
        ${stepOf("Timestamp")} AS step, count() AS calls, countIf(Status >= 500) AS failed, quantileTDigestState(0.95)(DurationMs) AS took
      FROM logs WHERE ${where(scope)} AND Kind = 'request' GROUP BY service, method, route, caller, step
    ) GROUP BY service, method, route, caller`,
    { params: params as never },
  );

type Jobs = { kind: string; service: string; instance: string; clock: number; points: Points; p95: number; wait: number };
const readJobs = (scope: Scope, params: object) =>
  query<Jobs>(
    `SELECT kind, service, instance, max(clock) AS clock, groupArray((step, calls, failed)) AS points, quantileTDigestMerge(0.95)(took) AS p95, ifNull(sum(waited) / nullIf(sum(told), 0), 0) AS wait FROM (
      SELECT TaskKind AS kind, ServiceName AS service, InstanceId AS instance, ${stepOf("Timestamp")} AS step,
        count() AS calls, countIf(Outcome IN ('failed', 'retry')) AS failed, quantileTDigestState(0.95)(${TOOK}) AS took,
        sum(${WAITED}) AS waited, count(${WAITED}) AS told, max(startsWith(LogAttributes['task.key'], 'clock:') OR LogAttributes['task.schedule'] != '') AS clock
      FROM logs WHERE ${where(scope)} AND Kind = 'task' AND TaskKind != '' GROUP BY kind, service, instance, step
    ) GROUP BY kind, service, instance`,
    { params: params as never },
  );

/** Above this many spans one trace in several is read, whole, and the counts are multiplied back: about 1% off for a million. */
const MOST_SPANS = 200_000;
async function sampling(scope: Scope, params: object) {
  const [row] = await query<{ spans: number }>(`SELECT count() AS spans FROM spans WHERE ${where(scope)}`, { params: params as never });
  return Math.max(1, Math.ceil((row?.spans ?? 0) / MOST_SPANS));
}
const kept = (scope: Scope) => `${where(scope)} AND cityHash64(TraceId) % {one:UInt32} = 0`;
/**
 * What each service did in a trace, and what for: the route it was asked, or the queue of its job. Read in one pass,
 * because putting two halves of the same spans together by their trace costs three times as much.
 */
const IN_TRACE = (scope: Scope, of: string, what: string) => `(
      SELECT ServiceName AS service, max(SpanKind = 'Server') AS served, anyIf(toString(HttpRoute), SpanKind = 'Server') AS route, anyIf(toString(TaskKind), TaskKind != '') AS queue, ${what} AS did
      FROM spans WHERE ${kept(scope)} AND (SpanKind = 'Server' OR TaskKind != '' OR ${of}) GROUP BY cityHash64(TraceId), ServiceName HAVING notEmpty(did))`;
/** The table a statement is about: the first one it names. */
const NAMED = String.raw`(?i)\\b(?:from|into|update|join)\\s+(?:only\\s+)?(?:["\x60\\[]?\\w+["\x60\\]]?\\.)?["\x60\\[]?(\\w+)`;
export const TABLE = `if(NOT HasStatement, '', if(SpanAttributes['db.collection.name'] != '', SpanAttributes['db.collection.name'], extract(DbStatement, '${NAMED}')))`;
/** The same from the counts of each minute: a store has a few hundred statements, and looking into each call of them is half the time of the map. */
const NAMES = `(SELECT (groupArray(Hash), groupArray(table)) FROM (SELECT Hash, extract(any(Statement), '${NAMED}') AS table FROM query_1m WHERE Minute >= toStartOfMinute(toDateTime64({from:String}, 3)) AND Minute < toDateTime64({to:String}, 3) AND Environment = {env:String} GROUP BY Hash))`;
const TABLE_BY_NAME = "multiIf(NOT HasStatement, '', SpanAttributes['db.collection.name'] != '', SpanAttributes['db.collection.name'], transform(DbStatementHash, names.1, names.2, ''))";

const HANDLERS = 600_000;
/**
 * Which module answers a route. Our Nest and Adonis packages write it on the request itself. Of other code it is
 * the last to start under the request, since what stands before it (a guard, a middleware) runs first. Twenty
 * requests of a route tell it, and it changes with a release at most: it is a third of the map, read once in ten minutes.
 */
const readHandlers = (scope: Scope, params: object) =>
  keep(`handlers ${scope.env} ${Math.round((scope.to - scope.from) / HANDLERS)} ${Math.floor(scope.to / HANDLERS)}`, HANDLERS, () => query<{ service: string; route: string; module: string }>(
    `WITH asked AS (
      SELECT ServiceName AS service, toString(HttpRoute) AS route, arrayJoin(groupArraySorted(20)((cityHash64(SpanId), SpanId, toString(SpanAttributes['vigie.module'])))) AS one, one.2 AS id, one.3 AS written
      FROM spans WHERE ${where(scope)} AND SpanKind = 'Server' GROUP BY service, route
    )
    SELECT service, route, argMax(module, (own, times)) AS module FROM (
      SELECT service, route, written AS module, 1 AS own, count() AS times FROM asked WHERE written != '' GROUP BY service, route, module
      UNION ALL
      SELECT service, route, code.folder AS module, 0 AS own, count() AS times
      FROM (SELECT ParentSpanId, argMax(${MODULE}, Timestamp) AS folder FROM spans WHERE ${where(scope)} AND ${FILE} != '' AND ${MODULE} != '' AND ParentSpanId IN (SELECT id FROM asked WHERE written = '') GROUP BY ParentSpanId) AS code
      INNER JOIN asked ON asked.id = code.ParentSpanId GROUP BY service, route, module
    ) GROUP BY service, route`,
    { params: params as never },
  ));

type Calls = { service: string; served: number; route: string; queue: string; instance: string; callee: string; table: string; points: Points; p95: number; refused: number };
/** What is asked of stores and providers, by the route and the queue it was asked for. */
const readCalls = (scope: Scope, params: object) =>
  query<Calls>(
    `WITH ${NAMES} AS names SELECT service, served, route, queue, instance, callee, table, groupArray((step, calls, failed)) AS points, quantileTDigestMerge(0.95)(took) / 1e6 AS p95, sum(refused) AS refused FROM (
      SELECT service, served, route, queue, if(queue = '', '', one.1) AS instance, one.2 AS callee, one.3 AS table, one.4 AS step, count() AS calls, countIf(one.5) AS failed, countIf(one.6) AS refused, quantileTDigestState(0.95)(one.7) AS took
      FROM ${IN_TRACE(scope, OUTBOUND, `groupArrayIf((toString(InstanceId), ${CALLEE}, ${TABLE_BY_NAME}, ${stepOf("Timestamp")}, StatusCode = 'Error', HttpStatus = 429, Duration), ${OUTBOUND})`)} ARRAY JOIN did AS one
      WHERE served OR queue != '' GROUP BY service, served, route, queue, instance, callee, table, step
    ) GROUP BY service, served, route, queue, instance, callee, table`,
    { params: params as never },
  );

const DAY = 86_400_000;
type Beat = { service: string; instance: string; last: number };
/** A process that has nothing to do still sends its metrics. */
const readBeats = (scope: Scope, params: object) =>
  query<Beat>(
    `SELECT service, instance, max(ended) AS last FROM (
      SELECT ServiceName AS service, InstanceId AS instance, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS ended FROM logs WHERE ${where(scope)} AND InstanceId != '' GROUP BY service, instance
      UNION ALL
      SELECT ServiceName AS service, Attributes['service.instance.id'] AS instance, toUnixTimestamp64Milli(toDateTime64(max(TimeUnix), 3)) AS ended FROM metrics_gauge WHERE ${where(scope, "TimeUnix")} AND MetricName = 'process.cpu.utilization' AND instance != '' GROUP BY service, instance
    ) GROUP BY service, instance`,
    { params: params as never },
  );
/** The service of the processes that took work and went quiet before the period began. */
const readGone = async (scope: Scope, workers: string[]) =>
  workers.length
    ? query<Beat>(
        `SELECT ServiceName AS service, InstanceId AS instance, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS last FROM logs
        WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND InstanceId IN {workers:Array(String)} GROUP BY service, instance`,
        { params: { ...scopeParams(scope), from: dt(scope.to - DAY), workers } },
      )
    : [];
/** One service answering another: its first span has a parent that another service wrote. */
const readBetween = (scope: Scope, params: object) =>
  query<{ from: string; route: string; to: string; hosts: string[]; calls: number; failed: number }>(
    `WITH answers AS (SELECT TraceId, ParentSpanId, ServiceName, StatusCode = 'Error' AS failed FROM spans WHERE ${kept(scope)} AND SpanKind IN ('Server', 'Consumer') AND ParentSpanId != '')
    SELECT caller.ServiceName AS from, any(asked.route) AS route, answer.ServiceName AS to, groupUniqArray(caller.host) AS hosts, count() AS calls, countIf(answer.failed) AS failed
    FROM answers AS answer
    INNER JOIN (SELECT TraceId, SpanId, ServiceName, toString(PeerHost) AS host FROM spans WHERE ${kept(scope)} AND SpanKind IN ('Client', 'Producer') AND SpanId IN (SELECT ParentSpanId FROM answers)) AS caller ON caller.TraceId = answer.TraceId AND caller.SpanId = answer.ParentSpanId
    LEFT JOIN (SELECT TraceId, ServiceName, any(HttpRoute) AS route FROM spans WHERE ${kept(scope)} AND SpanKind = 'Server' AND TraceId IN (SELECT TraceId FROM answers) GROUP BY TraceId, ServiceName) AS asked ON asked.TraceId = caller.TraceId AND asked.ServiceName = caller.ServiceName
    WHERE caller.ServiceName != answer.ServiceName GROUP BY from, asked.route, to`,
    { params: params as never },
  );

/** Who puts work in a queue: the event the app leaves on the span that recorded it. */
const readProducers = (scope: Scope, params: object) =>
  query<{ service: string; route: string; job: string; kind: string; calls: number }>(
    `SELECT service, route, queue AS job, kind, count() AS calls
    FROM ${IN_TRACE(scope, "notEmpty(RecordedTasks)", "groupArrayArray(arrayFilter(kind -> kind != '', arrayMap((name, about) -> if(name = 'task.recorded', about['task.kind'], ''), EventsName, EventsAttributes)))")} ARRAY JOIN did AS kind
    GROUP BY service, route, job, kind`,
    { params: params as never },
  );

/** How full the pool is and how often the cache knows, over the last minutes. */
const readFacts = (scope: Scope, params: object) =>
  Promise.all([
    query<{ used: number; all: number }>(
      `SELECT sumIf(latest, state = 'used') AS used, sum(latest) AS all FROM (SELECT Attributes['state'] AS state, argMax(Value, TimeUnix) AS latest FROM metrics_gauge WHERE MetricName = 'db.client.connection.count' AND ${where(scope, "TimeUnix")} AND TimeUnix >= toDateTime64({to:String}, 3) - INTERVAL 5 MINUTE GROUP BY ServiceName, Attributes)`,
      { params: params as never },
    ),
    query<{ found: number; asked: number }>(`SELECT countIf(SpanAttributes['cache.hit'] = 'true') AS found, countIf(SpanAttributes['cache.hit'] != '') AS asked FROM spans WHERE ${kept(scope)} AND SpanAttributes['cache.hit'] != ''`, { params: params as never }),
  ]);

/** How long the slowest of each service, and of each thing that is called, take. Two halves cannot be put together: it is read for the whole of each. */
const readSlow = (scope: Scope, params: object) =>
  Promise.all([
    query<{ id: string; p95: number }>(`SELECT ServiceName AS id, quantileTDigest(0.95)(DurationMs) AS p95 FROM logs WHERE ${where(scope)} AND Kind = 'request' GROUP BY id`, { params: params as never }),
    query<{ id: string; p95: number }>(`SELECT ${CALLEE} AS id, quantileTDigest(0.95)(Duration) / 1e6 AS p95 FROM spans WHERE ${kept(scope)} AND ${OUTBOUND} GROUP BY id`, { params: params as never }),
  ]);

/** More processes of one service than this stopped: they are one row. */
const FEW = 3;

/** The whole system over a period, a day at most: who calls, what answers, what it puts off, who does that later, and what it all leans on. */
export async function trafficMap(input: ScopeInput): Promise<TrafficMap> {
  const { scope, times, step, params: base } = mapScope({ ...input, from: Math.max(input.from, input.to - DAY), services: undefined });
  const one = await sampling(scope, base);
  const params = { ...base, one };
  const [requests, handlers, called, jobs, { queues, runs }, beats, between, producers, [pool, cache], [slowServices, slowCallees]] = await Promise.all([
    readRequests(scope, params),
    readHandlers(scope, params),
    readCalls(scope, params),
    readJobs(scope, params),
    readQueues({ ...input, from: scope.from, services: undefined }),
    readBeats(scope, params),
    readBetween(scope, params),
    readProducers(scope, params),
    readFacts(scope, params),
    readSlow(scope, params),
  ]);

  const places = new Map<string, Place>();
  const ribbons = new Map<string, Ribbon>();
  const place = (id: string, kind: PlaceKind, name: string, more: Partial<Place> = {}) => places.get(id) ?? (places.set(id, { id, kind, name, calls: Array<number>(times.length).fill(0), failed: Array<number>(times.length).fill(0), p95: 0, ...more }), places.get(id)!);
  const enter = (to: Place, points: Points, p95 = 0, by = 1) => {
    for (const [at, calls, failed] of points) {
      if (at >= times.length) continue;
      to.calls[at]! += calls * by;
      to.failed[at]! += failed * by;
    }
    to.p95 = Math.max(to.p95, p95);
  };
  const ribbon = (from: string, to: string, calls: number, failed = 0) => {
    const known = ribbons.get(`${from}>${to}`);
    if (known) [known.calls, known.failed] = [known.calls + calls, known.failed + failed];
    else ribbons.set(`${from}>${to}`, { from, to, calls, failed });
  };
  const summed = (points: Points): [number, number] => points.reduce(([all, bad], [, calls, failed]) => [all + calls, bad + failed], [0, 0]);

  const service = (name: string) => place(idOf.service(name), "service", name);
  const module = (of: string, route: string) => {
    const folder = handlers.find((handler) => handler.service === of && handler.route === route)?.module || areaOf(route);
    return place(idOf.module(of, folder), "module", moduleName(folder), { in: service(of).id });
  };

  const routes = new Map<string, MapRoute>();
  // A service that is called by another one is no client of its own.
  const inside = new Map<string, number>();
  for (const { to, calls } of between) inside.set(to, (inside.get(to) ?? 0) + calls * one);
  for (const { service: of, method, route, caller, points, p95 } of requests) {
    const here = module(of, route);
    enter(service(of), points, p95);
    enter(here, points, p95);
    const [calls, failed] = summed(points);
    const key = `${of} ${method} ${route}`;
    const known = routes.get(key) ?? { module: here.id, service: of, method, route, calls: 0, failed: 0, p95: 0 };
    routes.set(key, { ...known, calls: known.calls + calls, failed: known.failed + failed, p95: Math.max(known.p95, p95) });
    const taken = caller === "others" ? Math.min(calls, inside.get(of) ?? 0) : 0;
    if (taken) inside.set(of, inside.get(of)! - taken);
    if (calls - taken < calls * 0.05) continue;
    enter(place(idOf.caller(caller), "caller", CALLERS[caller]), points, 0, (calls - taken) / calls);
    ribbon(idOf.caller(caller), here.id, calls - taken, failed);
  }

  /* Who works on the queues. One process that stopped stands apart from those that go on. */
  const holding = new Set(runs.filter(isHeld).map(({ worker }) => worker));
  beats.push(...(await readGone(scope, [...holding].filter((worker) => worker && !beats.some(({ instance }) => instance === worker)))));
  const worksOn = new Set([...jobs.map((job) => job.service), ...beats.filter(({ instance }) => holding.has(instance)).map((beat) => beat.service)]);
  const workers = new Map<string, Place>();
  for (const of of worksOn) {
    const own = beats.filter((beat) => beat.service === of);
    const gone = own.filter(({ instance }) => holding.has(instance));
    const live = own.filter((beat) => !gone.includes(beat) && scope.to - beat.last < Math.max(5 * 60_000, step));
    const processes = (those: Beat[], stopped: boolean) => those.map(({ instance, last }) => ({ name: instance, last, calls: Array<number>(times.length).fill(0), stopped, running: runs.filter((run) => run.worker === instance && hasSlot(run)).length, slots: slots() ?? 0 }));
    const several = (many: number, rest: string) => (worksOn.size === 1 ? `${many} workers` : rest);
    const apart = gone.length > FEW ? [gone] : gone.map((beat) => [beat]);
    for (const those of apart) {
      const at = Math.min(...those.map(({ last }) => last));
      const row = place(those.length > 1 ? idOf.worker(of, "stopped") : idOf.worker(of, those[0]!.instance), "worker", those.length > 1 ? several(those.length, of) : those[0]!.instance, { in: idOf.service(of), processes: processes(those, true), trouble: { at, says: "Silent" } });
      for (const { instance } of those) workers.set(`${of}/${instance}`, row);
    }
    const alone = live.length === 1 && gone.length > 0;
    const rest = place(alone ? idOf.worker(of, live[0]!.instance) : `worker:${of}`, "worker", alone ? live[0]!.instance : live.length > 1 ? several(live.length, of) : of, { in: idOf.service(of), processes: processes(live, false) });
    workers.set(of, rest);
    if (!live.length && gone.length) places.delete(rest.id);
  }
  const workerOf = (of: string, instance: string) => workers.get(`${of}/${instance}`) ?? workers.get(of) ?? null;

  for (const { kind, service: of, instance, clock, points, p95 } of jobs) {
    const queue = place(idOf.queue(kind), "queue", kind);
    const [calls, failed] = summed(points);
    enter(queue, points, p95);
    const worker = workerOf(of, instance);
    if (worker) {
      if (!places.has(worker.id)) places.set(worker.id, worker);
      enter(worker, points, p95);
      const process = worker.processes?.find(({ name }) => name === instance);
      if (process) for (const [at, many] of points) if (at < times.length) process.calls[at]! += many;
      ribbon(queue.id, worker.id, calls, failed);
    }
    if (!clock) continue;
    enter(place(idOf.caller("schedules"), "caller", CALLERS.schedules), points.map(([at, many]) => [at, many, 0]));
    ribbon(idOf.caller("schedules"), queue.id, calls);
  }
  // A job that puts more work in a queue is known by its own queue.
  for (const { service: of, route, job, kind, calls } of producers) {
    const from = route ? module(of, route) : job ? place(idOf.queue(job), "queue", job) : service(of);
    ribbon(from.id, place(idOf.queue(kind), "queue", kind).id, calls * one);
  }
  for (const { id, noun, blocker, jam: { runs: waiting, oldest, says } } of queues) {
    const queue = places.get(idOf.queue(id)) ?? (waiting ? place(idOf.queue(id), "queue", id) : null);
    if (queue) Object.assign(queue, { waiting, noun, oldest, ...(says === "put off" && { putOff: true }), trouble: blocker ? { at: blocker.since, says: "Blocked", by: blocker.host ? calleeOf(blocker.host).id : [...workers.values()].find(({ processes }) => processes?.some(({ name }) => name === blocker.name))?.id } : undefined } satisfies Partial<Place>);
  }

  /* What it all leans on. A host that is one of these services is that service. */
  const answered = new Map(between.flatMap(({ hosts, to }) => hosts.filter(Boolean).map((host) => [calleeOf(host).id, to])));
  for (const { from, route, to, calls, failed } of between) ribbon((route ? module(from, route) : (workers.get(from) ?? service(from))).id, service(to).id, calls * one, failed * one);
  const refused = new Map<string, number>();
  const through = new Map<string, TrafficMap["through"][number]>();
  for (const { service: of, by, instance, callee, table, points, p95, refused: times429, during } of [...called.filter(({ served }) => served).map((call) => ({ ...call, by: call.route, during: "route" as const })), ...called.filter(({ queue }) => queue).map((call) => ({ ...call, by: call.queue, during: "queue" as const }))]) {
    const about = calleeOf(callee);
    if (answered.has(about.id)) continue;
    const [calls, failed] = summed(points);
    const store = place(about.id, about.kind, about.name);
    enter(store, points, p95, one);
    refused.set(store.id, (refused.get(store.id) ?? 0) + times429);
    const to = about.kind === "database" ? place(idOf.table(callee, table), "table", table || "other", { in: store.id }) : store;
    if (to !== store) enter(to, points, p95, one);
    const from = during === "route" ? module(of, by) : workerOf(of, instance);
    if (from) ribbon(from.id, to.id, calls * one, failed * one);
    if (during === "route") continue;
    const key = `${by}>${to.id}`;
    through.set(key, { queue: idOf.queue(by), to: to.id, calls: (through.get(key)?.calls ?? 0) + calls * one });
  }
  for (const { id, p95 } of slowServices) { const known = places.get(idOf.service(id)); if (known) Object.assign(known, { p95, machines: beats.filter((beat) => beat.service === id && scope.to - beat.last < Math.max(5 * 60_000, step)).length }); }
  for (const { id, p95 } of slowCallees) { const known = places.get(calleeOf(id).id); if (known) known.p95 = p95; }
  const database = [...places.values()].find(({ kind }) => kind === "database");
  if (database && pool[0]?.all) database.fact = `${Math.round(pool[0].used)} of ${Math.round(pool[0].all)} connections`;
  const known = [...places.values()].find(({ kind }) => kind === "cache");
  if (known && cache[0]?.asked) known.fact = `${Math.round((cache[0].found / cache[0].asked) * 100)}% found`;

  const providers = [...places.values()].filter(({ kind }) => kind === "provider");
  const names = tellApart(providers.map(({ id, name }) => ({ host: id.slice(9), name })));
  for (const row of providers) row.name = names.get(row.id.slice(9))!;
  for (const row of places.values()) {
    if (row.kind === "caller" || row.kind === "worker" || row.kind === "queue") continue;
    const failing = failingSince(row);
    if (failing) row.trouble = { at: times[failing.step]!, says: (refused.get(row.id) ?? 0) * one * 2 >= total(row.failed) ? "Refuses" : "Fails", share: failing.share };
  }
  return { times, step, minutes: (scope.to - scope.from) / 60_000, places: [...places.values()], ribbons: [...ribbons.values()], through: [...through.values()], routes: [...routes.values()].toSorted((a, b) => b.calls - a.calls) };
}

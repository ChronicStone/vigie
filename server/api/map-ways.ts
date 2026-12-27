import { query } from "../lib/clickhouse.ts";
import { scopeParams, where, type Scope, type ScopeInput } from "./http.ts";
import { CALLEE, calleeOf, FILE, idOf, mapScope, MODULE, OUTBOUND, TABLE } from "./map.ts";
import { openRuns } from "./open-runs.ts";

const CLASS = `extract(${FILE}, '([^/]+?)\\.[a-z]+$')`;
/** `payment-ingest.handler` is PaymentIngestHandler. */
export const className = (file: string) => file.split(/[._-]/).filter(Boolean).map((part) => part[0]!.toUpperCase() + part.slice(1)).join("");

/** One place a call stops at, on its way. Times are from the start of what is followed. */
export type Stop = { id: string; name: string; at: number; took: number; calls: number; failed: boolean; /** Not work: it stood in a queue. */ waited?: true; says?: string };
export type Way = { title: string; /** An order, a request: what one follows. */ kind: "route" | "thing"; runs: number; from: number; took: number; stops: Stop[]; /** The requests it went through: the map knows which row answers them. */ asked: { service: string; route: string }[]; service: string; trace: string; trouble?: { at: number; says: string; in: string } };

export type WaySpan = { trace: string; id: string; parent: string; service: string; at: number; took: number; module: string; file: string; callee: string; table?: string; route?: string; job: string; failed: boolean };
/** Where the time of these traces went, stop by stop, as one of them on average. */
export function stopsOf(spans: readonly WaySpan[], start: (trace: string) => number): Stop[] {
  const traces = new Set(spans.map(({ trace }) => trace)).size;
  const byId = new Map(spans.map((span) => [`${span.trace} ${span.id}`, span]));
  const below = new Map<string, number>();
  for (const span of spans) below.set(`${span.trace} ${span.parent}`, (below.get(`${span.trace} ${span.parent}`) ?? 0) + span.took);
  // A call that one of these services answered is not a provider: the answer has its own span.
  const answered = new Set(spans.filter((span) => { const caller = byId.get(`${span.trace} ${span.parent}`); return caller && caller.service !== span.service; }).map((span) => `${span.trace} ${span.parent}`));
  const stops = new Map<string, Stop & { seen: number }>();
  for (const { callee: called, ...span } of spans) {
    const callee = answered.has(`${span.trace} ${span.id}`) ? "" : called;
    const parent = byId.get(`${span.trace} ${span.parent}`);
    const placed = span.file ? span : parent?.file ? parent : null;
    const id = callee ? (span.table ? idOf.table(callee, span.table) : calleeOf(callee).id) : placed ? idOf.class(span.service, placed.module || placed.file, className(placed.file)) : idOf.service(span.service);
    const name = callee ? span.table || calleeOf(callee).name : placed ? className(placed.file) : span.service;
    const own = Math.max(0, span.took - (callee ? 0 : (below.get(`${span.trace} ${span.id}`) ?? 0)));
    const at = span.at - start(span.trace);
    const stop = stops.get(id);
    if (stop) Object.assign(stop, { at: stop.at + at, took: stop.took + own, calls: stop.calls + 1, seen: stop.seen + 1, failed: stop.failed || Boolean(span.failed) });
    else stops.set(id, { id, name, at, took: own, calls: 1, seen: 1, failed: Boolean(span.failed) });
  }
  return [...stops.values()].map(({ seen, ...stop }) => ({ ...stop, at: stop.at / seen, took: stop.took / traces, calls: stop.calls / traces })).toSorted((a, b) => a.at - b.at);
}

const askedIn = (spans: readonly WaySpan[]) => [...new Map(spans.filter(({ route }) => route).map(({ service, route = "" }) => [`${service} ${route}`, { service, route }])).values()];
const WAY_SPANS = `SELECT TraceId AS trace, SpanId AS id, ParentSpanId AS parent, ServiceName AS service, toUnixTimestamp64Micro(toDateTime64(Timestamp, 6)) / 1000 AS at, Duration / 1e6 AS took, ${MODULE} AS module, ${CLASS} AS file, if(${OUTBOUND}, ${CALLEE}, '') AS callee, ${TABLE} AS table, if(SpanKind = 'Server', toString(HttpRoute), '') AS route, toString(TaskKind) AS job, StatusCode = 'Error' AS failed FROM spans`;

/** The usual way of a route: its last fifty requests, laid over each other. */
export async function routeWay(input: ScopeInput & { service: string; method: string; route: string }): Promise<Way | null> {
  const { scope, params: base } = mapScope({ ...input, services: undefined });
  const params = { ...base, service: input.service, name: `${input.method} ${input.route}`, route: input.route, method: input.method };
  const traces = await query<{ trace: string; at: number; took: number }>(
    `SELECT TraceId AS trace, toUnixTimestamp64Micro(toDateTime64(Timestamp, 6)) / 1000 AS at, Duration / 1e6 AS took FROM spans WHERE ${where(scope)} AND ServiceName = {service:String} AND HttpRoute = {route:String} AND SpanAttributes['http.request.method'] = {method:String} AND StatusCode != 'Error' ORDER BY Timestamp DESC LIMIT 50`,
    { params: params as never },
  );
  if (!traces.length) return null;
  const spans = await query<WaySpan>(`${WAY_SPANS} WHERE ${where(scope)} AND TraceId IN {traces:Array(String)}`, { params: { ...params, traces: traces.map(({ trace }) => trace) } as never });
  const starts = new Map(traces.map(({ trace, at }) => [trace, at]));
  return { title: `${input.method} ${input.route}`, kind: "route", runs: traces.length, from: traces[0]!.at, took: traces.reduce((sum, { took }) => sum + took, 0) / traces.length, stops: stopsOf(spans, (trace) => starts.get(trace) ?? 0), asked: askedIn(spans), service: input.service, trace: traces[0]!.trace };
}

type ThingRun = { trace: string; kind: string; at: number; took: number; wait: number; type: string; outcome: string; service: string; instance: string };
/** Which service a worker belongs to, by the last thing it said. */
const serviceOf = async (scope: Scope, instance: string) => (await query<{ service: string }>(`SELECT argMax(ServiceName, Timestamp) AS service FROM logs WHERE ${where(scope)} AND InstanceId = {instance:String}`, { params: { ...scopeParams(scope), instance } as never }))[0]?.service ?? "";

/** One order, one invoice: the request that made it, every job that ran for it, the time it stood in each queue, up to where it is now. */
export async function thingWay(input: ScopeInput & { thing: string }): Promise<Way | null> {
  const { scope, params: base } = mapScope({ ...input, from: Math.min(input.from, input.to - 86_400_000), services: undefined });
  const params = { ...base, thing: input.thing };
  const [runs, open, asked] = await Promise.all([
    query<ThingRun>(
      `SELECT TraceId AS trace, TaskKind AS kind, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) - DurationMs AS at, DurationMs AS took, toFloat64OrZero(LogAttributes['task.waitMs']) AS wait, upper(LogAttributes['taskOutcome.type']) AS type, Outcome AS outcome, ServiceName AS service, InstanceId AS instance
       FROM logs WHERE ${where(scope)} AND Kind = 'task' AND LogAttributes['task.key'] = {thing:String} ORDER BY at LIMIT 200`,
      { params: params as never },
    ),
    openRuns(scope, { find: input.thing }).then((all) => all.filter(({ key }) => key === input.thing)),
    query<{ trace: string }>(`SELECT DISTINCT TraceId AS trace FROM spans WHERE ${where(scope)} AND notEmpty(RecordedTasks) AND arrayExists(facts -> facts['task.key'] = {thing:String}, EventsAttributes) LIMIT 20`, { params: params as never }),
  ]);
  if (!runs.length && !open.length) return null;
  const ids = [...new Set([...asked, ...runs].map(({ trace }) => trace))].filter(Boolean);
  const spans = await query<WaySpan>(`${WAY_SPANS} WHERE ${where(scope)} AND TraceId IN {traces:Array(String)}`, { params: { ...params, traces: ids } as never });
  const first = Math.min(...runs.map(({ at, wait }) => at - wait), ...open.map(({ since }) => since), ...spans.map(({ at }) => at));
  const traces = new Set(spans.map(({ trace }) => trace)).size;
  const work = stopsOf(spans, () => first).map((stop) => ({ ...stop, took: stop.took * traces, calls: Math.round(stop.calls * traces) }));
  const held = open.find(({ state, worker }) => state === "held" && worker);
  const still = held ?? open.find(({ state }) => state === "waiting" || state === "held");
  const queues = [...new Set([...runs, ...open].map(({ kind }) => kind))].map((kind): Stop => {
    const mine = runs.filter((run) => run.kind === kind);
    const now = open.find((run) => run.kind === kind);
    const left = now ? (now.started || scope.to) - now.since : 0;
    const start = Math.min(...mine.map(({ at, wait }) => at - wait), ...(now ? [now.since] : []));
    return { id: idOf.queue(kind), name: kind, at: start - first, took: Math.max(left, mine.reduce((sum, { wait }) => sum + wait, 0)), calls: Math.max(1, mine.length), failed: mine.length ? mine.at(-1)!.outcome === "failed" : still === now && !held, waited: true };
  });
  const last = runs.findLast((run) => run.outcome === "failed" && !runs.some((later) => later.kind === run.kind && later.at > run.at)) ?? runs.at(-1);
  const worker = held && { id: idOf.worker(await serviceOf(scope, held.worker), held.worker), name: held.worker };
  const stops = [...queues, ...work, ...(held && worker ? [{ ...worker, at: held.started - first, took: scope.to - held.started, calls: 1, failed: true }] : [])];
  // Held by a worker, standing in a queue, or its last try did not work: the first of these that is true.
  const trouble = held && worker
    ? { at: held.started, says: "Blocked", in: worker.id }
    : last?.outcome === "failed"
      ? { at: last.at + last.took, says: last.type === "RETRY" || last.type === "WAIT" ? "Waits to try again" : "Failed", in: idOf.queue(last.kind) }
      : still
        ? { at: still.since, says: still.state === "held" ? "Blocked" : "Waits", in: idOf.queue(still.kind) }
        : undefined;
  return {
    title: input.thing,
    kind: "thing",
    runs: runs.length + open.length,
    from: first,
    took: (trouble || !last ? scope.to : last.at + last.took) - first,
    stops: stops.toSorted((a, b) => a.at - b.at),
    asked: askedIn(spans),
    service: last?.service ?? "",
    trace: held?.traceId || last?.trace || ids[0] || "",
    trouble,
  };
}

/** What can be followed: the busiest routes, and the things that wait now, those a worker holds first. */
export async function mapWays(input: ScopeInput) {
  const { scope, params } = mapScope({ ...input, services: undefined });
  const [routes, open] = await Promise.all([
    query<{ service: string; method: string; route: string; requests: number; p95: number }>(
      `SELECT ServiceName AS service, Method AS method, Route AS route, sum(Requests) AS requests, quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)[2] AS p95 FROM req_1m WHERE Minute >= toDateTime64({from:String}, 3) AND Minute < toDateTime64({to:String}, 3) AND Environment = {env:String} AND Route != '' GROUP BY service, method, route ORDER BY requests DESC LIMIT 12`,
      { params: params as never },
    ),
    openRuns(scope),
  ]);
  const things = new Map<string, { thing: string; at: number; held: boolean }>();
  for (const run of open.filter(({ key, state }) => key && !key.startsWith("clock:") && (state === "held" || state === "waiting")).toSorted((a, b) => Number(b.state === "held") - Number(a.state === "held") || a.since - b.since)) if (!things.has(run.key)) things.set(run.key, { thing: run.key, at: run.started || run.since, held: run.state === "held" });
  return { routes, things: [...things.values()].slice(0, 5) };
}

export type Asked = { name: string; /** Of a statement: its page. "0" for the rest. */ hash: string; calls: number; failed: number; p95: number; took: number };
/** What a store or a provider is asked: its statements, its commands or its operations, by the time they take. From the last hour of the period. */
export async function mapAsked(input: ScopeInput & { callee: string; table?: string }): Promise<Asked[]> {
  const { scope } = mapScope({ ...input, services: undefined });
  const recent: Scope = { ...scope, from: Math.max(scope.from, scope.to - 3_600_000) };
  return query<Asked>(
    `SELECT multiIf(DbStatement != '', DbStatement, SpanAttributes['provider.operation'] != '', SpanAttributes['provider.operation'], SpanName) AS name, toString(anyIf(DbStatementHash, DbStatement != '')) AS hash, count() AS calls, countIf(StatusCode = 'Error') AS failed, quantileTDigest(0.95)(Duration) / 1e6 AS p95, sum(Duration) / 1e6 AS took
     FROM spans WHERE ${where(recent)} AND ${OUTBOUND} AND ${CALLEE} = {callee:String}${input.table === undefined ? "" : ` AND ${TABLE} = {table:String}`} GROUP BY name ORDER BY took DESC LIMIT 12`,
    { params: { ...scopeParams(recent), callee: input.callee, table: input.table ?? "" } as never },
  );
}

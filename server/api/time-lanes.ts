import { callOf, lanesOf, type LaneSpan, type TimeLanes } from "../answers/time-lanes.ts";
import { registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { engineName } from "../lib/said-calls.ts";
import { MS, type ScopeInput, scopeOf, scopeParams, where } from "./http.ts";

/** What says of a call what it is: the rest of its fields stays in the store. */
const TOLD = ["db.system", "redis.command", "url.full", "provider.operation", "gen_ai.request.model", "gen_ai.response.model", "ai.model.id", "vigie.ai.kind"];
/** Past that a trace is not read whole. */
const MOST = 20_000;
const NAMES = { engine: (system: string) => system && engineName(system), host: (peer: string) => registry.catalog.providers[peer] ?? peer.replace(/^(?:api|www)\./, "") };

/** What one trace waited for, one lane for each thing, or with `span` only the call that it is part of. null: it is no longer kept. */
export async function traceLanes(trace: string, span = ""): Promise<TimeLanes | null> {
  const spans = await query<LaneSpan>(
    `SELECT SpanId AS id, ParentSpanId AS parent, SpanName AS name, SpanKind AS kind, ServiceName AS service, toUnixTimestamp64Micro(toDateTime64(Timestamp, 6)) / 1000 AS start, Duration / 1e6 AS duration, StatusCode AS status, mapFilter((k, v) -> has({told:Array(String)}, k), SpanAttributes) AS attrs, substringUTF8(DbStatement, 1, 400) AS statement, PeerHost AS peer, HttpStatus AS httpStatus
     FROM spans WHERE TraceId = {trace:String} ORDER BY Timestamp LIMIT ${MOST}`,
    { params: { trace, told: TOLD } },
  );
  return lanesIn(spans, span);
}
/** The same, of spans that were read already. */
export const lanesIn = (spans: readonly LaneSpan[], span = "") => lanesOf(callOf(spans, span), NAMES);

/** Those of these traces that are still there: a store keeps some of them only, and not as long as the calls. */
export async function keptOf(calls: readonly { trace: string }[]) {
  const traces = calls.map(({ trace }) => trace).filter(Boolean);
  const kept = traces.length ? await query<{ trace: string }>("SELECT DISTINCT TraceId AS trace FROM spans WHERE TraceId IN {traces:Array(String)}", { params: { traces } }) : [];
  return new Set(kept.map(({ trace }) => trace));
}
/** Among so many calls, the first whose trace is kept is the one that is shown. */
const AMONG = 50;

/** The slowest call of a route in the period, or with `failed` the last one that failed. null: none of them left a trace. */
export async function routeCall(input: ScopeInput & { method: string; route: string; failed?: boolean }) {
  const scope = scopeOf(input);
  const calls = await query<{ trace: string; span: string; at: number; took: number; status: number }>(
    `SELECT TraceId AS trace, SpanId AS span, ${MS("Timestamp")} AS at, DurationMs AS took, Status AS status FROM logs WHERE ${where(scope)} AND Kind = 'request' AND Method = {method:String} AND Route = {route:String} AND TraceId != ''
     ORDER BY ${input.failed ? "Status >= 500 DESC, Timestamp DESC" : "DurationMs DESC"} LIMIT ${AMONG}`,
    { params: { ...scopeParams(scope), method: input.method, route: input.route } },
  );
  const kept = await keptOf(calls);
  const call = calls.find(({ trace }) => kept.has(trace)) ?? calls[0];
  if (!call) return null;
  const { span, ...said } = call;
  return { ...said, hasFailed: call.status >= 500, lanes: await traceLanes(call.trace, span) };
}
export type RouteCall = NonNullable<Awaited<ReturnType<typeof routeCall>>>;

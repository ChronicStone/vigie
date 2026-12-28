import { lanesOf, type LaneSpan, type TimeLanes } from "../answers/time-lanes.ts";
import { registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { MS } from "./routes.ts";
import { scopeOf, scopeParams, where, type ScopeInput } from "./http.ts";
import { engineName } from "./statements.ts";

/** What says of a call what it is: the rest of its fields stays in the store. */
const TOLD = ["db.system", "redis.command", "url.full", "provider.operation", "gen_ai.request.model", "gen_ai.response.model", "ai.model.id", "vigie.ai.kind"];
/** Past that a trace is not read whole. */
const MOST = 20_000;
const NAMES = { engine: (system: string) => system && engineName(system), host: (peer: string) => registry.catalog.providers[peer] ?? peer.replace(/^(?:api|www)\./, "") };

/** What one trace waited for, one lane for each thing. null: it is no longer kept. */
export async function traceLanes(trace: string): Promise<TimeLanes | null> {
  const spans = await query<LaneSpan>(
    `SELECT SpanId AS id, ParentSpanId AS parent, SpanName AS name, SpanKind AS kind, ServiceName AS service, toUnixTimestamp64Micro(toDateTime64(Timestamp, 6)) / 1000 AS start, Duration / 1e6 AS duration, StatusCode AS status, mapFilter((k, v) -> has({told:Array(String)}, k), SpanAttributes) AS attrs, substringUTF8(DbStatement, 1, 400) AS statement, PeerHost AS peer, HttpStatus AS httpStatus
     FROM spans WHERE TraceId = {trace:String} ORDER BY Timestamp LIMIT ${MOST}`,
    { params: { trace, told: TOLD } },
  );
  return lanesOf(spans, NAMES);
}

/** The slowest call of a route in the period, or with `failed` the last one that failed. null: none of them left a trace. */
export async function routeCall(input: ScopeInput & { method: string; route: string; failed?: boolean }) {
  const scope = scopeOf(input);
  const [call] = await query<{ trace: string; at: number; took: number; status: number }>(
    `SELECT TraceId AS trace, ${MS("Timestamp")} AS at, DurationMs AS took, Status AS status FROM logs WHERE ${where(scope)} AND Kind = 'request' AND Method = {method:String} AND Route = {route:String} AND TraceId != ''
     ORDER BY ${input.failed ? "Status >= 500 DESC, Timestamp DESC" : "DurationMs DESC"} LIMIT 1`,
    { params: { ...scopeParams(scope), method: input.method, route: input.route } },
  );
  return call ? { ...call, hasFailed: call.status >= 500, lanes: await traceLanes(call.trace) } : null;
}
export type RouteCall = NonNullable<Awaited<ReturnType<typeof routeCall>>>;

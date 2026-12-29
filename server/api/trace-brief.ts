import { nameOf, type StepKind } from "../answers/trace-steps.ts";
import { query } from "../lib/clickhouse.ts";
import { HttpError } from "./http.ts";
import { KIND } from "./trace-search.ts";

/** What a call is named by, for `nameOf`. */
const NAMING = ["db.system", "redis.command", "url.full", "gen_ai.request.model", "gen_ai.response.model", "ai.model.id", "vigie.ai.kind", "vigie.ai.model", "vigie.ai.calls", "vigie.ai.stop"];
const NAMES = "mapFilter((k, v) -> has({names:Array(String)}, k), SpanAttributes)";
type Named = { kind: Exclude<StepKind, "code" | "queue">; name: string; attrs: Record<string, string>; statement: string; peer: string; spanKind: string; httpStatus: number };
const calledOf = ({ name, attrs, statement, peer, spanKind, httpStatus }: Named) => nameOf({ name, attrs, statement, peer, kind: spanKind, httpStatus });

const MINE = "TraceId = {id:String}";
const CALL = `${KIND} != 'code'`;
/** Calls that ran together took their time once. */
const [BEGAN, ENDED] = ["toUnixTimestamp64Nano(Timestamp)", "(toUnixTimestamp64Nano(Timestamp) + toInt64(Duration))"];
const TOOK = `intervalLengthSum(${BEGAN}, ${ENDED}) / 1e6`;
/** Of the hosts that one trace called. */
const MOST = 50;

/** Where a trace spent its time, in few words, however many steps it has: the store adds them up, and none of them is sent. `ms` is time on the clock, so none is longer than the whole. */
export async function traceBrief({ id }: { id: string }) {
  const params = { id, names: NAMING };
  const [[whole], kinds, [repeated], [longest]] = await Promise.all([
    query<{ steps: number; calls: number; lasted: number; called: number }>(
      `SELECT count() AS steps, countIf(${CALL}) AS calls, (max(${ENDED}) - min(${BEGAN})) / 1e6 AS lasted, intervalLengthSumIf(${BEGAN}, ${ENDED}, ${CALL}) / 1e6 AS called FROM spans WHERE ${MINE}`,
      { params },
    ),
    query<{ kind: Named["kind"]; host: string; calls: number; bad: number; ms: number }>(
      `SELECT ${KIND} AS kind, if(kind = 'provider', PeerHost, '') AS host, count() AS calls, countIf(StatusCode = 'Error' OR HttpStatus >= 400) AS bad, ${TOOK} AS ms FROM spans WHERE ${MINE} AND ${CALL} GROUP BY kind, host ORDER BY ms DESC, calls DESC LIMIT ${MOST}`,
      { params },
    ),
    query<Named & { times: number; ms: number }>(
      `SELECT ${KIND} AS kind, any(SpanName) AS name, any(${NAMES}) AS attrs, any(substringUTF8(DbStatement, 1, 2000)) AS statement, any(PeerHost) AS peer, any(SpanKind) AS spanKind, any(HttpStatus) AS httpStatus, count() AS times, ${TOOK} AS ms
       FROM spans WHERE ${MINE} AND ${CALL} GROUP BY kind, if(DbStatement != '', toString(DbStatementHash), SpanName), SpanAttributes['redis.command'] HAVING times > 1 ORDER BY times DESC, ms DESC LIMIT 1`,
      { params },
    ),
    query<Named & { step: string; ms: number; bad: number }>(
      `SELECT ${KIND} AS kind, SpanId AS step, SpanName AS name, ${NAMES} AS attrs, substringUTF8(DbStatement, 1, 2000) AS statement, PeerHost AS peer, SpanKind AS spanKind, HttpStatus AS httpStatus, Duration / 1e6 AS ms, StatusCode = 'Error' OR HttpStatus >= 400 AS bad FROM spans WHERE ${MINE} AND ${CALL} ORDER BY Duration DESC LIMIT 1`,
      { params },
    ),
  ]);
  if (!whole?.steps) throw new HttpError(404, "This trace is gone");
  return {
    id,
    lasted: whole.lasted,
    steps: whole.steps,
    calls: whole.calls,
    /** Outside of any call: the app's own code. */
    own: Math.max(0, whole.lasted - whole.called),
    /** The longest first. A provider is told by its host. */
    kinds,
    /** What was asked more often than anything else, when it was asked more than once. */
    repeated: repeated ? { kind: repeated.kind, name: calledOf(repeated), statement: repeated.statement, times: repeated.times, ms: repeated.ms } : null,
    longest: longest ? { kind: longest.kind, step: longest.step, name: calledOf(longest), ms: longest.ms, bad: Boolean(longest.bad) } : null,
  };
}
export type TraceBrief = Awaited<ReturnType<typeof traceBrief>>;

import { nameOf, type StepKind } from "../answers/trace-steps.ts";
import { query } from "../lib/clickhouse.ts";
import { HttpError } from "./http.ts";
import { KIND } from "./trace-search.ts";
import { BAD_CALL } from "../lib/failed-call.ts";

/** What a call is named by, for `nameOf`. */
const NAMING = ["db.system", "redis.command", "url.full", "gen_ai.request.model", "gen_ai.response.model", "ai.model.id", "vigie.ai.kind", "vigie.ai.model", "vigie.ai.calls", "vigie.ai.stop"];
const NAMES = "mapFilter((k, v) -> has({names:Array(String)}, k), SpanAttributes)";
type Named = { kind: Exclude<StepKind, "code" | "queue">; name: string; attrs: Record<string, string>; statement: string; peer: string; spanKind: string; httpStatus: number };
const calledOf = ({ name, attrs, statement, peer, spanKind, httpStatus }: Named) => nameOf({ name, attrs, statement, peer, kind: spanKind, httpStatus });

const OF_TRACE = "TraceId = {id:String}";
const CALL = `${KIND} != 'code'`;
const [FROM, TO] = ["toUnixTimestamp64Nano(Timestamp)", "(toUnixTimestamp64Nano(Timestamp) + toInt64(Duration))"];
/** Of what goes on after the answer, or began before, only the part inside is time of the request. */
const [BEGAN, ENDED] = [`greatest(${FROM}, {from:Int64})`, `least(${TO}, {to:Int64})`];
/** Calls that ran together took their time once. */
const TOOK = `intervalLengthSum(${BEGAN}, ${ENDED}) / 1e6`;
/** Of the hosts that one trace called. */
const MOST = 50;
/** Nobody nests deeper. A trace that goes in a circle ends here. */
const DEEPEST = 200;

type Whole = { mine: string; from: string; to: string; root?: string };
/** What a trace is read of: all of it, or the request or the run that `span` is in. What called that one, and what else the caller did, is no step of it. */
async function wholeOf(id: string, span: string | undefined): Promise<Whole> {
  const [all] = await query<{ from: string; to: string }>(`SELECT toString(min(${FROM})) AS from, toString(max(${TO})) AS to FROM spans WHERE ${OF_TRACE}`, { params: { id } });
  const trace = { mine: OF_TRACE, ...all! };
  if (!span) return trace;
  const [work] = await query<{ root: string; from: string; to: string; isAlone: number }>(
    `WITH RECURSIVE up AS (
       SELECT SpanId, ParentSpanId, Timestamp, Duration, SpanKind IN ('Server', 'Consumer') OR TaskKind != '' AS isWork, toUInt16(0) AS far FROM spans WHERE ${OF_TRACE} AND SpanId = {span:String}
       UNION ALL
       SELECT around.SpanId, around.ParentSpanId, around.Timestamp, around.Duration, around.SpanKind IN ('Server', 'Consumer') OR around.TaskKind != '' AS isWork, toUInt16(up.far + 1) AS far FROM spans AS around INNER JOIN up ON around.SpanId = up.ParentSpanId WHERE around.TraceId = {id:String} AND NOT up.isWork AND up.far < ${DEEPEST}
     )
     SELECT SpanId AS root, toString(${FROM}) AS from, toString(${TO}) AS to,
       (SELECT countIf(ParentSpanId = '' OR ParentSpanId NOT IN (SELECT SpanId FROM spans WHERE ${OF_TRACE})) = 1 FROM spans WHERE ${OF_TRACE}) AND ParentSpanId NOT IN (SELECT SpanId FROM spans WHERE ${OF_TRACE}) AS isAlone
     FROM up WHERE isWork ORDER BY far LIMIT 1`,
    { params: { id, span } },
  );
  if (!work) return trace;
  const { isAlone, ...one } = work;
  // Most often the trace is that request and nothing more.
  return { ...one, mine: isAlone ? OF_TRACE : `${OF_TRACE} AND SpanId IN (WITH RECURSIVE inside AS (SELECT {root:String} AS step, toUInt16(0) AS far UNION ALL SELECT next.SpanId AS step, toUInt16(inside.far + 1) AS far FROM spans AS next INNER JOIN inside ON next.ParentSpanId = inside.step WHERE next.TraceId = {id:String} AND inside.far < ${DEEPEST}) SELECT step FROM inside)` };
}

/** Where a trace spent its time, in few words, however many steps it has: the store adds them up, and none of them is sent. `ms` is time on the clock, so none is longer than the whole. `span`: only the request or the run that this step is in. */
export async function traceBrief({ id, span }: { id: string; span?: string }) {
  const { mine, from, to, root } = await wholeOf(id, span);
  const MINE = `${mine} AND ${FROM} <= {to:Int64} AND ${TO} >= {from:Int64}`;
  const params = { id, names: NAMING, from, to, ...(root && { root }) };
  const [[whole], kinds, [repeated], [longest]] = await Promise.all([
    query<{ steps: number; calls: number; lasted: number; called: number }>(
      `SELECT count() AS steps, countIf(${CALL}) AS calls, (max(${ENDED}) - min(${BEGAN})) / 1e6 AS lasted, intervalLengthSumIf(${BEGAN}, ${ENDED}, ${CALL}) / 1e6 AS called FROM spans WHERE ${MINE}`,
      { params },
    ),
    query<{ kind: Named["kind"]; host: string; calls: number; bad: number; ms: number }>(
      `SELECT ${KIND} AS kind, if(kind = 'provider', PeerHost, '') AS host, count() AS calls, countIf(${BAD_CALL}) AS bad, ${TOOK} AS ms FROM spans WHERE ${MINE} AND ${CALL} GROUP BY kind, host ORDER BY ms DESC, calls DESC LIMIT ${MOST}`,
      { params },
    ),
    query<Named & { times: number; ms: number }>(
      `SELECT ${KIND} AS kind, any(SpanName) AS name, any(${NAMES}) AS attrs, any(substringUTF8(DbStatement, 1, 2000)) AS statement, any(PeerHost) AS peer, any(SpanKind) AS spanKind, any(HttpStatus) AS httpStatus, count() AS times, ${TOOK} AS ms
       FROM spans WHERE ${MINE} AND ${CALL} GROUP BY kind, if(DbStatement != '', toString(DbStatementHash), SpanName), SpanAttributes['redis.command'] HAVING times > 1 ORDER BY times DESC, ms DESC LIMIT 1`,
      { params },
    ),
    query<Named & { step: string; ms: number; bad: number }>(
      `SELECT ${KIND} AS kind, SpanId AS step, SpanName AS name, ${NAMES} AS attrs, substringUTF8(DbStatement, 1, 2000) AS statement, PeerHost AS peer, SpanKind AS spanKind, HttpStatus AS httpStatus, (${ENDED} - ${BEGAN}) / 1e6 AS ms, ${BAD_CALL} AS bad FROM spans WHERE ${MINE} AND ${CALL} ORDER BY ms DESC LIMIT 1`,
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

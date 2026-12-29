import { lasting } from "../answers/answer.ts";
import { OWN, type SlowParts, slowPart } from "../answers/slow-part.ts";
import { dt } from "../api/http.ts";
import { query } from "../lib/clickhouse.ts";
import { ref } from "./ids.ts";
import { LIVE_LOG } from "../lib/live.ts";
import { providerName } from "./trace-story.ts";
import { type Call } from "./tool.ts";

/** The work whose slow traces are compared with its usual ones: a route, or a job. */
export type Work = { route: { method: string; route: string } } | { job: string };
type Row = { traces: number; took: number; kind: "slow" | "usual" };

const MOST = 200;
/** A query is named by its beginning, in the words people know: what it reads or writes. */
export const shortSql = (statement: string) => (statement.length > 90 ? `${statement.slice(0, 90)}…` : statement);

/** Slowest 5% of the traces of one route or job, against those around the middle, part by part. */
export async function slowParts(work: Work, call: Call) {
  const params: Record<string, any> = { env: call.environment, from: dt(call.from), to: dt(call.to) };
  let mine: string;
  if ("job" in work) {
    mine = "Kind = 'task' AND TaskKind = {job:String}";
    params.job = work.job;
  } else {
    mine = `Kind = 'request' AND Method = {method:String} AND Route = {route:String} AND NOT ${LIVE_LOG}`;
    Object.assign(params, work.route);
  }
  // Only traces whose spans were kept can say where their time went.
  const measured = `SELECT TraceId, max(DurationMs) AS ms FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND ${mine} AND TraceId != '' AND TraceId IN (SELECT TraceId FROM spans WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) - INTERVAL 1 HOUR AND Timestamp <= toDateTime64({to:String}, 3)) GROUP BY TraceId`;
  const picked = `SELECT TraceId, ms, if(rank <= least({most:UInt32}, ceil(n * 0.05)), 'slow', 'usual') AS kind FROM (SELECT TraceId, ms, row_number() OVER (ORDER BY ms DESC, TraceId) AS rank, count() OVER () AS n FROM (${measured})) WHERE rank <= least({most:UInt32}, ceil(n * 0.05)) OR abs(rank - n / 2) <= least({most:UInt32} / 2, n * 0.1)`;
  params.most = MOST;
  const [sides, rows] = await Promise.all([
    query<Row>(`SELECT kind, count() AS traces, avg(ms) AS took FROM (${picked}) GROUP BY kind`, { params }),
    query<{ kind: "slow" | "usual"; hash: string; peer: string; statement: string; total: number; calls: number; example: string }>(
      `SELECT p.kind AS kind, if(s.DbStatement != '', toString(s.DbStatementHash), '') AS hash, if(s.DbStatement != '', '', s.PeerHost) AS peer, any(s.DbStatement) AS statement, sum(s.Duration) / 1e6 AS total, count() AS calls, any(s.TraceId) AS example
       FROM spans AS s INNER JOIN (${picked}) AS p ON s.TraceId = p.TraceId WHERE s.Environment = {env:String} AND s.SpanKind = 'Client' AND s.Timestamp >= toDateTime64({from:String}, 3) - INTERVAL 1 HOUR AND s.Timestamp <= toDateTime64({to:String}, 3) GROUP BY kind, hash, peer ORDER BY total DESC LIMIT 200`,
      { params },
    ),
  ]);
  const side = (kind: Row["kind"]) => sides.find((each) => each.kind === kind) ?? { traces: 0, took: 0 };
  const [slow, usual] = [side("slow"), side("usual")];
  const parts = [...Map.groupBy(rows, ({ hash, peer }) => peer || hash)].map(([, group]) => {
    const first = group[0]!;
    const of = (kind: Row["kind"], traces: number) => {
      const mine = group.find((each) => each.kind === kind);
      return { took: traces ? (mine?.total ?? 0) / traces : 0, calls: traces ? (mine?.calls ?? 0) / traces : 0 };
    };
    return { ...(first.peer ? ref("provider", first.peer) : ref("statement", first.hash)), part: first.peer ? providerName(first.peer) : first.statement ? `the query ${shortSql(first.statement)}` : "a call with no name", slow: of("slow", slow.traces), usual: of("usual", usual.traces) };
  });
  const rest = (total: number, kind: "slow" | "usual") => Math.max(0, total - parts.reduce((sum, part) => sum + part[kind].took, 0));
  const compared: SlowParts = { slow, usual, parts: [...parts.map(({ part, slow: a, usual: b }) => ({ part, slow: a.took, usual: b.took })), { part: OWN, slow: rest(slow.took, "slow"), usual: rest(usual.took, "usual") }] };
  const told = (each: { took: number; calls: number }) => ({ took: lasting(each.took), times: Math.round(each.calls * 10) / 10 });
  return {
    answer: slowPart(compared),
    slow,
    usual,
    rows: parts.toSorted((a, b) => Math.abs(b.slow.took - b.usual.took) - Math.abs(a.slow.took - a.usual.took)).map(({ part, slow: a, usual: b, ...id }) => ({ ...id, says: part, slow: told(a), usual: told(b) })),
  };
}

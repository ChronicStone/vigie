import { providerName } from "../mcp/trace-story.ts";
import { accountName, loadPeople, personName } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { framesOf } from "../lib/error-signature.ts";
import { issueOf } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import { HttpError } from "./http.ts";
import { type EventRecord, readEvent } from "./logs.ts";
import { codeAt } from "./routes.ts";
import { traceBrief } from "./trace-brief.ts";

const HOUR = 3_600_000;
/** With fewer to compare with, nothing is usual. */
const FEWEST = 5;
/** The minute of the line is in it. */
const BEFORE = "Environment = {env:String} AND Minute > toDateTime({at:UInt32}) - INTERVAL 1 DAY AND Minute <= toDateTime({at:UInt32})";
const IN_HOUR = "Minute > toDateTime({at:UInt32}) - INTERVAL 1 HOUR";

/** How long its route or its job takes, half of the times over the day before it, and how many there were in the hour before it. */
async function likeIt({ kind, environment: env, t, method, route, taskKind }: EventRecord) {
  const at = Math.floor(t / 1000);
  const [row] =
    kind === "request" && route
      ? await query<{ n: number; took: number; hour: number }>(`SELECT sum(Requests) AS n, quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)[1] AS took, sumIf(Requests, ${IN_HOUR}) AS hour FROM req_1m WHERE ${BEFORE} AND Method = {method:String} AND Route = {route:String}`, { params: { env, at, method, route } })
      : kind === "task" && taskKind
        ? // A try that failed ends early, or late: it says nothing of how long the work takes.
          await query<{ n: number; took: number; hour: number }>(`SELECT sumIf(Attempts, Outcome != 'failed') AS n, quantilesTDigestMergeIf(0.5, 0.95)(Quantiles, Outcome != 'failed')[1] AS took, sumIf(Attempts, ${IN_HOUR}) AS hour FROM task_1m WHERE ${BEFORE} AND TaskKind = {taskKind:String}`, { params: { env, at, taskKind } })
        : [];
  return { usual: row && row.n >= FEWEST ? row.took : null, hour: row?.hour ?? 0 };
}

/** How often the same answer was given by its route in the week before it: 404, and not any of the 400s. */
async function sameAnswers({ environment: env, t, method, route, status }: EventRecord) {
  const [row] = await query<{ n: number }>("SELECT count() AS n FROM logs WHERE Environment = {env:String} AND Kind = 'request' AND Timestamp > fromUnixTimestamp64Milli({from:Int64}) AND Timestamp <= fromUnixTimestamp64Milli({t:Int64}) AND Method = {method:String} AND Route = {route:String} AND Status = {status:UInt16}", { params: { env, from: t - 168 * HOUR, t, method, route, status } });
  return row?.n ?? 0;
}

type Same = { as: "error"; n: number; since: number } | { as: "answer" | "route" | "job"; n: number; hours: number };

/** What is known around one line and is not written in it: how long this usually takes, how often it comes, who it was for, and where its trace spent its time. What is not known is null. */
export async function lineAbout({ id }: { id: string }) {
  const event = await readEvent(id);
  const issue = event.fingerprint ? readable().query<{ events: number; since: number }, [string]>("SELECT events, first_seen AS since FROM issues WHERE fingerprint = ?").get(issueOf(event.fingerprint)) : null;
  const refused = !issue && event.kind === "request" && event.route !== "" && event.status >= 400;
  const [like, answers, time] = await Promise.all([
    likeIt(event),
    refused ? sameAnswers(event) : 0,
    event.traceId ? traceBrief({ id: event.traceId, span: event.spanId || undefined }).catch((error: unknown) => { if (error instanceof HttpError) return null; throw error; }) : null,
    loadPeople(),
  ]);
  const { account, user } = { account: event.attrs["workspace.accountId"], user: event.attrs["user.id"] };
  const same: Same | null = issue ? { as: "error", n: issue.events, since: issue.since } : refused ? { as: "answer", n: answers, hours: 168 } : like.hour ? { as: event.kind === "task" ? "job" : "route", n: like.hour, hours: 1 } : null;
  return {
    usual: event.duration > 0 ? like.usual : null,
    same,
    /** By name when the reader may know it, else by its id. */
    who: account ? { field: "workspace.accountId", id: account, name: accountName(account) || account } : user ? { field: "user.id", id: user, name: personName(user) || user } : null,
    time: time && { ...time, kinds: time.kinds.map((one) => ({ ...one, name: one.host && providerName(one.host) })) },
  };
}
export type LineAbout = Awaited<ReturnType<typeof lineAbout>>;

/** The line of the app's own code it broke at, with the one before and the one after. Null when Vigie does not have that code. */
export async function lineCode({ id }: { id: string }) {
  const event = await readEvent(id);
  const broke = framesOf(event.attrs["error.stack"] ?? event.attrs["exception.stacktrace"]).find(({ own }) => own);
  const source = broke && (await codeAt({ name: broke.fn, path: broke.file, line: broke.line }, event.version));
  if (!source) return null;
  const lines = source.lines.filter(({ n }) => Math.abs(n - source.line) <= 1);
  return { from: lines[0]!.n, hit: source.line, url: source.url, text: lines.map(({ text }) => text).join("\n") };
}

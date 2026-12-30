import { type Answer, certain, lasting } from "../answers/answer.ts";
import { providerCall } from "../answers/provider-call.ts";
import { repeatedQuery } from "../answers/repeated-query.ts";
import { uncaught } from "../answers/uncaught.ts";
import { dt } from "../api/http.ts";
import { type SpanRow, type TraceLog } from "../api/traces.ts";
import { explainError, registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { DAY } from "./period.ts";
import { isBadCall } from "../lib/failed-call.ts";

const MINUTE = 60_000;
/** A call that took less of the whole than this is not why the whole was slow. */
const SHARE = 0.2;
export const providerName = (host: string) => registry.catalog.providers[host] ?? host;

/** A call to somebody else. The database of the app has an address too, and is no provider. */
export const isOutside = ({ peer, statement, attrs }: SpanRow) => Boolean(peer && !statement && !attrs["db.system"]);

/** What a trace is about, whether it came with spans, with events, or both. */
export type Story = {
  root: SpanRow | undefined;
  /** The event the app wrote about the whole of it. */
  event: TraceLog | undefined;
  kind: "request" | "job" | "operation";
  title: string;
  status: number;
  failed: boolean;
  start: number;
  duration: number;
  /** What happened, the most useful first. There is always one. */
  answers: Answer[];
  /** The same query, over and over. */
  repeated: Answer | undefined;
  /** Errors inside, the deepest first. */
  errors: { span: SpanRow; message: string; where: string }[];
};

const messageOf = (span: SpanRow) => span.message || span.attrs["exception.message"] || span.attrs["error.message"] || (span.httpStatus >= 400 ? `HTTP ${span.httpStatus}` : "");
export const whereOf = (span: SpanRow) => (span.statement || span.attrs["db.system"] ? "the database" : span.peer ? `the call to ${providerName(span.peer)}` : span.name);

function depths(spans: readonly SpanRow[]) {
  const parents = new Map(spans.map(({ id, parent }) => [id, parent]));
  return (id: string) => {
    let depth = 0;
    for (let at = parents.get(id); at && parents.has(at) && depth < 100; at = parents.get(at)) depth++;
    return depth;
  };
}

export async function storyOf(spans: readonly SpanRow[], logs: readonly TraceLog[], environment: string): Promise<Story> {
  const ids = new Set(spans.map(({ id }) => id));
  const root = spans.find(({ parent }) => !parent) ?? spans.find(({ parent }) => !ids.has(parent)) ?? spans[0];
  const event = logs.findLast(({ kind }) => kind === "request" || kind === "task") ?? logs.findLast(({ kind }) => kind === "operation");
  const kind = event?.kind === "task" || root?.taskKind ? "job" : event?.kind === "request" || root?.attrs["http.request.method"] ? "request" : "operation";
  const status = Number(event?.attrs.status ?? root?.httpStatus ?? 0);
  const failed = event ? event.outcome === "failed" || status >= 500 : Boolean(root && (root.status === "Error" || root.httpStatus >= 500));
  const start = root?.start ?? logs[0]?.t ?? 0;
  const duration = root?.duration ?? event?.duration ?? 0;
  const title = (event?.attrs["task.kind"] ?? root?.taskKind) || (event?.attrs.method && `${event.attrs.method} ${event.attrs["route.pattern"] ?? event.attrs.path ?? ""}`.trim()) || root?.name || event?.body || "";

  const depth = depths(spans);
  const errors = spans
    .filter((span) => span !== root && (span.status === "Error" || (span.kind === "Client" && isBadCall(span))))
    .map((span) => ({ span, message: messageOf(span), where: whereOf(span) }))
    .filter(({ message }) => message)
    .toSorted((a, b) => depth(b.span.id) - depth(a.span.id) || a.span.start - b.span.start);
  const explained = event && explainError(event.attrs);
  const error = explained?.why || event?.why || explained?.message || event?.attrs["error.message"] || (root?.status === "Error" ? messageOf(root) : "");

  const broke = uncaught({ kind, failed, message: error || undefined, inside: errors });
  const slow = await slowCall(spans, root, environment);
  const repeated = repeatedQuery(spans.filter(({ statement }) => statement), spans);
  const plain = certain(`${kind === "request" ? `Answered ${status || "without a status"}` : failed ? "Failed" : "Finished"} in ${lasting(duration)}`);
  const told = [failed && broke, slow, repeated, !failed && broke].filter((answer): answer is Answer => Boolean(answer));
  return { root, event, kind, title, status, failed, start, duration, errors, repeated, answers: told.length ? told : [plain] };
}

async function slowCall(spans: readonly SpanRow[], root: SpanRow | undefined, environment: string) {
  const calls = spans.filter(isOutside);
  const longest = calls.toSorted((a, b) => b.duration - a.duration)[0];
  if (!longest || !root || longest.duration < root.duration * SHARE) return undefined;
  const params = { host: longest.peer, env: environment, week: dt(longest.start - 7 * DAY), hour: dt(longest.start - 6 * 60 * MINUTE), until: dt(longest.start + MINUTE) };
  const here = "Environment = {env:String} AND PeerHost = {host:String} AND DbStatement = ''";
  const [[before], minutes] = await Promise.all([
    query<{ usual: number }>(`SELECT ifNotFinite(quantile(0.5)(Duration), 0) / 1e6 AS usual FROM spans WHERE ${here} AND Timestamp >= toDateTime64({week:String}, 3) AND Timestamp < toDateTime64({hour:String}, 3)`, { params }),
    query<{ at: number; calls: number; median: number }>(`SELECT toUnixTimestamp(toStartOfMinute(Timestamp)) * 1000 AS at, count() AS calls, quantile(0.5)(Duration) / 1e6 AS median FROM spans WHERE ${here} AND Timestamp >= toDateTime64({hour:String}, 3) AND Timestamp <= toDateTime64({until:String}, 3) GROUP BY at ORDER BY at`, { params }),
  ]);
  return providerCall({ provider: providerName(longest.peer), took: longest.duration, at: longest.start, usual: before?.usual ?? 0, minutes });
}

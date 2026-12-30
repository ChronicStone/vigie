import { isTimed } from "../lib/took.ts";
import { type Queued, type Sample, stepsOf } from "../answers/trace-steps.ts";
import { explained, linesOf } from "../definitions/known.ts";
import { accountName, loadPeople, personName } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { sourceAround } from "../lib/source.ts";
import { saysOf } from "../lib/line-says.ts";
import { dt, HttpError } from "./http.ts";
import { producerOf } from "./tasks.ts";
import { linesIn, readTrace, type SpanRow, type TraceLog } from "./traces.ts";

const DAY = 86_400_000;
/** Enough of the others to know what is usual, few enough to read at once. */
const OTHERS = 60;
const MOST_ROWS = 20_000;
/** What a step is named by. The rest of its attributes stays where it is. */
const NAMING = ["db.system", "redis.command", "url.full", "gen_ai.request.model", "gen_ai.response.model", "ai.model.id", "vigie.ai.kind", "vigie.ai.model", "vigie.ai.tool", "vigie.ai.agent", "code.file.path", "code.line.number", "code.function.name"];

/** The last traces that began with the same work: some of this release, some of the ones before it. */
async function othersLike(root: SpanRow, env: string, spans: number) {
  const each = Math.max(5, Math.min(OTHERS, Math.floor(MOST_ROWS / 2 / Math.max(1, spans))));
  const params = { id: root.traceId, name: root.name, service: root.service, env, version: root.version, from: dt(root.start - DAY), to: dt(root.start + 60_000), each, names: NAMING };
  const same = "ServiceName = {service:String} AND SpanName = {name:String} AND Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND ParentSpanId = '' AND TraceId != {id:String}";
  const [usual, samples] = await Promise.all([
    query<{ n: number; ms: number; slow: number }>(`SELECT count() AS n, quantile(0.5)(Duration) / 1e6 AS ms, quantileTDigest(0.95)(Duration) / 1e6 AS slow FROM spans WHERE ${same}`, { params }),
    query<Sample>(
      `SELECT TraceId AS trace, ServiceVersion AS version, SpanId AS id, ParentSpanId AS parent, SpanName AS name, toString(DbStatementHash) AS hash, DbStatement AS statement, PeerHost AS peer, SpanKind AS kind, HttpStatus AS httpStatus, toUnixTimestamp64Micro(toDateTime64(Timestamp, 6)) / 1000 AS start, Duration / 1e6 AS duration, StatusCode AS status, mapFilter((k, v) -> has({names:Array(String)}, k), SpanAttributes) AS attrs
       FROM spans WHERE Timestamp >= toDateTime64({from:String}, 3) - INTERVAL 1 HOUR AND TraceId IN (
         SELECT TraceId FROM spans WHERE ${same} AND ServiceVersion = {version:String} ORDER BY Timestamp DESC LIMIT {each:UInt32}
         UNION ALL SELECT TraceId FROM spans WHERE ${same} AND ServiceVersion != {version:String} ORDER BY Timestamp DESC LIMIT {each:UInt32}
       ) LIMIT ${MOST_ROWS}`,
      { params },
    ),
  ]);
  return { usual: usual[0] && usual[0].n >= 5 ? { ms: usual[0].ms, slow: usual[0].slow } : null, samples };
}

type Recorded = { by: string; at: number; id: string; kind: string };
/** The jobs this trace put in a queue, and what became of each. */
async function queuedBy(id: string, at: number): Promise<Queued[]> {
  // The app that adds a message and the relay that passes it on may both say that they put it there.
  const put = await query<Recorded>(
    `SELECT SpanId AS by, toUnixTimestamp64Milli(toDateTime64(t, 3)) AS at, a['task.id'] AS id, a['task.kind'] AS kind FROM spans ARRAY JOIN EventsName AS e, EventsTimestamp AS t, EventsAttributes AS a WHERE TraceId = {id:String} AND e = 'task.recorded' ORDER BY t LIMIT 1 BY id LIMIT 50`,
    { params: { id } },
  );
  if (!put.length) return [];
  const params = { ids: put.map((one) => one.id), from: dt(at - 60_000) };
  const [runs, said] = await Promise.all([query<{ id: string; trace: string; began: number; duration: number; failed: number }>(
    `SELECT TaskId AS id, argMax(TraceId, Timestamp) AS trace, min(toUnixTimestamp64Micro(toDateTime64(Timestamp, 6)) / 1000) AS began, argMax(Duration, Timestamp) / 1e6 AS duration, argMax(StatusCode, Timestamp) = 'Error' AS failed FROM spans WHERE Timestamp >= toDateTime64({from:String}, 3) AND TaskId IN {ids:Array(String)} GROUP BY TaskId`,
    { params },
  ), query<{ id: string }>(`SELECT TaskId AS id FROM logs WHERE Timestamp >= toDateTime64({from:String}, 3) AND TaskId IN {ids:Array(String)} AND Kind = 'task' GROUP BY id HAVING argMax(Outcome, Timestamp) = 'denied'`, { params })]);
  // No step says it: only the line of the run does.
  const refused = new Set(said.map(({ id: one }) => one));
  const ran = new Map(runs.map((run) => [run.id, run]));
  return put.map((one) => {
    const run = ran.get(one.id);
    return { ...one, trace: run?.trace ?? "", began: run?.began ?? null, duration: run?.duration ?? 0, failed: Boolean(run?.failed), refused: refused.has(one.id) };
  });
}

const named = (id: string | undefined, nameOf: (id: string) => string) => (id ? { id, name: nameOf(id) || id } : null);

/** One trace, ready to read: its steps, what each usually takes, what it said, what put it in the queue and what it queued. */
export async function tracePage(input: { id: string; env: string }) {
  const { spans, logs, truncated } = await readTrace(input.id);
  if (!spans.length && !logs.length) throw new HttpError(404, "This trace is gone");
  const here = new Set(spans.map(({ id }) => id));
  const root = spans.find(({ parent }) => !here.has(parent));
  const event = logs.find(({ kind, spanId }) => (kind === "request" || kind === "task") && (!root || spanId === root.id)) ?? logs.find(({ kind }) => kind === "request" || kind === "task");
  // Its log lines arrive before its steps, and an app may send nothing else.
  // A run that has not ended sent no span of its own: only the line that says a worker took it knows what it is.
  const taken = event ? undefined : logs.find(({ attrs }) => attrs.action === "task.started" && attrs["task.id"]);
  const told = taken?.attrs ?? root?.attrs ?? event?.attrs ?? logs[0]!.attrs;
  const task = told["task.id"] ?? "";
  const kind = told["task.kind"] ?? taken?.attrs.operation?.replace(/^task\./, "") ?? event?.attrs["task.kind"];
  const [others, queued, producer] = root
    ? await Promise.all([othersLike(root, input.env, spans.length), queuedBy(input.id, root.start), task ? producerOf(task, root.start) : null])
    : [{ usual: null, samples: [] }, [], null];
  const { steps, from, lasted, waited } = stepsOf(spans, logs, others.samples, queued);
  const attributes = { ...root?.attrs, ...event?.attrs, ...taken?.attrs };
  await loadPeople();
  const route = event?.attrs["route.pattern"] ?? root?.attrs["http.route"] ?? "";
  const method = event?.attrs.method ?? root?.attrs["http.request.method"] ?? "";
  const cause = event ? explained(event.attrs) : { why: "", fix: "" };
  const line = (task ? await linesOf("run", [{ id: task, names: [kind] }], { env: input.env, from, to: from + lasted + 60_000 }) : await linesOf("request", [{ id: input.id, names: [event?.attrs["route.name"], `${method} ${route}`, route] }], { env: input.env, from: from - 60_000, to: from + lasted + 60_000 })).get(task || input.id);
  const failed = root ? root.status === "Error" || root.httpStatus >= 500 || event?.outcome === "failed" && event.level === "error" : event?.level === "error";
  const refused = task !== "" && event?.outcome === "denied";
  const lineOf = ({ id, t, level, service, spanId, body, attrs, kind }: TraceLog) => ({ id, at: t - from, t, level, service, spanId, body: saysOf({ body, kind, attrs }), attrs, kind });
  return {
    id: input.id,
    name: root && !taken ? (root.name === method && root.attrs["url.path"] ? `${method} ${root.attrs["url.path"]}` : root.name.replace(/^task /, "")) : (kind || (route ? `${method} ${route}` : logs[0]!.body)),
    job: Boolean(task),
    /** The worker that took it, when it never said that it ended. */
    open: taken ? { worker: taken.attrs.workerId ?? "" } : null,
    task,
    at: root?.start ?? logs[0]!.t,
    /** Steps count from here: a job that waited in a queue begins before its first span. */
    from,
    lasted,
    /** Of the work itself, without the wait in the queue. null: nobody said it. */
    took: root ? root.duration : isTimed(told) ? Number(told.durationMs ?? told.duration) : null,
    waited,
    usual: others.usual,
    failed: failed && !refused,
    /** A run that its own work refused. */
    refused,
    status: event?.attrs.status ? Number(event.attrs.status) : (root?.httpStatus ?? 0),
    service: root?.service ?? logs[0]!.service,
    version: root?.version ?? "",
    host: root?.host ?? "",
    customer: named(attributes["workspace.accountId"], accountName),
    user: named(attributes["user.id"], personName),
    issue: event?.attrs["vigie.fingerprint"] ?? logs.map(({ attrs }) => attrs["vigie.fingerprint"]).find(Boolean) ?? "",
    /** What it was about, as the team says it. */
    says: line?.says ?? "",
    why: cause.why || event?.why || logs.map(({ why }) => why).find(Boolean) || "",
    fix: cause.fix || event?.fix || logs.map(({ fix }) => fix).find(Boolean) || "",
    route,
    method,
    producer: producer && producer.traceId !== input.id ? { trace: producer.traceId, name: producer.name } : null,
    steps,
    logs: linesIn(logs).map(lineOf),
    /** What it was, when the app did not keep its line: counted, and shown among no lines. */
    counted: logs.filter(({ counted }) => counted).map(lineOf)[0] ?? null,
    spans: spans.length,
    truncated,
  };
}
export type TracePage = Awaited<ReturnType<typeof tracePage>>;

/** The code of one step, when Vigie can read that release. Which file and line come from what was recorded: the browser only names the step. */
export async function sourceOf({ id, env, step }: { id: string; env: string; step: string }) {
  const trace = await tracePage({ id, env });
  const found = trace.steps.find((one) => one.id === step);
  if (!found?.file?.line) return null;
  return sourceAround(`Error\n    at step (${found.file.path}:${found.file.line}:1)`, found.version).catch(() => null);
}

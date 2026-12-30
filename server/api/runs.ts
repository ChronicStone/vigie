import { TOOK } from "../lib/took.ts";
import { verdictOf, type Verdict } from "../answers/try-again.ts";
import { linesOf } from "../definitions/known.ts";
import { type ShownFact } from "../definitions/shown.ts";
import { registry } from "../extensions/index.ts";
import { accountName, accountsLike, loadPeople } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { clockOf, FIGURES, line, paramsOf, SLOT } from "./clock.ts";
import { scopeParams, where, type Scope, type ScopeInput } from "./http.ts";
import { openWork, type OpenRun } from "./open-runs.ts";
import { CAUSE, readQueues, stillDone, stillFailed, stillRefused, together } from "./queues.ts";

export type RunState = "waiting" | "running" | "failed" | "refused" | "done";
export type RunLine = {
  id: string;
  /** The trace it ended with, when another run in the list has the same id: that tells which one it is. */
  trace?: string;
  kind: string;
  /** What it is about: "order_7781". */
  about: string;
  customer: string;
  /** Tries that ended and were not put off. */
  tries: number;
  /** How many times it was too early, and it came back. */
  putOff: number;
  worker: string;
  /** waiting: since when, and when it is tried next. running: since when. failed and done: when it ended. */
  at: number;
  next: number;
  /** null: nobody said how long. */
  took: number | null;
  /** running: half of the runs of its queue take less. 0 when nothing says. */
  usual: number;
  held: boolean;
  later: boolean;
  /** The switch it waits behind. */
  behind: string;
  /** Which failure of `causes` it is, or why it was refused. */
  cause: string;
  /** It is a line of the team, not an id. */
  said?: true;
  /** What the team wants beside each run of this job. */
  columns?: ShownFact[];
};
export type Cause = { id: string; kind: string; message: string; runs: number; bars: number[]; verdict: Verdict; issue: string };

/** "order:order_7781" and "order:7781" are both about 7781 of the orders, and the first already says so. */
export const aboutOf = (key: string) => key.slice(key.indexOf(":") + 1);
const PAGE = 500;
const BARS = 18;

type Filter = { state: RunState; kind?: string; q?: string; /** Only the runs of one of its `causes`. */ cause?: string; order?: "newest" | "slowest" };

export async function runList(input: ScopeInput & Filter): Promise<{ rows: RunLine[]; causes: Cause[]; more: boolean; /** How many match, shown or not. */ all: number }> {
  await loadPeople();
  const { rows, ...rest } = input.state === "waiting" || input.state === "running" ? { ...(await open(input)), causes: [] } : await ended(input);
  return { ...rest, rows: await inWords(rows, input) };
}

/** Each run by the line its job gives it: "Receipt for order 7781". */
export async function inWords<Run extends { id: string; kind: string; about: string }>(runs: readonly Run[], { env, from, to }: Pick<ScopeInput, "env" | "from" | "to">): Promise<(Run & Pick<RunLine, "said" | "columns">)[]> {
  const lines = await linesOf("run", runs.map(({ id, kind }) => ({ id, names: [kind] })), { env, from, to });
  return runs.map((run) => {
    const { says, columns } = lines.get(run.id) ?? { says: null, columns: [] };
    return { ...run, about: says ?? run.about, ...(says !== null && { said: true as const }), ...(columns.length && { columns }) };
  });
}

async function open({ state, kind, q, ...input }: ScopeInput & Filter, most?: number) {
  const { scope } = clockOf(input, FIGURES);
  const wanted = state === "waiting" ? ["waiting", "scheduled"] : ["running", "held"];
  const [{ runs: open, depths }, usual] = await Promise.all([openWork(scope, { kind, find: q, accounts: q ? accountsLike(q) : [], most }), state === "running" ? usualOf(scope) : new Map<string, number>()]);
  const rows = open
    .filter((run) => wanted.includes(run.state))
    .map((run: OpenRun): RunLine => ({ id: run.id, kind: run.kind, about: aboutOf(run.key), customer: accountName(run.accountId), tries: run.tries - run.putOff, putOff: run.putOff, worker: run.worker, at: (state === "running" && run.started) || run.since, next: run.next, took: null, usual: usual.get(run.kind) ?? 0, held: run.state === "held", later: run.state === "scheduled" && (!run.heldBy || run.next > scope.to), behind: run.heldBy, cause: "" }))
    .filter((run) => !q || `${run.id} ${run.kind} ${run.about} ${run.customer}`.toLowerCase().includes(q.toLowerCase()))
    // What is planned for later is last: it does not wait yet.
    .toSorted((a, b) => Number(a.later) - Number(b.later) || a.at - b.at);
  const all = [...depths.values()].reduce((sum, depth) => sum + (state === "waiting" ? depth.waiting + depth.scheduled + depth.behind : depth.running), 0);
  return { rows: most ? rows : rows.slice(0, PAGE), more: Math.max(rows.length, all) > PAGE, all: q ? rows.length : Math.max(rows.length, all) };
}

/** Every run that a list would show if it went on, each one once, and how many there are. */
export async function runsThatMatch(input: ScopeInput & Filter, most: number): Promise<{ ids: string[]; total: number }> {
  await loadPeople();
  if (input.state === "waiting" || input.state === "running") {
    const { rows, all } = await open(input, most);
    return { ids: rows.slice(0, most).map(({ id }) => id), total: all };
  }
  const { condition, params } = await endedWhere(input, clockOf(input, FIGURES).scope);
  const rows = await query<{ id: string; total: number }>(`SELECT TaskId AS id, count() OVER () AS total FROM logs WHERE ${condition} GROUP BY TaskId ORDER BY max(Timestamp) DESC LIMIT ${Number(most)}`, { params });
  return { ids: rows.map(({ id }) => id), total: Number(rows[0]?.total ?? 0) };
}

async function usualOf(scope: Scope) {
  const rows = await query<{ kind: string; usual: number }>(`SELECT TaskKind AS kind, ifNull(quantile(0.5)(${TOOK}), 0) AS usual FROM logs WHERE ${where(scope)} AND Kind = 'task' AND Outcome != 'failed' GROUP BY kind`, { params: scopeParams(scope) });
  return new Map(rows.map((row) => [row.kind, row.usual]));
}

type Ended = { id: string; trace: string; kind: string; key: string; account: string; tries: number; worker: string; at: number; took: number | null; cause: string };
type Failed = { cause: string; kind: string; message: string; runs: number; first: number; last: number; issue: string; version: string; bars: [number, number][] };

/** Those that ended in this state and match. */
async function endedWhere({ state, kind = "", q = "", cause = "" }: Filter, scope: Scope) {
  const still = await (state === "failed" ? stillFailed : state === "refused" ? stillRefused : stillDone)(scope);
  const found = `({q:String} = '' OR TaskId = {q:String} OR positionCaseInsensitive(LogAttributes['task.key'], {q:String}) > 0 OR positionCaseInsensitive(toString(TaskKind), {q:String}) > 0 OR positionCaseInsensitive(LogAttributes['error.message'], {q:String}) > 0 OR AccountId IN {accounts:Array(String)})`;
  return {
    condition: `${where(scope)} AND Kind = 'task' AND ({kind:String} = '' OR TaskKind = {kind:String}) AND ${still.sql} AND ${found}${cause ? ` AND ${CAUSE} = {cause:String}` : ""}`,
    params: { ...scopeParams(scope), ...still.params, kind, q, cause, accounts: q ? accountsLike(q) : [] },
  };
}

async function ended({ order = "newest", ...input }: ScopeInput & Filter) {
  const { state, cause } = input;
  // Wide bars, over the very runs that the figures above them count.
  const clock = { ...clockOf(input, BARS), scope: clockOf(input, FIGURES).scope };
  const { condition, params: asked } = await endedWhere(input, clock.scope);
  const params = { ...paramsOf(clock), ...asked };
  const [rows, failed] = await Promise.all([
    query<Ended>(`SELECT TaskId AS id, TraceId AS trace, TaskKind AS kind, LogAttributes['task.key'] AS key, AccountId AS account, toUInt32OrZero(LogAttributes['task.attempt']) AS tries, LogAttributes['workerId'] AS worker, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, ${TOOK} AS took, ${state === "failed" || state === "refused" ? CAUSE : "''"} AS cause FROM logs WHERE ${condition} ORDER BY ${order === "slowest" ? "DurationMs" : "Timestamp"} DESC LIMIT ${PAGE + 1}`, { params }),
    state === "failed" && !cause
      ? query<Failed>(`SELECT cause, any(kind) AS kind, argMax(message, at) AS message, sum(n) AS runs, min(first) AS first, max(last) AS last, any(issue) AS issue, argMax(version, at) AS version, groupArray((slot, n)) AS bars FROM (
          SELECT ${CAUSE} AS cause, any(TaskKind) AS kind, any(LogAttributes['error.message']) AS message, ${SLOT("Timestamp")} AS slot, count() AS n, max(Timestamp) AS at, toUnixTimestamp(min(Timestamp)) * 1000 AS first, toUnixTimestamp(max(Timestamp)) * 1000 AS last, any(Fingerprint) AS issue, argMax(ServiceVersion, Timestamp) AS version FROM logs WHERE ${condition} GROUP BY cause, slot) GROUP BY cause ORDER BY runs DESC LIMIT 100`, { params })
      : Promise.resolve([]),
  ]);
  const same = new Set([...Map.groupBy(rows, ({ id }) => id)].flatMap(([id, { length }]) => (length > 1 ? [id] : [])));
  return {
    rows: rows.slice(0, PAGE).map((run): RunLine => ({ id: run.id, ...(run.trace && same.has(run.id) && { trace: run.trace }), kind: run.kind, about: aboutOf(run.key), customer: accountName(run.account), tries: run.tries, putOff: 0, worker: run.worker, at: run.at, next: 0, took: run.took, usual: 0, held: false, later: false, behind: "", cause: run.cause })),
    more: rows.length > PAGE,
    all: Math.max(rows.length, failed.reduce((sum, one) => sum + one.runs, 0)),
    causes: await withVerdicts(clock, failed),
  };
}

type Since = { cause: string; finished: number; first: number; during: number; version: string };
async function withVerdicts(clock: ReturnType<typeof clockOf>, failed: Failed[]): Promise<Cause[]> {
  if (!failed.length) return [];
  // How the same queue did since the last failure of each kind, and while they were happening.
  const since = await query<Since>(
    `SELECT cause, countIf(Timestamp > last) AS finished, toUnixTimestamp(minIf(Timestamp, Timestamp > last)) * 1000 AS first, countIf(Timestamp >= begin AND Timestamp <= last) AS during, argMax(ServiceVersion, Timestamp) AS version
     FROM logs INNER JOIN (SELECT c.1 AS cause, c.2 AS queue, fromUnixTimestamp64Milli(toInt64(c.3)) AS begin, fromUnixTimestamp64Milli(toInt64(c.4) + 1000) AS last FROM (SELECT arrayJoin(arrayZip({causes:Array(String)}, {kinds:Array(String)}, {firsts:Array(String)}, {lasts:Array(String)})) AS c)) AS f ON toString(logs.TaskKind) = f.queue
     WHERE ${where(clock.scope)} AND Kind = 'task' AND Outcome != 'failed' GROUP BY cause`,
    { params: { ...paramsOf(clock), causes: failed.map(({ cause }) => cause), kinds: failed.map(({ kind }) => kind), firsts: failed.map(({ first }) => String(first)), lasts: failed.map(({ last }) => String(last)) } },
  );
  return failed.map((one) => {
    const after = since.find(({ cause }) => cause === one.cause);
    return {
      id: one.cause,
      kind: one.kind,
      message: one.message || one.cause.slice(one.kind.length + 1),
      runs: one.runs,
      bars: line(clock, one.bars.map(([slot, n]) => ({ slot, n })), ({ n }) => n, 0).map((n) => n ?? 0),
      issue: one.issue,
      verdict: verdictOf({ now: clock.scope.to, failed: one.runs, last: one.last, version: one.version, since: { finished: after?.finished ?? 0, first: after?.first ?? 0, version: after?.version ?? "" }, finishedDuring: after?.during ?? 0 }),
    };
  });
}
/** The four figures over every queue. */
export async function runTotals(input: ScopeInput & { kind?: string }) {
  const { kind, ...scope } = input;
  const { queues, runs, start, step, now } = await readQueues(scope, kind);
  type Of = keyof (typeof queues)[number]["trend"];
  const add = (...of: Of[]) => together(queues.flatMap(({ trend }) => of.map((one) => trend[one])));
  const total = (of: "waiting" | "running" | "finished" | "gaveUp" | "refused") => queues.reduce((sum, queue) => sum + queue[of], 0);
  return {
    start,
    step,
    now,
    names: [...new Set([...Object.keys(registry.catalog.tasks), ...queues.map(({ id }) => id)])].toSorted(),
    waiting: total("waiting") + queues.reduce((sum, { held }) => sum + (held?.runs ?? 0), 0),
    /** How many of those wait behind a switch that is off, and which. */
    behind: { runs: queues.reduce((sum, { held }) => sum + (held?.runs ?? 0), 0), oldest: Math.max(0, ...queues.map(({ held }) => (held?.runs ? held.oldest : 0))), switches: [...new Set(queues.flatMap(({ held }) => (held?.runs ? [held.by.key] : [])))] },
    /** They are in the list of those that wait, after them. */
    later: queues.reduce((sum, { later }) => sum + later, 0),
    oldest: Math.max(0, ...queues.map(({ oldest }) => oldest)),
    late: queues.some(({ late }) => late),
    running: total("running"),
    held: runs.filter(({ state }) => state === "held").length,
    gaveUp: total("gaveUp"),
    refused: total("refused"),
    finished: total("finished"),
    trend: { waiting: add("waiting", "held"), running: add("running"), gaveUp: add("gaveUp"), refused: add("refused"), finished: add("finished") },
  };
}

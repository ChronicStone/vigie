import { TOOK } from "../lib/took.ts";
import { abandoned, heldSlots, refusing, stopped, type Blocker, type LastRun, type Refusal, type Stopped } from "../answers/blocked.ts";
import type { KindNow } from "../../sdk/outbox.ts";
import { GOES_ON, NOT_FAILED } from "../answers/tries.ts";
import { registry } from "../extensions/index.ts";
import { ACTS } from "./acts.ts";
import { query } from "../lib/clickhouse.ts";
import { clockOf, FIGURES, GAUGE, line, paramsOf, SLOT } from "./clock.ts";
import { dt, scopeParams, where, type Scope, type ScopeInput } from "./http.ts";
import { standsIn } from "../state/stands.ts";
import { holding, letGo, switchesAt, type Switch } from "./switches.ts";
import { openWork, stillThere, workerLife, type Life, type OpenRun } from "./open-runs.ts";

/** A try that failed, and will not be tried again. The app says the type, so a run that is only refused for now is not one. */
export const GAVE_UP = `Outcome = 'failed' AND LogAttributes['taskOutcome.type'] NOT IN (${NOT_FAILED.map((type) => `'${type}'`).join(", ")})`;
/** A try after which nothing is left to do. One that is put off is tried again, and one that somebody stopped or that was refused did not go through. */
export const WENT_THROUGH = `Outcome NOT IN ('failed', 'denied') AND LogAttributes['taskOutcome.type'] NOT IN (${[...GOES_ON, "CANCELLED", "IGNORED"].map((type) => `'${type}'`).join(", ")})`;
/** What went wrong with a try: "receipts.email MAILBOX_FULL". */
export const CAUSE = "concat(toString(TaskKind), ' ', if(LogAttributes['taskOutcome.code'] != '', LogAttributes['taskOutcome.code'], LogAttributes['error.name']))";
/** A try that ended its run. */
export const SETTLES = `LogAttributes['taskOutcome.type'] NOT IN (${GOES_ON.map((type) => `'${type}'`).join(", ")})`;
/** Its own work refused it, for a reason that is no fault of the app, and nothing tries it again. Whatever its queue made of that. */
export const REFUSED = `Outcome = 'denied' AND ${SETTLES}`;
const TYPE = "LogAttributes['taskOutcome.type']";
const NTH = "greatest(1, toUInt32OrZero(LogAttributes['task.attempt']))";
const BY_HAND = `LogAttributes['action'] IN (${ACTS.map((act) => `'${act}'`).join(", ")})`;
/** What a line says of its run once it is over: the number of its last try, 0 when it goes on, and more than any try when somebody closed it. A failure without a word may be tried again. */
const CLOSED = `multiIf(NOT (${SETTLES}) OR (Outcome = 'failed' AND ${TYPE} = ''), 0, ${BY_HAND}, 1000000, ${NTH})`;
/**
 * Where a run begins among the lines of its job, for an app that gives all of them one id: the last one had ended, and the
 * numbers start again. The same rule as `roundsOf`, for the store. What a person did to it is a line of the run before.
 */
export const BEGINS = `(lagInFrame(${CLOSED}, 1, 1000001) OVER of_id AS before) = 1000001 OR (before >= ${NTH} AND NOT (${BY_HAND}) AND ${TYPE} != 'REQUEUED')`;
/** For a `SELECT` that has `BEGINS`. */
export const OF_ID = "WINDOW of_id AS (PARTITION BY TaskKind, TaskId ORDER BY Timestamp ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)";
/** It failed for good, and that is still where it stands. One that failed twice counts once. */
export async function stillFailed(scope: Scope) {
  const { sql, params } = await stillThere(scope, true);
  return { sql: `(${GAVE_UP} AND ${sql})`, params };
}
/** It went through, and that is still where it stands. */
export async function stillDone(scope: Scope) {
  const { sql, params } = await stillThere(scope);
  return { sql: `(${WENT_THROUGH} AND ${sql})`, params };
}
/** It was refused, and that is still where it stands. */
export async function stillRefused(scope: Scope) {
  const { sql, params } = await stillThere(scope);
  return { sql: `(${REFUSED} AND ${sql})`, params };
}
export const lateAfter = () => (registry.catalog.lateAfterSeconds ?? 300) * 1000;
const nameOf = (host: string) => registry.catalog.providers[host] ?? host;

export type Queue = {
  id: string;
  /** What its runs are about, when all are about the same: "orders". */
  noun: string;
  waiting: number;
  /** How long the first of them waits, in ms. */
  oldest: number;
  running: number;
  /** Those of them that a silent worker holds, or that nobody took. */
  blocked: number;
  slots?: number;
  finished: number;
  gaveUp: number;
  /** Those that their own work refused. They are neither finished nor failed. */
  refused: number;
  /** Half of its runs take less, in ms. */
  usual: number;
  lastRun: number;
  /** When one last went through, in this period. 0 when none did. */
  lastFinished: number;
  late: boolean;
  blocker: Blocker | null;
  /** What does not go on, and how long its first has not: those that wait, or, when they are more, those that were refused and try again later. */
  jam: { runs: number; oldest: number; says: "waiting" | "put off" };
  /** Those that come later: refused, or planned. */
  later: number;
  /** Runs are due, nobody takes them, and nobody is in the way: since the last run. */
  stopped: Stopped | null;
  /** The switch that is off, and what waits behind it. None of that is late, and it is not in `waiting`. */
  held: Held | null;
  trend: { held: (number | null)[]; waiting: (number | null)[]; running: (number | null)[]; finished: (number | null)[]; gaveUp: (number | null)[]; refused: (number | null)[] };
};

export type Held = { by: Switch; runs: number; /** How long the first of them waits, in ms. */ oldest: number };

type Depth = { queue: string; state: string; slot: number; v: number };
type Done = { queue: string; slot: number; finished: number; gaveUp: number; refused: number };

/** For whoever follows each thing on its way: more of those that wait, and not how many went through a queue. */
export const FOLLOWED = { most: 20_000, counts: false };

/** Everything the app runs, what waits in each, and who is in the way of those that do not move. */
export async function readQueues(input: ScopeInput, only = "", { most, counts = true }: { most?: number; counts?: boolean } = {}) {
  const clock = clockOf(input, FIGURES);
  const { scope } = clock;
  const params = { ...paramsOf(clock), only };
  const heard = workerLife(scope);
  const seen = `${where({ ...scope, services: [] }, "TimeUnix")} AND ({only:String} = '' OR Attributes['task.kind'] = {only:String})`;
  const ran = `${where(scope)} AND Kind = 'task' AND ({only:String} = '' OR TaskKind = {only:String})`;
  const recent = { ...params, recent: dt(scope.to - 5 * 60_000) };
  const [life, { runs, depths: open }, levelsSaid, ages, done, totals, switches] = await Promise.all([
    heard,
    openWork(scope, { kind: only || undefined, life: heard, most }),
    query<Depth>(`SELECT Attributes['task.kind'] AS queue, Attributes['task.state'] AS state, ${SLOT("TimeUnix")} AS slot, argMax(Value, TimeUnix) AS v FROM metrics_gauge WHERE ${GAUGE("backlog")} AND ${seen} GROUP BY queue, state, slot`, { params }),
    query<{ queue: string; v: number }>(`SELECT Attributes['task.kind'] AS queue, argMax(Value, TimeUnix) * 1000 AS v FROM metrics_gauge WHERE ${GAUGE("oldest_due_age")} AND ${seen} AND TimeUnix >= toDateTime64({recent:String}, 3) GROUP BY queue`, { params: recent }),
    !counts ? [] : stillThere(scope).then(({ sql, params: more }) => query<Done>(`SELECT TaskKind AS queue, ${SLOT("Timestamp")} AS slot, countIf(${WENT_THROUGH}) AS finished, countIf(${GAVE_UP}) AS gaveUp, countIf(${REFUSED}) AS refused FROM logs WHERE ${ran} AND ${sql} GROUP BY queue, slot`, { params: { ...more, ...params } })),
    query<{ queue: string; usual: number; last: number; lastFinished: number }>(`SELECT TaskKind AS queue, ifNull(quantileIf(0.5)(${TOOK}, Outcome != 'failed'), 0) AS usual, toUnixTimestamp(max(Timestamp)) * 1000 AS last, toUnixTimestamp(maxIf(Timestamp, Outcome != 'failed')) * 1000 AS lastFinished FROM logs WHERE ${ran} GROUP BY queue`, { params }),
    switchesAt(scope.env, scope.to),
  ]);
  const [off, free] = [holding(switches), letGo(switches)];
  const said = new Map(off.size ? standsIn(scope.env).kinds.map((one) => [one.kind, one]) : []);
  const byQueue = { runs: Map.groupBy(runs, ({ kind }) => kind), depths: Map.groupBy(levelsSaid, ({ queue }) => queue), done: Map.groupBy(done, ({ queue }) => queue) };
  const { blockers, still } = await whoBlocks(scope, byQueue.runs, new Map(totals.map((row) => [row.queue, row.lastFinished])), life, off);
  const names = only ? [only] : [...new Set([...Object.keys(registry.catalog.tasks), ...totals.map(({ queue }) => queue), ...open.keys(), ...byQueue.depths.keys(), ...off.keys()])].filter(Boolean);
  // An app that says when a run enters its queue has told of all of them: then the list is whole, and a gauge that lost a run or two is not heard.
  const whole = runs.some(({ tries }) => !tries);
  const queues = names.map((id): Queue => {
    const here = byQueue.runs.get(id) ?? [];
    const levels = (state: string) => line(clock, (byQueue.depths.get(id) ?? []).filter((row) => row.state === state), (row) => Math.round(row.v), null);
    const done = byQueue.done.get(id) ?? [];
    const counted = (of: "finished" | "gaveUp" | "refused") => line(clock, done, (row) => row[of], 0);
    const trend = { held: levels("held"), waiting: levels("due"), running: levels("running"), finished: counted("finished"), gaveUp: counted("gaveUp"), refused: counted("refused") };
    const total = totals.find(({ queue }) => queue === id);
    // The runs themselves are the truth. A gauge counts what an app without them holds.
    // One that a silent worker holds has its slot: it runs, it does not wait.
    const waits = here.filter(({ state, heldBy }) => state === "waiting" || heldBy);
    const known = open.get(id) ?? { waiting: 0, scheduled: 0, running: 0, oldest: 0, putOff: 0, putOffSince: 0 };
    const now = scope.to - (trend.waiting.findLastIndex((v) => v !== null) * clock.step + clock.start) < 5 * 60_000 + clock.step ? lastOf(trend.waiting) : 0;
    const waiting = off.has(id) ? 0 : whole && known.waiting ? known.waiting : Math.max(known.waiting, now ?? 0);
    const measured = Math.min(ages.find(({ queue }) => queue === id)?.v ?? 0, scope.to - (free.get(id) ?? 0));
    // The gauge knows of runs that were never logged: then it also knows how old they are.
    const oldest = !waiting ? 0 : known.waiting ? Math.max(scope.to - known.oldest, waiting > known.waiting ? measured : 0) : measured;
    const blocker = blockers.get(id) ?? null;
    // One of them comes due every other minute: that one does not speak for all the others.
    const isPutOff = blocker !== null && known.putOff > waiting;
    const jam: Queue["jam"] = isPutOff ? { runs: known.putOff, oldest: Math.max(0, scope.to - known.putOffSince), says: "put off" } : { runs: waiting, oldest: Math.max(0, oldest), says: "waiting" };
    const jammed = isPutOff ? here.filter(({ state, tries }) => state === "scheduled" && tries > 0) : waits;
    return {
      id,
      noun: nounOf(jammed, id, jam.runs || jammed.length),
      waiting,
      oldest: Math.max(0, oldest),
      running: open.size ? known.running : (lastOf(trend.running) ?? 0),
      blocked: here.filter(({ state }) => state === "held").length,
      slots: registry.catalog.tasks[id]?.concurrency,
      // With the minute that is not over, which the curve leaves out: the last run is said beside it.
      finished: sum(done.map((row) => row.finished)),
      gaveUp: sum(done.map((row) => row.gaveUp)),
      refused: sum(done.map((row) => row.refused)),
      usual: total?.usual ?? 0,
      lastRun: total?.last ?? 0,
      lastFinished: total?.lastFinished ?? 0,
      late: oldest >= lateAfter(),
      blocker,
      later: known.scheduled,
      jam,
      stopped: still.get(id) ?? null,
      held: off.has(id) ? heldOf(off.get(id)!, here, open.get(id)?.behind ?? 0, said.get(id), scope.to) : null,
      trend: { ...trend, waiting: withThose(trend.waiting, waits, clock) },
    };
  });
  return { start: clock.start, step: clock.step, now: scope.to, scope, runs, depths: open, life, queues, switches };
}
/** The gauge leaves out those that wait for their next try. A step has at least the runs that waited in it and still do. */
function withThose(levels: readonly (number | null)[], waits: readonly OpenRun[], { start, step }: { start: number; step: number }) {
  if (!waits.length) return [...levels];
  const came = Array<number>(levels.length).fill(0);
  for (const { since } of waits) { const at = Math.max(0, Math.floor((since - start) / step)); if (at < came.length) came[at]!++; }
  let still = 0;
  return levels.map((level, i) => { still += came[i]!; return level === null && !still ? null : Math.max(level ?? 0, still); });
}
/** The app counts them whole, also those from before Vigie was there. What came since it counted is known from the runs. */
function heldOf(by: Switch, open: readonly OpenRun[], all: number, counted: KindNow | undefined, now: number): Held {
  const behind = open.filter(({ heldBy }) => heldBy);
  const first = Math.min(now, ...behind.map(({ since }) => since), ...(counted?.held && counted.oldestAt ? [Date.parse(counted.oldestAt)] : []));
  return { by, runs: Math.max(all, counted?.held ?? 0), oldest: now - first };
}
const lastOf = (values: readonly (number | null)[]) => values.findLast((value) => value !== null) ?? null;
const sum = (values: readonly (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);

const MAIL = /(^|[._:/-])e?mails?($|[._:/-])/i;
/** "order:order_7781" is about an order. Said only when nearly all of them are. A queue called mail sends mail, whoever it is about. */
export function nounOf(runs: readonly Pick<OpenRun, "key">[], kind = "", count = runs.length) {
  if (runs.length && MAIL.test(kind)) return count === 1 ? "e-mail" : "e-mails";
  const [first] = [...Map.groupBy(runs, ({ key }) => key.split(":")[0]!)].toSorted((a, b) => b[1].length - a[1].length);
  if (!first || !/^[a-z][a-z -]{2,}$/.test(first[0]) || first[0] === "clock" || first[1].length < runs.length * 0.9) return "";
  return count === 1 ? first[0] : first[0].endsWith("y") ? `${first[0].slice(0, -1)}ies` : `${first[0]}s`;
}

const NEWEST = 60;
async function whoBlocks(scope: Scope, all: Map<string, OpenRun[]>, finished: ReadonlyMap<string, number>, life: ReadonlyMap<string, Life>, off: ReadonlyMap<string, Switch>) {
  // One that a switch holds waits for nobody else.
  const runs = new Map([...all].filter(([queue]) => !off.has(queue)));
  const found = new Map<string, Blocker>();
  const still = new Map<string, Stopped>();
  const refused: { queue: string; traces: string[] }[] = [];
  for (const [queue, open] of runs) {
    const held = heldSlots({ runs: open, slots: registry.catalog.tasks[queue]?.concurrency, lastFinished: finished.get(queue) ?? 0, life });
    if (held) found.set(queue, held);
    const again = open.filter(({ tries, state, traceId }) => tries && traceId && (state === "waiting" || state === "scheduled"));
    if (!held && again.length) refused.push({ queue, traces: again.toSorted((a, b) => b.since - a.since).slice(0, NEWEST).map(({ traceId }) => traceId) });
  }
  if (refused.length) await whoRefuses(scope, runs, refused, found);
  const left = [...runs.keys()].filter((queue) => !found.has(queue));
  if (!left.length) return { blockers: found, still };
  const lasts = await query<LastRun & { queue: string }>(
    `SELECT TaskKind AS queue, argMax(TaskId, Timestamp) AS run, argMax(if(LogAttributes['workerId'] != '', LogAttributes['workerId'], toString(InstanceId)), Timestamp) AS worker, toUnixTimestamp(max(Timestamp)) * 1000 AS at
    FROM logs WHERE Timestamp >= toDateTime64({to:String}, 3) - INTERVAL 1 DAY AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND Kind = 'task' AND TaskKind IN {left:Array(String)} GROUP BY queue`,
    { params: { ...scopeParams(scope), left } },
  );
  for (const queue of left) {
    const row = lasts.find((one) => one.queue === queue);
    const of = { runs: runs.get(queue)!, last: row && { run: row.run, worker: row.worker, at: row.at }, life, now: scope.to, lateAfter: lateAfter() };
    const [gone, quiet] = [abandoned(of), stopped(of)];
    if (gone) found.set(queue, gone);
    else if (quiet) still.set(queue, quiet);
  }
  return { blockers: found, still };
}

/** Adds to what was found the queues whose runs a provider refuses. */
async function whoRefuses(scope: Scope, runs: Map<string, OpenRun[]>, refused: readonly { queue: string; traces: string[] }[], found: Map<string, Blocker>) {
  const calls = await query<{ traceId: string; host: string; status: number }>(`SELECT TraceId AS traceId, argMax(Host, Timestamp) AS host, argMax(Status, Timestamp) AS status FROM provider_calls WHERE Timestamp >= toDateTime64({from:String}, 3) - INTERVAL 1 DAY AND Timestamp <= toDateTime64({to:String}, 3) AND Failed AND TraceId IN {traces:Array(String)} GROUP BY TraceId`, { params: { ...scopeParams(scope), traces: refused.flatMap(({ traces }) => traces) } });
  await Promise.all(
    refused.map(async ({ queue, traces }) => {
      const open = runs.get(queue)!;
      const share = open.filter(({ tries }) => tries).length / traces.length;
      const refusals = [...Map.groupBy(calls.filter(({ traceId }) => traces.includes(traceId)), ({ host, status }) => `${host} ${status}`).values()].map((same): Refusal => ({ host: same[0]!.host, name: nameOf(same[0]!.host), status: same[0]!.status, runs: same.length * share }));
      const [worst] = refusals.toSorted((a, b) => b.runs - a.runs);
      if (!worst) return;
      const minutes = await query<{ at: number; refused: number }>(`SELECT toUnixTimestamp(toStartOfMinute(Timestamp)) * 1000 AS at, countIf(Failed AND Status = {status:UInt16}) AS refused FROM provider_calls WHERE Timestamp >= toDateTime64({to:String}, 3) - INTERVAL 1 DAY AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND Host = {host:String} GROUP BY at`, { params: { ...scopeParams(scope), host: worst.host, status: worst.status } });
      const blocker = refusing({ runs: open, refusals, minutes });
      if (blocker) found.set(queue, blocker);
    }),
  );
}

/** Several curves as one. A step where none of them said anything stays empty. */
export const together = (curves: readonly (readonly (number | null)[])[]): (number | null)[] => (curves[0] ?? []).map((_, i) => { const said = curves.map((curve) => curve[i] ?? null).filter((v) => v !== null); return said.length ? said.reduce((a, b) => a + b, 0) : null; });

const isStopped = ({ blocker, stopped: still }: Queue) => blocker !== null || still !== null;
export type SwitchRow = Switch & { /** How many wait behind it. */ runs: number; /** How long the first of them waits, in ms. */ oldest: number; /** How many waited, over the period. */ trend: (number | null)[] };
/** The board of Queues: those in trouble first, then those with something in them, then the ones at rest. With them the switches, the ones that are off first. */
export async function queueBoard(input: ScopeInput) {
  const { start, step, now, queues, switches: all } = await readQueues(input);
  const switches = all.map((one): SwitchRow => {
    const own = queues.filter(({ held }) => held?.by.key === one.key);
    const held = own.flatMap(({ held: by }) => (by?.runs ? [by] : []));
    return { ...one, runs: held.reduce((sum, { runs }) => sum + runs, 0), oldest: Math.max(0, ...held.map(({ oldest }) => oldest)), trend: together(own.map(({ trend }) => trend.held)) };
  });
  const rank = (queue: Queue) => (isStopped(queue) ? 0 : queue.late ? 1 : queue.waiting || queue.running || queue.held?.runs ? 2 : 3);
  const isOn = ({ on, unavailable }: Switch) => Number(on && !unavailable);
  return { start, step, now, switches: switches.toSorted((a, b) => isOn(a) - isOn(b) || b.runs - a.runs || a.key.localeCompare(b.key)), queues: queues.toSorted((a, b) => rank(a) - rank(b) || b.oldest - a.oldest || b.waiting - a.waiting || b.finished - a.finished) };
}


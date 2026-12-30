import { isTimed, TOOK, WAITED } from "../lib/took.ts";
import { saysOf } from "../lib/line-says.ts";
import type { Doer } from "../access/types.ts";
import { heldBy, heldSlots } from "../answers/blocked.ts";
import { paceOf, roundsOf } from "../answers/rounds.ts";
import { GOES_ON } from "../answers/tries.ts";
import { registry } from "../extensions/index.ts";
import { ownWhy } from "../ingest/why.ts";
import { accountName, appDb, loadPeople, readOnly } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { framesOf } from "../lib/error-signature.ts";
import { sourceAround } from "../lib/source.ts";
import { opensRows } from "./app-rows.ts";
import { actsIn, actWords, isAct, putBackIn } from "./acts.ts";
import { deliveredIn, receivedIn, refusalIn, type Delivered, type Received } from "./deliveries.ts";
import { HttpError, scopeOf, scopeParams, where, type Scope } from "./http.ts";
import { APPLICATION } from "./place.ts";
import { thingOf } from "./process-board.ts";
import { olderOf } from "./older-tries.ts";
import { type Depth, longGone, openWork, workerLife } from "./open-runs.ts";
import { stepsOf, type CallStep } from "./parts.ts";
import { nounOf, stillFailed } from "./queues.ts";
import { aboutOf, inWords } from "./runs.ts";
import { inQueue, type Stand, standing } from "./standing.ts";
import { holding, switchesAt } from "./switches.ts";
import { redactedJson } from "./tasks.ts";
import { lanesIn } from "./time-lanes.ts";
import { linesIn, readTraces, type SpanRow } from "./traces.ts";
import { isBadCall } from "../lib/failed-call.ts";

const DAY = 86_400_000;
const MINUTE = 60_000;

/** One try of a run. `ended` is 0 while it runs. */
export type Try = { n: number; start: number; ended: number; /** Its start is known, or how long it took. If not, it only says when it ended. */ timed: boolean; worker: string; trace: string; failed: boolean; /** Its own work refused it, whatever its queue made of that. */ refused: boolean; status: number; code: string; message: string; why: string; fix: string; stack: string; version: string; issue: string; retryAt: number; /** The word it ended with: `RETRY`, `DONE`. */ type: string; delivery: Delivered | null; inbox: Received | null };
export type RunStep = CallStep & { status: number };

type Said = { event: string; at: number; span: string; trace: string; task: number; outcome: string; took: number; attrs: Record<string, string>; version: string; env: string; counted: boolean };
const SAID = `EventId AS event, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, SpanId AS span, TraceId AS trace, Kind = 'task' AS task, Outcome AS outcome, DurationMs AS took, LogAttributes AS attrs, ServiceVersion AS version, Environment AS env, Counted AS counted`;
const MOST = 200;

/** One time that a job which keeps its id was run, for the list of them. */
export type Round = { /** What opens it: the trace of its last try, or when it began for a job that has no traces. */ id: string; start: number; ended: number; timed: boolean; state: RunState; tries: number };
type RunState = Uppercase<Exclude<Stand["state"], "scheduled">>;
const MOST_ROUNDS = 60;
/** How much is read on each side of a try of long ago: its run whole, and a few others. */
const AROUND = 100;

/** Everything about one run: where it stands, its tries on one clock, what each did, and what it was asked. `at`: the trace of one of its tries, or when it began, for a job whose runs all have the same id. Without it, the last run. */
export async function runFile({ id, env, to, at }: { id: string; env: string; to: number; at?: string }, by: Doer) {
  await loadPeople();
  const lines = linesOf(id, env);
  const [latest, first] = await Promise.all([lines(), producer(id, env, to)]);
  const older = at && !latest.some((one) => isOf(one, at)) ? await around(lines, at) : [];
  // What is between the two was not read: a run does not go on over it.
  const known = new Set(latest.map(keyOf));
  const isWhole = !older.length || older.some((one) => known.has(keyOf(one)));
  const before = older.filter((one) => !known.has(keyOf(one)));
  const all = [...before, ...latest];
  const rounds = (isWhole ? [all] : [before, latest]).flatMap((some) => roundsOf(triesIn(some.filter((one) => !isAct(one))), putBackIn(some)));
  const found = at ? rounds.findIndex((round) => round.some(({ trace, start }) => (trace ? trace === at : String(start) === at))) : -1;
  const nth = found < 0 ? rounds.length - 1 : found;
  const isLast = nth === rounds.length - 1;
  const mine = new Set(rounds[nth]?.map(({ trace }) => trace).filter(Boolean));
  const [begins, until] = [nth > 0 ? rounds[nth]![0]!.start : 0, rounds[nth + 1]?.[0]!.start ?? Infinity];
  const said = rounds.length > 1 ? all.filter((one) => (one.trace && !isAct(one) ? mine.has(one.trace) : one.at >= begins && one.at < until)) : all;
  // It was asked for once, before its first run.
  const recorded = nth > 0 ? null : first;
  if (!said.length && !recorded) throw new HttpError(404, "Nothing is left about this run.");
  const newest = said.at(-1);
  const kind = newest ? (newest.attrs["task.kind"] ?? newest.attrs.operation?.replace(/^task\./, "") ?? "") : recorded!.kind;
  const key = newest?.attrs["task.key"] ?? recorded?.key ?? "";
  const customer = newest?.attrs["workspace.accountId"] ?? recorded?.account ?? "";
  const scope = scopeOf({ env, from: to - DAY, to });
  const life = await workerLife(scope);
  const tried = said.filter((one) => !isAct(one));
  const tries = rounds[nth] ?? [];
  const acts = actsIn(said);
  const later = putOff(tries);
  // More was said of it than is read here: it is older than its first try in this list.
  const unread = nth === 0 && latest.length === MOST ? (await olderOf(env, [{ id, before: all[0]!.at }])).get(id) : undefined;
  const newer = tries.at(-1);
  if (isLast && newer && !newer.ended) await longGone(scope, life, [newer]);
  const stands = isLast ? (await standing({ env, to }, [id], life)).get(id) : undefined;
  const state = isLast ? stateOf(stands) : endedAs(tries);
  const listed = rounds.map((round, i): Round => ({ id: idOf(round), start: round[0]!.start, ended: round.at(-1)!.ended, timed: round[0]!.timed, state: i === nth ? state : i === rounds.length - 1 && !round.at(-1)!.ended ? "RUNNING" : endedAs(round), tries: round.length })).filter((_, i) => i === nth || i >= rounds.length - MOST_ROUNDS);
  const over = state !== "WAITING" && state !== "RUNNING" && state !== "HELD";
  // A run that is over is told by the try that ended it, even when it was put back since, or a worker took it again and died.
  const settled = over ? tried.findLast(({ task, attrs }) => task && !(GOES_ON as readonly string[]).includes(attrs["taskOutcome.type"] ?? "")) : undefined;
  const told = settled ? tries.findLastIndex(({ ended, trace }) => ended === settled.at && trace === settled.trace) : tries.length - 1;
  const last = tries[told];
  const silent = Boolean(state === "HELD" && last && !last.ended && heldBy(life.get(last.worker), to));
  const passed = stands?.passed ?? false;
  const [{ spans, logs }, usual, asked, { runs: others, depths }, source, refusal] = await Promise.all([
    readTraces([...new Set(tries.slice(-30).map(({ trace }) => trace).filter(Boolean))]),
    usually(kind, scope),
    askedOf({ id, env }, said, recorded, by, isLast),
    state === "HELD" || state === "WAITING" ? openWork(scope, { kind, life }) : { runs: [], depths: new Map<string, Depth>() },
    last?.stack ? sourceAround(last.stack, last.version).catch(() => null) : null,
    last?.delivery?.refused || last?.delivery?.unknown ? refusalIn(last.trace) : "",
  ]);
  const waiting = others.filter((other) => other.state === "waiting" && other.id !== id).toSorted((a, b) => a.since - b.since);
  // Nothing is behind a run that its queue went on without.
  const behind = passed ? 0 : Math.max(0, (depths.get(kind)?.waiting ?? 0) - (others.some((other) => other.id === id && other.state === "waiting") ? 1 : 0));
  const byTrace = Map.groupBy(spans, ({ traceId }) => traceId);
  const [named] = await inWords([{ id, kind, about: aboutOf(key) }], { env, from: to - 7 * DAY, to });
  const failure = failingCall(last ? (byTrace.get(last.trace) ?? []) : []);
  return {
    id,
    kind,
    about: named!.about,
    said: named!.said,
    state,
    /** Where it stands in the words of its queue, for what can be asked of it. */
    stands: stands ? inQueue(stands) : state.toLowerCase(),
    /** Its queue did not say whether it tries again. */
    unsure: settled?.attrs["taskOutcome.last"] === "unknown",
    /** Who has it and does not end it, and since when. No name when nobody took it, or when the process that did has none. */
    held: state === "HELD" ? (last && !last.ended ? { by: last.worker, taken: true, since: last.start, passed } : { by: "", taken: false, since: last ? Math.max(last.retryAt, last.ended) : recorded ? Math.max(recorded.at, recorded.runAt) : to, passed }) : null,
    now: to,
    customer: customer ? { id: customer, name: accountName(customer) || customer } : null,
    /** What it worked for, when the app described it: the order, the parcel. */
    thing: key ? thingOf(key) : null,
    recorded: recorded ? { at: recorded.at, later: recorded.runAt, by: recorded.by, trace: recorded.trace } : null,
    /** It looked, found that it had to come back, and did: how many times, how often, and what it waits for when it said the same each time. null: it did not, or once. */
    putOff: later.length > 1 ? { times: later.length + (unread?.putOff ?? 0), pace: paceOf(later.map(({ start }) => start)), why: new Set(later.map(({ code }) => code)).size === 1 ? later[0]!.code : "" } : null,
    /** When it was first heard of. */
    began: unread?.began ?? tries[0]?.start ?? 0,
    tries: tries.map(({ span: _, ...one }) => one),
    /** The runs that have this same id, the last one first. Empty when it is the only one. */
    rounds: rounds.length > 1 ? listed.toReversed() : [],
    /** Which of them this is. */
    round: rounds[nth] ? idOf(rounds[nth]) : "",
    /** How often they come, in ms. 0 when they have no pace. */
    pace: paceOf(rounds.map(([one]) => one!.start)),
    /** Why the last thing it sent did not go through, as the provider said it. */
    refusal,
    /** What people did to it by hand, the last one last. */
    acts,
    /** Which of them says where it stands: the one that ended it, or the last. */
    told,
    clock: tries.length ? clockOfRun(tries, to) : null,
    same: state === "FAILED" ? await alike(kind, last!.code, scope) : 0,
    steps: Object.fromEntries(tries.filter(({ trace }) => byTrace.has(trace)).map((one) => [one.trace, stepsIn(one, byTrace.get(one.trace)!, to)])),
    /** What the try that says where it stands waited for, a lane for each thing. null: its trace is not kept. */
    lanes: last && byTrace.has(last.trace) ? lanesIn(wholeOf(last, byTrace.get(last.trace)!, to)) : null,
    /** What it said when it ended was not kept: only that it ran, and how it went. */
    unkept: said.some(({ counted }) => counted),
    logs: logs.map(({ id: event, t, level, body, kind: of, attrs, traceId }) => ({ id: event, at: t, level, says: saysOf({ body, kind: of, attrs }), trace: traceId })).concat(linesIn(said).map((one) => ({ id: one.event, at: one.at, level: one.outcome === "failed" ? "error" : "info", says: isAct(one) ? actWords(actsIn([one])[0]!) : one.attrs["task.kind"] ? endOf(one, kind) : `Taken by ${one.attrs.workerId ?? "a worker"}`, trace: one.trace }))).toSorted((a, b) => a.at - b.at),
    usual,
    asked,
    failure,
    lane: await laneOf(scope, { tries, silent, life: last ? (life.get(last.worker)?.last ?? 0) : 0, failure }),
    waiting: behind,
    noun: nounOf(waiting, kind, behind),
    /** The switch that holds its queue. */
    switch: state === "WAITING" ? (holding(await switchesAt(env, to)).get(kind) ?? null) : null,
    /** The worker that has the slot it waits for. */
    waitsFor: state === "WAITING" && !tries.length ? heldSlots({ runs: others, slots: registry.catalog.tasks[kind]?.concurrency, lastFinished: 0, life }) : null,
    /** Those behind it while it has the slot, those that wait as it does once it was tried, or those before it while it waits for its first turn. */
    others: (state === "HELD" ? (passed ? [] : waiting) : state !== "WAITING" ? [] : tries.length ? waiting : waiting.filter(({ since }) => since < (recorded ? Math.max(recorded.at, recorded.runAt) : 0))).slice(0, 8).map((other) => ({ id: other.id, about: aboutOf(other.key), customer: accountName(other.accountId), since: other.since })),
    source,
    /** Where its own code gave way. */
    broke: framesOf(last?.stack)?.find(({ own }) => own) ?? null,
  };
}
export type RunFile = Awaited<ReturnType<typeof runFile>>;

/** Those that ended because it was too early, and did not fail. */
const putOff = <T extends Pick<Try, "type">>(tries: readonly T[]) => tries.filter(({ type }) => type === "WAIT");

type Lines = (of?: string, params?: Record<string, string>, first?: boolean) => Promise<Said[]>;
/** What was said of its tries, in the order of time: the last lines of it, or the first ones. */
const linesOf = (id: string, env: string): Lines => async (of = "", params = {}, first = false) => {
  const way = first ? "ASC" : "DESC";
  const rows = await query<Said>(`SELECT ${SAID} FROM logs WHERE TaskId = {id:String} AND Environment = {env:String} AND (Kind = 'task' OR LogAttributes['action'] = 'task.started')${of} ORDER BY Timestamp ${way}, Kind = 'task' ${way}, Outcome = 'succeeded' ${way} LIMIT ${of ? AROUND : MOST}`, { params: { id, env, ...params } });
  return first ? rows : rows.toReversed();
};
const keyOf = ({ at, trace, task }: Said) => `${at} ${trace} ${task}`;
const isOf = ({ trace, at }: Said, of: string) => (trace ? trace === of : String(at) === of);
/** One of long ago, that somebody kept a link to: with what came just before and after it. */
async function around(lines: Lines, at: string): Promise<Said[]> {
  const when = /^\d{13}$/.test(at) ? Number(at) : (await lines(" AND TraceId = {at:String}", { at })).at(-1)?.at;
  if (when === undefined) return [];
  const params = { when: String(when) };
  const [before, after] = await Promise.all([lines(" AND toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) <= {when:Int64}", params), lines(" AND toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) > {when:Int64}", params, true)]);
  return [...before, ...after];
}
const idOf = (round: readonly Try[]) => round.at(-1)!.trace || String(round[0]!.start);

const stateOf = (stands: Stand | undefined): RunState => {
  const state = stands?.state ?? "waiting";
  return state === "scheduled" ? "WAITING" : (state.toUpperCase() as RunState);
};

/** How a run that others came after went. */
const endedAs = (tries: readonly Try[]): RunState => {
  const last = tries.at(-1)!;
  if (!last.ended) return "HELD";
  if (last.type === "SKIP" || last.type === "SKIPPED") return "SKIPPED";
  if (last.type === "CANCELLED" || last.type === "IGNORED") return "CANCELLED";
  return last.refused ? "REFUSED" : last.failed ? "FAILED" : "DONE";
};

const endOf = ({ attrs, outcome }: Said, kind: string) => (outcome === "failed" ? `${attrs["error.name"] ?? attrs["taskOutcome.code"] ?? "Failed"}: ${attrs["error.message"] ?? attrs.why ?? kind}` : outcome === "skipped" ? `${attrs["taskOutcome.type"] === "WAIT" ? "Put off" : "Nothing to do"}: ${attrs["taskOutcome.reason"] ?? attrs["taskOutcome.code"] ?? ""}` : outcome === "denied" ? `Refused: ${attrs["taskOutcome.reason"] ?? attrs.reason ?? ""}` : "Done");

function triesIn(said: readonly Said[]): (Try & { span: string })[] {
  const tries = new Map<string, Try & { span: string }>();
  for (const { attrs, ...one } of said) {
    const n = Number(attrs["task.attempt"] ?? 1);
    const nth = `${attrs["task.run"] ?? 1} ${n} `;
    // Whoever says that a worker was lost was not in the trace of its try.
    const open = one.trace ? undefined : [...tries].findLast(([key, { ended }]) => key.startsWith(nth) && !ended)?.[0];
    // Without a trace, one that comes after an end is another try.
    const at = open ?? (one.trace || !tries.has(nth) ? `${nth}${one.trace}` : `${nth}${one.at}`);
    const base = tries.get(at) ?? { n, start: one.at, ended: 0, timed: false, worker: attrs.workerId ?? "", trace: one.trace, span: one.span, failed: false, refused: false, status: 0, code: "", message: "", why: "", fix: "", stack: "", version: one.version, issue: "", retryAt: 0, type: "", delivery: null, inbox: null };
    if (!one.task) tries.set(at, { ...base, start: one.at, timed: true, span: one.span });
    else
      tries.set(at, {
        ...base,
        start: Math.min(base.start, one.at - one.took),
        ended: one.at,
        timed: base.timed || isTimed(attrs),
        worker: base.worker || (attrs.workerId ?? ""),
        failed: one.outcome === "failed",
        refused: one.outcome === "denied",
        code: attrs["taskOutcome.code"] ?? attrs["taskOutcome.reason"] ?? "",
        message: attrs["error.message"] ?? (one.outcome === "denied" ? (attrs["taskOutcome.reason"] ?? "") : ""),
        why: ownWhy(attrs) || (attrs["error.why"] ?? ""),
        fix: attrs.fix ?? attrs["error.fix"] ?? "",
        stack: attrs["error.stack"] ?? "",
        issue: attrs["vigie.fingerprint"] ?? "",
        retryAt: Date.parse(attrs["task.retryAt"] ?? "") || 0,
        type: attrs["taskOutcome.type"] ?? "",
        delivery: deliveredIn(attrs),
        inbox: receivedIn(attrs),
      });
  }
  return [...tries.values()].toSorted((a, b) => a.start - b.start);
}

/** A run that never ended has no span of its own yet: what it did before is all there is. */
const wholeOf = (one: Try & { span: string }, spans: SpanRow[], now: number) => (spans.some(({ parent }) => !parent) ? spans : [{ ...spans[0]!, id: one.span, parent: "", name: "", statement: "", peer: "", status: "Unset", attrs: {}, start: one.start, duration: (one.ended || now) - one.start }, ...spans]);
function stepsIn(one: Try & { span: string }, spans: SpanRow[], now: number) {
  const whole = wholeOf(one, spans, now);
  const status = new Map(spans.map((span) => [span.id, span.httpStatus]));
  const { steps, lasted, more } = stepsOf(whole);
  return { steps: steps.map((step): RunStep => ({ ...step, status: status.get(step.id) ?? 0 })), lasted, more, ended: Boolean(one.ended) };
}

function failingCall(spans: readonly SpanRow[]) {
  const call = spans.findLast((span) => span.peer && !span.statement && isBadCall(span));
  return call ? { host: call.peer, name: registry.catalog.providers[call.peer] ?? call.peer, status: call.httpStatus, method: call.attrs["http.request.method"] ?? "", url: call.attrs["url.full"] ?? "", at: call.start + call.duration, took: call.duration, says: call.message } : null;
}

type Recorded = { at: number; trace: string; kind: string; key: string; account: string; runAt: number; by: { name: string; service: string } };
/** It can be planned for weeks later: this looks as far back as spans are kept. */
async function producer(id: string, env: string, to: number): Promise<Recorded | null> {
  const [row] = await query<{ at: number; trace: string; name: string; service: string; facts: Record<string, string> }>(
    `SELECT toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, TraceId AS trace, SpanName AS name, ServiceName AS service, arrayFirst(a -> a['task.id'] = {id:String}, EventsAttributes) AS facts FROM spans WHERE Timestamp >= fromUnixTimestamp64Milli({from:Int64}) AND Timestamp <= fromUnixTimestamp64Milli({to:Int64}) AND Environment = {env:String} AND has(RecordedTasks, {id:String}) LIMIT 1`,
    { params: { id, env, from: to - 30 * DAY, to }, timeout: 8 },
  ).catch(() => []);
  if (!row) return null;
  // The span that recorded it is a function deep in a request or a job: people know it by the name of that.
  const [root] = await query<{ name: string; service: string }>("SELECT SpanName AS name, ServiceName AS service FROM spans WHERE TraceId = {trace:String} AND ParentSpanId = '' LIMIT 1", { params: { trace: row.trace } });
  return { at: row.at, trace: row.trace, kind: row.facts["task.kind"] ?? "", key: row.facts["task.key"] ?? "", account: row.facts["workspace.accountId"] ?? "", runAt: Date.parse(row.facts["task.runAt"] ?? "") || 0, by: { name: (root?.name ?? row.name).replace(/^task /, ""), service: root?.service ?? row.service } };
}

/** Runs of its queue that gave up for the same reason in the last day, this one with them. */
async function alike(kind: string, code: string, scope: Scope) {
  const failed = await stillFailed(scope);
  const [row] = await query<{ n: number }>(`SELECT uniq(TaskId) AS n FROM logs WHERE ${where(scope)} AND Kind = 'task' AND TaskKind = {kind:String} AND ${failed.sql} AND LogAttributes['taskOutcome.code'] = {code:String}`, { params: { ...scopeParams(scope), ...failed.params, kind, code } });
  return row?.n ?? 0;
}

async function usually(kind: string, scope: Scope) {
  const [row] = await query<{ took: number | null; waited: number | null }>(`SELECT quantileIf(0.5)(${TOOK}, Outcome != 'failed') AS took, quantile(0.5)(${WAITED}) AS waited FROM logs WHERE Timestamp >= fromUnixTimestamp64Milli({from:Int64}) AND Environment = {env:String} AND Kind = 'task' AND TaskKind = {kind:String}`, { params: { kind, env: scope.env, from: scope.from } });
  return { took: row?.took ?? 0, waited: row?.waited ?? 0 };
}

/** What Vigie and OpenTelemetry write themselves. What is left is what the app says about its own work. */
const OURS = /^(task|taskOutcome|delivery|inbox|db|error|http|code|vigie|workspace|user|url|server|service|logger|process|telemetry)(\.|$)|^(operation|action|outcome|durationMs|workerId|reason|why|fix|link|message|duration)$|\.remote\.|durationMs$|\.(sent|failed|error)$/;
/** What the run was asked: its payload when Vigie can read the app's own table and this person may, or else what the app said about it. */
async function askedOf({ id, env }: { id: string; env: string }, said: readonly Said[], recorded: Recorded | null, by: Doer, /** The app keeps what the last one gave back. */ isLast: boolean) {
  const open = opensRows(env, by);
  if (open) {
    const [row] = await readOnly<{ payload: unknown; result: unknown }>("SELECT payload, result FROM task WHERE id::text = $1 LIMIT 1", [id], 3000).catch(() => []);
    if (row) return { payload: redactedJson(row.payload), result: row.result && isLast ? redactedJson(row.result) : "", facts: {}, withheld: false };
  }
  const facts = Object.fromEntries(said.filter((one) => !isAct(one)).flatMap(({ attrs }) => Object.entries(attrs).filter(([name, value]) => value !== "" && !OURS.test(name) && !(name === "kind" && value === "task"))));
  const key = said[0]?.attrs["task.key"] ?? recorded?.key ?? "";
  const subject = key.includes(":") ? { [key.slice(0, key.indexOf(":"))]: aboutOf(key) } : key ? { key } : {};
  return { payload: "", result: "", facts: { ...subject, ...facts } as Record<string, string>, /** Vigie could read its payload, and this person may not. */ withheld: !open && env === APPLICATION.environment && appDb() !== null };
}

const BARS = 60;
export type Lane = { kind: "worker" | "provider"; name: string; /** A provider's address. */ host: string; start: number; step: number; /** How much it did in each step, and how much of it went wrong. null: it said nothing. */ bars: ({ n: number; bad: number } | null)[]; since: number; bad: boolean; share: number };
/** Under the tries, on the same clock: whoever the run depended on. */
async function laneOf(scope: Scope, { tries, silent, life, failure }: { tries: readonly Try[]; silent: boolean; life: number; failure: ReturnType<typeof failingCall> }): Promise<Lane | null> {
  const [first, last] = [tries[0], tries.at(-1)];
  if (!first || !last || (!silent && !failure)) return null;
  const { from, to } = clockOfRun(tries, scope.to);
  const step = Math.max(1000, Math.ceil((to - from) / BARS / 1000) * 1000);
  const params = { from, to, step, env: scope.env, worker: last.worker, host: failure?.host ?? "" };
  const time = "Timestamp >= fromUnixTimestamp64Milli({from:Int64}) AND Timestamp <= fromUnixTimestamp64Milli({to:Int64}) AND Environment = {env:String}";
  const slot = "intDiv(toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) - {from:Int64}, {step:Int64})";
  const rows = await query<{ slot: number; n: number; bad: number }>(silent ? `SELECT ${slot} AS slot, count() AS n, 0 AS bad FROM logs WHERE ${time} AND LogAttributes['workerId'] = {worker:String} GROUP BY slot` : `SELECT ${slot} AS slot, count() AS n, countIf(Failed) AS bad FROM provider_calls WHERE ${time} AND Host = {host:String} GROUP BY slot`, { params });
  const at = new Map(rows.map((row) => [Number(row.slot), row]));
  const until = Math.floor((Math.min(to, scope.to) - from) / step);
  const bars = Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => (i > until ? null : at.has(i) ? { n: at.get(i)!.n, bad: at.get(i)!.bad } : null));
  if (silent) return { kind: "worker", name: last.worker, host: "", start: from, step, bars, since: life, bad: true, share: 0 };
  const after = rows.filter((row) => from + Number(row.slot) * step >= Math.min(scope.to, last.ended || scope.to) - 10 * MINUTE).reduce((sum, row) => ({ n: sum.n + row.n, bad: sum.bad + row.bad }), { n: 0, bad: 0 });
  const share = after.n ? after.bad / after.n : 0;
  return { kind: "provider", name: failure!.name, host: failure!.host, start: from, step, bars, since: 0, bad: share > 0.1, share };
}

/** The clock of the page: a little before the first try, until now while it is not over, and as far as the next try. */
export function clockOfRun(tries: readonly Pick<Try, "start" | "ended" | "retryAt">[], now: number) {
  const [first, last] = [tries[0]!, tries.at(-1)!];
  const end = !last.ended ? now : last.retryAt ? Math.max(now, last.retryAt) : last.ended;
  const room = Math.max(500, (end - first.start) * 0.15);
  return { from: Math.floor(first.start - room), to: Math.ceil(end + (last.ended ? room : 0)) };
}

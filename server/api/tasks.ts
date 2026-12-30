import { TOOK, WAITED } from "../lib/took.ts";
import { paceOf, roundsOf } from "../answers/rounds.ts";
import { heartbeatSchedules } from "./heartbeats.ts";
import { LATE_SECONDS, slots, type RunState } from "./app-runs.ts";
import { openRuns } from "./open-runs.ts";
import { BEGINS, OF_ID } from "./queues.ts";
import { letIn, outboxCan, press, type PressOut } from "./press.ts";
import { type Stand, standing, wentThrough } from "./standing.ts";
import { can } from "../access/can.ts";
import { fields, identity } from "../access/personal.ts";
import { type Doer } from "../access/types.ts";
import { redactValue } from "../lib/redact.ts";
import { query, type Params } from "../lib/clickhouse.ts";
import { appDb, loadPeople, readOnly } from "../lib/appdb.ts";
import { mirrorFresh } from "../mirror.ts";
import { actsIn, isAct, type Act, putBackIn } from "./acts.ts";
import { nextOf, plans } from "./schedules.ts";
import { switchesAt } from "./switches.ts";
import { appAccessToken } from "../auth.ts";
import { config } from "../config.ts";
import { registry } from "../extensions/index.ts";
import { audit } from "../state/audit.ts";
import { readTraces } from "./traces.ts";
import { APPLICATION, ofApplication, toAct } from "./place.ts";
import { bucketOf, bucketTimes, dt, fillTime, HttpError, scopeOf, scopeParams, where, type Actor, type Scope, type ScopeInput } from "./http.ts";

const taskWhere = (scope: Scope) => `${where(scope)} AND Kind = 'task'`;

export type KindState = "failed" | "retrying" | "running" | "ok" | "held" | "idle";
export type StripItem = "ok" | "bad" | "skip" | "off";

export async function backlog(scope: Scope) {
  const params = scopeParams(scope);
  const [rows, oldest] = await Promise.all([
    // One row per kind and per worker, and every worker reports the same totals: add the kinds, then take one worker.
    query<{ state: string; v: number }>(`SELECT state, max(total) AS v FROM (SELECT Attributes['service.instance.id'] AS instance, Attributes['task.state'] AS state, sum(latest) AS total FROM (SELECT Attributes, argMax(Value, TimeUnix) AS latest FROM metrics_gauge WHERE MetricName = '${config.taskMetrics}.backlog' AND Environment = {env:String} AND TimeUnix >= now() - INTERVAL 5 MINUTE GROUP BY Attributes) GROUP BY instance, state) GROUP BY state`, { params }),
    query<{ v: number }>(`SELECT max(latest) AS v FROM (SELECT Attributes, argMax(Value, TimeUnix) AS latest FROM metrics_gauge WHERE MetricName = '${config.taskMetrics}.oldest_due_age' AND Environment = {env:String} AND TimeUnix >= now() - INTERVAL 5 MINUTE GROUP BY Attributes)`, { params }),
  ]);
  const value = (state: string) => Math.round(rows.find((r) => r.state === state)?.v ?? 0);
  return { due: value("due"), scheduled: value("scheduled"), running: value("running"), held: value("held"), oldestDue: oldest[0]?.v ?? 0 };
}

/** How many runs each job had: a try again is not one more, and neither is what a person did to it. */
async function runsIn(these: string, params: Params) {
  const rows = await query<{ kind: string; runs: number }>(`SELECT kind, countIf(begins) AS runs FROM (SELECT TaskKind AS kind, ${BEGINS} AS begins FROM logs WHERE ${these} ${OF_ID}) GROUP BY kind`, { params });
  return new Map(rows.map(({ kind, runs }) => [kind, Number(runs)]));
}

async function lastRuns(scope: Scope, count = 40) {
  const rows = await query<{ kind: string; runs: [string, string, number][] }>(`SELECT TaskKind AS kind, arraySlice(arrayReverse(arraySort(x -> x.1, groupArray(tuple(Timestamp, Outcome, DurationMs)))), 1, ${count}) AS runs FROM logs WHERE ${taskWhere(scope)} GROUP BY kind`, { params: scopeParams(scope) });
  return new Map(rows.map((r) => [r.kind, r.runs.map((x): StripItem => (x[1] === "failed" ? "bad" : x[1] === "skipped" ? "skip" : "ok")).reverse()]));
}

function stateOf(info: { failedShare: number; lastFailed: boolean; retrying: boolean; runningNow: boolean }): KindState {
  if (info.failedShare >= 10 || (info.lastFailed && info.failedShare >= 5)) return "failed";
  if (info.retrying) return "retrying";
  if (info.runningNow) return "running";
  return "ok";
}

const verdictTone = (bad: boolean, warn = false) => (bad ? "bad" : warn ? "warn" : "ok") as "bad" | "warn" | "ok";

export async function taskHealth(input: ScopeInput) {
  const scope = scopeOf(input, 60);
  const params = scopeParams(scope);
  const [lanes, kinds, runsOf, series, waiting, strips, workers, totals, back] = await Promise.all([
    query<{ kind: string; t: number; done: number; skipped: number; failed: number }>(`SELECT TaskKind AS kind, ${bucketOf("Timestamp")} AS t, countIf(Outcome = 'succeeded') AS done, countIf(Outcome = 'skipped') AS skipped, countIf(Outcome = 'failed') AS failed FROM logs WHERE ${taskWhere(scope)} GROUP BY kind, t ORDER BY t`, { params }),
    query<{ kind: string; attempts: number; failed: number; skipped: number; p95: number; wait: number; integration: string; last: number; lastOutcome: string; lastType: string; failCode: string; waitCode: string }>(`SELECT TaskKind AS kind, argMaxIf(if(LogAttributes['taskOutcome.code'] != '', LogAttributes['taskOutcome.code'], LogAttributes['taskOutcome.reason']), Timestamp, Outcome = 'failed') AS failCode, argMaxIf(if(LogAttributes['taskOutcome.code'] != '', LogAttributes['taskOutcome.code'], LogAttributes['taskOutcome.reason']), Timestamp, LogAttributes['taskOutcome.type'] IN ('RETRY', 'WAIT', 'LEASE_LOST')) AS waitCode, count() AS attempts, countIf(Outcome = 'failed') AS failed, countIf(Outcome = 'skipped') AS skipped, quantileTDigest(0.95)(${TOOK}) AS p95, avg(${WAITED}) AS wait, any(LogAttributes['task.integration']) AS integration, toUnixTimestamp(max(Timestamp)) * 1000 AS last, argMax(Outcome, Timestamp) AS lastOutcome, argMax(LogAttributes['taskOutcome.type'], Timestamp) AS lastType FROM logs WHERE ${taskWhere(scope)} GROUP BY kind`, { params }),
    runsIn(taskWhere(scope), params),
    query<{ t: number; ok: number; error: number }>(`SELECT ${bucketOf("Timestamp")} AS t, countIf(Outcome != 'failed') AS ok, countIf(Outcome = 'failed') AS error FROM logs WHERE ${taskWhere(scope)} GROUP BY t ${fillTime}`, { params }),
    query<{ t: number; due: number; scheduled: number }>(`SELECT t, maxIf(v, state = 'due') AS due, maxIf(v, state = 'scheduled') AS scheduled FROM (SELECT ${bucketOf("at")} AS t, instance, state, avg(reading) AS v FROM (SELECT TimeUnix AS at, Attributes['service.instance.id'] AS instance, Attributes['task.state'] AS state, sum(Value) AS reading FROM metrics_gauge WHERE MetricName = '${config.taskMetrics}.backlog' AND Environment = {env:String} AND TimeUnix >= toDateTime64({from:String}, 3) AND TimeUnix <= toDateTime64({to:String}, 3) GROUP BY at, instance, state) GROUP BY t, instance, state) GROUP BY t ORDER BY t`, { params }),
    lastRuns(scope),
    query<{ worker: string; last: number; lost: number }>(`SELECT LogAttributes['workerId'] AS worker, toUnixTimestamp(max(Timestamp)) * 1000 AS last, countIf(LogAttributes['taskOutcome.type'] = 'LEASE_LOST') AS lost FROM logs WHERE ${taskWhere(scope)} AND worker != '' GROUP BY worker ORDER BY worker`, { params }),
    query<{ attempts: number; failed: number }>(`SELECT count() AS attempts, countIf(Outcome = 'failed') AS failed FROM logs WHERE ${taskWhere(scope)}`, { params }),
    backlog(scope),
  ]);
  const names = new Set<string>([...Object.keys(registry.catalog.tasks), ...kinds.map((k) => k.kind)]);
  const order: KindState[] = ["failed", "retrying", "running", "ok", "held", "idle"];
  const clock = bucketTimes(scope);
  const laneOf = (kind: string) => {
    const points = new Map(lanes.filter((row) => row.kind === kind).map((row) => [row.t, row]));
    return clock.map((t) => ({ t, done: points.get(t)?.done ?? 0, skipped: points.get(t)?.skipped ?? 0, failed: points.get(t)?.failed ?? 0 }));
  };
  const rows = [...names]
    .map((kind) => {
      const k = kinds.find((x) => x.kind === kind);
      const share = k ? (k.failed / Math.max(k.attempts, 1)) * 100 : 0;
      const state: KindState = k ? stateOf({ failedShare: share, lastFailed: k.lastOutcome === "failed", retrying: k.lastType === "RETRY", runningNow: Date.now() - k.last < 15000 }) : "idle";
      return { kind, integration: k?.integration || registry.catalog.tasks[kind]?.integration || "platform", runs: runsOf.get(kind) ?? 0, attempts: k?.attempts ?? 0, failed: k?.failed ?? 0, skipped: k?.skipped ?? 0, lane: laneOf(kind), failedShare: share, p95: k?.p95 ?? 0, wait: (k?.wait ?? 0) / 1000, last: k?.last ?? 0, strip: strips.get(kind) ?? [], state, failCode: k?.failCode ?? "", waitCode: k?.waitCode ?? "" };
    })
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || b.runs - a.runs);
  const seen = workers.filter((w) => Date.now() - w.last < 5 * 60_000);
  const total = totals[0] ?? { attempts: 0, failed: 0 };
  const failedShare = (total.failed / Math.max(total.attempts, 1)) * 100;
  const worst = rows.filter((r) => r.failed > 0).sort((a, b) => b.failed - a.failed)[0];
  const facts = { oldestDue: back.oldestDue, due: back.due, scheduled: back.scheduled, failedShare, attempts: total.attempts, workers: seen.map((w) => w.worker), lost: workers.reduce((sum, w) => sum + w.lost, 0) };
  const worse = (card: "flow" | "execution" | "liveness", state: "ok" | "warn" | "bad") => {
    const rank = { ok: 0, warn: 1, bad: 2 };
    return registry.healthRules.filter((rule) => rule.card === card).reduce((current, rule) => {
      const next = rule.check(facts);
      return next && rank[next] > rank[current] ? next : current;
    }, state);
  };
  return {
    verdict: {
      flow: { state: worse("flow", verdictTone(back.oldestDue >= LATE_SECONDS())), oldestDue: back.oldestDue, due: back.due, scheduled: back.scheduled, lateAfter: LATE_SECONDS() },
      execution: { state: worse("execution", verdictTone(failedShare >= 5, failedShare >= 0.5)), failedShare, failed: total.failed, attempts: total.attempts, worst: worst?.kind ?? "" },
      liveness: { state: worse("liveness", verdictTone(!seen.length)), workers: seen.map((w) => w.worker), lost: workers.reduce((sum, w) => sum + w.lost, 0), lastSeen: Math.max(0, ...workers.map((w) => w.last)), known: workers.length },
    },
    backlog: back,
    series,
    waiting,
    rows,
  };
}

/** Payloads are read straight from the app, so they skip the redaction that telemetry gets at ingest, and the aliases it gets when read. */
export const redactedJson = (value: unknown) => JSON.stringify(fields(value ?? null, config.mainEnvironment), (key, item) => (typeof item === "string" ? redactValue(key, item) : item));

/** The span that recorded a task, from the event the app leaves on it. Looked for inside its trace when that is known. */
export async function producerOf(id: string, at: number) {
  const copied = mirrorFresh() ? await query<{ traceId: string }>("SELECT TraceId AS traceId FROM task_mirror FINAL WHERE Id = {id:String} LIMIT 1", { params: { id } }).catch(() => []) : [];
  const traceId = copied[0]?.traceId ?? "";
  const rows = await query<{ traceId: string; spanId: string; name: string; service: string }>(
    `SELECT TraceId AS traceId, SpanId AS spanId, SpanName AS name, ServiceName AS service FROM spans WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) ${traceId ? "AND TraceId = {traceId:String}" : ""} AND has(RecordedTasks, {id:String}) LIMIT 1`,
    { params: { id, traceId, from: dt(at - 30 * 86_400_000), to: dt(at + 60_000) }, timeout: 5 },
  ).catch(() => []);
  return rows[0] ?? null;
}


export async function taskKind(input: ScopeInput & { kind: string }) {
  const scope = scopeOf(input, 60);
  const params = { ...scopeParams(scope), kind: input.kind };
  const scoped = `${taskWhere(scope)} AND TaskKind = {kind:String}`;
  const [stats, count, series, duration, codes, ladder, strips, runs] = await Promise.all([
    query<{ attempts: number; failed: number; skipped: number; p95: number; wait: number; lastOutcome: string; lastType: string; last: number; integration: string }>(`SELECT count() AS attempts, countIf(Outcome = 'failed') AS failed, countIf(Outcome = 'skipped') AS skipped, quantileTDigest(0.95)(${TOOK}) AS p95, avg(${WAITED}) AS wait, argMax(Outcome, Timestamp) AS lastOutcome, argMax(LogAttributes['taskOutcome.type'], Timestamp) AS lastType, toUnixTimestamp(max(Timestamp)) * 1000 AS last, any(LogAttributes['task.integration']) AS integration FROM logs WHERE ${scoped}`, { params }),
    runsIn(scoped, params),
    query<{ t: number; ok: number; error: number; done: number; skipped: number }>(`SELECT ${bucketOf("Timestamp")} AS t, countIf(Outcome != 'failed') AS ok, countIf(Outcome = 'failed') AS error, countIf(Outcome = 'succeeded') AS done, countIf(Outcome = 'skipped') AS skipped FROM logs WHERE ${scoped} GROUP BY t ${fillTime}`, { params }),
    query<{ t: number; p50: number; p95: number }>(`SELECT ${bucketOf("Timestamp")} AS t, quantile(0.5)(${TOOK}) AS p50, quantileTDigest(0.95)(${TOOK}) AS p95 FROM logs WHERE ${scoped} GROUP BY t ORDER BY t`, { params }),
    query<{ type: string; code: string; n: number; why: string; taskId: string; last: number }>(`SELECT LogAttributes['taskOutcome.type'] AS type, if(LogAttributes['taskOutcome.code'] != '', LogAttributes['taskOutcome.code'], LogAttributes['taskOutcome.reason']) AS code, count() AS n, any(if(LogAttributes['why'] != '', LogAttributes['why'], LogAttributes['reason'])) AS why, argMax(TaskId, Timestamp) AS taskId, toUnixTimestamp(max(Timestamp)) * 1000 AS last FROM logs WHERE ${scoped} AND Outcome != 'succeeded' GROUP BY type, code ORDER BY n DESC LIMIT 30`, { params }),
    query<{ attempt: number; n: number }>(`SELECT toUInt32OrZero(LogAttributes['task.attempt']) AS attempt, count() AS n FROM logs WHERE ${scoped} AND Outcome = 'failed' GROUP BY attempt ORDER BY attempt`, { params }),
    lastRuns(scope),
    lastOf(input.kind, scope),
  ]);
  const head = stats[0];
  const definition = registry.catalog.tasks[input.kind] ?? null;
  if (!head?.attempts && !definition) throw new HttpError(404, "No job of this kind ran in this period.");
  const state: KindState = head?.attempts ? stateOf({ failedShare: (head.failed / head.attempts) * 100, lastFailed: head.lastOutcome === "failed", retrying: head.lastType === "RETRY", runningNow: false }) : "idle";
  return {
    switch: registry.catalog.tasks[input.kind]?.switch ?? "", kind: input.kind, definition, runs, stats: { runs: count.get(input.kind) ?? 0, ...(head ?? { attempts: 0, failed: 0, skipped: 0, p95: 0, wait: 0, lastOutcome: "", lastType: "", last: 0, integration: "" }) }, state, series, duration, codes, ladder: (registry.catalog.retryLadder ?? []).map((label, index) => ({ label, n: ladder.find((l) => l.attempt === index + 1)?.n ?? 0 })), strip: strips.get(input.kind) ?? [] };
}

/** The runs of a job: those that never ended a try, then the last that did. */
async function lastOf(kind: string, scope: Scope) {
  const [open, ran] = await Promise.all([
    openRuns(scope, { kind, most: 50 }),
    query<{ id: string; kind: string; key: string; attempts: number; last: number; worker: string; code: string }>(`SELECT TaskId AS id, any(TaskKind) AS kind, any(LogAttributes['task.key']) AS key, max(toUInt32OrZero(LogAttributes['task.attempt'])) AS attempts, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS last, argMax(LogAttributes['workerId'], Timestamp) AS worker, argMax(if(LogAttributes['taskOutcome.code'] != '', LogAttributes['taskOutcome.code'], LogAttributes['taskOutcome.reason']), Timestamp) AS code FROM logs WHERE ${taskWhere(scope)} AND TaskKind = {kind:String} GROUP BY TaskId ORDER BY last DESC LIMIT 40`, { params: { ...scopeParams(scope), kind } }),
  ]);
  const stands = await standing(scope, ran.map(({ id }) => id));
  const untried = open.filter(({ tries }) => !tries).map(({ id, key, state, started, since, worker, code }) => ({ id, kind, key, attempts: 0, last: started || since, worker, code, state: state as Stand["state"] }));
  return [...untried, ...ran.map((run) => ({ ...run, state: stands.get(run.id)?.state ?? "done" }))];
}

/** What is left of a run in one environment: another may have a run with the same id. */
export async function taskRun(id: string, env: string) {
  const newest = await query<{ eventId: string; traceId: string; end: number; duration: number | null; outcome: string; attrs: Record<string, string>; service: string; environment: string; counted: boolean }>(`SELECT EventId AS eventId, TraceId AS traceId, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS end, ${TOOK} AS duration, Outcome AS outcome, LogAttributes AS attrs, ServiceName AS service, Environment AS environment, Counted AS counted FROM logs WHERE TaskId = {id:String} AND Environment = {env:String} AND Kind = 'task' ORDER BY Timestamp DESC, Outcome = 'succeeded' DESC LIMIT 200`, { params: { id, env } });
  await loadPeople();
  const said = newest.toReversed();
  const attempts = said.filter((one) => !isAct(one));
  const last = attempts[attempts.length - 1];
  if (!last) {
    // Queued and scheduled tasks have no attempt yet: only the app's table knows them.
    const row = appDb() && env === config.mainEnvironment ? (await readOnly<{ kind: string; key: string; state: RunState; accountId: string | null; runAt: string }>(`SELECT id, kind, key, state, "accountId", "runAt" FROM task WHERE id::text = $1 LIMIT 1`, [id], 3000).catch(() => []))[0] : undefined;
    if (!row) throw new HttpError(404, "No try of this job is left in telemetry.");
    return { id, kind: row.kind, key: row.key, state: row.state.toLowerCase(), passed: false, runAt: new Date(row.runAt).getTime(), attempts: [], rounds: [], pace: 0, acts: [] as Act[], spans: [], logs: [], unkept: false, accountId: identity("account", row.accountId ?? "", config.mainEnvironment), createdBy: "", causedBy: "", producer: null, related: [], definition: registry.catalog.tasks[row.kind] ?? null, actionsEnabled: actionsEnabled() };
  }
  // A task that repeats forever would ask for hundreds of traces: the latest runs and anything that went wrong tell the story.
  const worth = attempts.filter((a, index) => index >= attempts.length - 30 || a.outcome === "failed");
  const { spans, logs } = await readTraces([...new Set(worth.map((a) => a.traceId).filter(Boolean))]);
  const key = last.attrs["task.key"] ?? "";
  const kind = last.attrs["task.kind"] ?? "";
  const others = await query<{ id: string; kind: string }>("SELECT TaskId AS id, any(TaskKind) AS kind FROM logs WHERE Kind = 'task' AND Environment = {env:String} AND LogAttributes['task.key'] = {key:String} AND TaskId != {id:String} GROUP BY TaskId ORDER BY max(Timestamp) DESC LIMIT 20", { params: { key, id, env } });
  const stands = await standing({ env, to: Date.now() }, [id, ...others.map((other) => other.id)]);
  const stateOf = (run: string) => stands.get(run)?.state ?? "done";
  const acts = actsIn(said.map(({ end, attrs }) => ({ at: end, attrs })));
  // Every wake of a schedule may have this one id: what is told is the last run, and how many there were.
  const rounds = roundsOf(attempts.map((a) => ({ n: Number(a.attrs["task.attempt"] ?? 1), start: a.end - (a.duration ?? 0), ended: a.end, failed: a.outcome === "failed", type: a.attrs["taskOutcome.type"] ?? "", said: a })), putBackIn(said.map(({ end, attrs }) => ({ at: end, attrs }))));
  return {
    id,
    kind,
    key,
    state: stateOf(id),
    /** Its queue went on without it, and it never ended. */
    passed: stands.get(id)?.passed ?? false,
    acts,
    /** The runs that have this id, this one with them. */
    rounds: rounds.map((round) => ({ at: round[0]!.start, trace: round.at(-1)!.said.traceId, event: round.at(-1)!.said.eventId, outcome: round.at(-1)!.said.outcome, took: round[0]!.said.duration === null ? null : round.at(-1)!.ended - round[0]!.start, tries: round.length })),
    pace: paceOf(rounds.map(([one]) => one!.start)),
    runAt: 0,
    attempts: rounds.at(-1)!.map(({ said: a }) => ({ eventId: a.eventId, traceId: a.traceId, end: a.end, start: a.end - (a.duration ?? 0), duration: a.duration, outcome: a.outcome, number: Number(a.attrs["task.attempt"] ?? 1), run: Number(a.attrs["task.run"] ?? 0), type: a.attrs["taskOutcome.type"] ?? "", code: a.attrs["taskOutcome.code"] ?? "", worker: a.attrs.workerId ?? "", reason: a.attrs["taskOutcome.reason"] ?? a.attrs.reason ?? "", message: a.attrs["error.message"] ?? "", fields: a.attrs, why: a.attrs.why ?? a.attrs["error.why"] ?? "", fix: a.attrs.fix ?? a.attrs["error.fix"] ?? "", waitMs: Number(a.attrs["task.waitMs"] ?? 0), service: a.service })),
    spans,
    logs,
    /** Of one of its tries only the count was kept, and no line. */
    unkept: attempts.some(({ counted }) => counted),
    accountId: last.attrs["workspace.accountId"] ?? last.attrs["account.id"] ?? "",
    subject: { type: last.attrs["task.subject.type"] ?? "", id: last.attrs["task.subject.id"] ?? "" },
    createdBy: last.attrs["user.id"] ?? "",
    causedBy: last.attrs["task.causedBy"] ?? "",
    producer: await producerOf(id, attempts[0]?.end ?? Date.now()),
    related: others.map((other) => ({ ...other, state: stateOf(other.id) })),
    definition: registry.catalog.tasks[kind] ?? null,
    actionsEnabled: actionsEnabled() && ofApplication(last.environment),
    appTasksUrl: appTasksUrl(),
  };
}

export async function workers(input: ScopeInput) {
  const scope = scopeOf(input, 60);
  const params = scopeParams(scope);
  const [rows, series, recent, back] = await Promise.all([
    query<{ worker: string; first: number; last: number; attempts: number; lost: number; reclaims: number; busyMs: number; failed: number; skipped: number; lastKind: string; lastId: string }>(`SELECT LogAttributes['workerId'] AS worker, toUnixTimestamp(min(Timestamp)) * 1000 AS first, toUnixTimestamp(max(Timestamp)) * 1000 AS last, count() AS attempts, sum(DurationMs) AS busyMs, countIf(Outcome = 'failed') AS failed, countIf(Outcome = 'skipped') AS skipped, argMax(TaskKind, Timestamp) AS lastKind, argMax(TaskId, Timestamp) AS lastId, countIf(LogAttributes['taskOutcome.type'] = 'LEASE_LOST') AS lost, countIf(LogAttributes['taskOutcome.reclaimed'] = 'true') AS reclaims FROM logs WHERE ${taskWhere(scope)} AND worker != '' GROUP BY worker ORDER BY worker`, { params }),
    query<{ worker: string; t: number; n: number }>(`SELECT LogAttributes['workerId'] AS worker, ${bucketOf("Timestamp")} AS t, count() AS n FROM logs WHERE ${taskWhere(scope)} AND worker != '' GROUP BY worker, t ORDER BY t`, { params }),
    query<{ worker: string; kind: string; id: string; t: number; duration: number; outcome: string; type: string }>(`SELECT LogAttributes['workerId'] AS worker, TaskKind AS kind, TaskId AS id, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS t, DurationMs AS duration, Outcome AS outcome, LogAttributes['taskOutcome.type'] AS type FROM logs WHERE ${taskWhere(scope)} AND worker != '' ORDER BY Timestamp DESC LIMIT 200`, { params }),
    backlog(scope),
  ]);
  return { times: bucketTimes(scope), rows, series, recent, slots: slots(), backlog: back, windowMs: scope.to - scope.from };
}

export async function schedules(input: ScopeInput) {
  const wide = scopeOf({ ...input, from: Date.now() - 7 * 86_400_000, to: Date.now() });
  const rows = await query<{ kind: string; runs: [string, string][]; last: number }>(`SELECT TaskKind AS kind, arraySlice(arrayReverse(arraySort(x -> x.1, groupArray(tuple(Timestamp, Outcome)))), 1, 30) AS runs, toUnixTimestamp(max(Timestamp)) * 1000 AS last FROM logs WHERE ${taskWhere(wide)} GROUP BY kind`, { params: scopeParams(wide) });
  const byKind = new Map(rows.map((r) => [r.kind, r]));
  const flags = new Map((await switchesAt(wide.env)).map(({ key, on, unavailable }) => [key, on && !unavailable]));
  const own = plans(wide.env).map((planned) => {
    const { kind, plan, every, at, words, switch: flag } = planned;
    const row = byKind.get(kind);
    const outcomes = row?.runs.map((x) => x[1]) ?? [];
    let inRow = 0;
    for (const outcome of outcomes) {
      if (outcome === "skipped") continue;
      if (outcome === "succeeded") break;
      inRow++;
    }
    const switchOn: boolean | null = flag ? (flags.get(flag) ?? null) : true;
    return { kind, clock: registry.catalog.tasks[kind]?.clock ?? (every || `${words || at} ${plan.timezone}`), switch: flag, switchOn, next: switchOn === false ? null : nextOf(planned, Date.now()), last: row?.last ?? 0, strip: outcomes.slice().reverse().map((o): StripItem => (o === "succeeded" ? "ok" : o === "skipped" ? "skip" : "bad")), inRow, lastOutcome: outcomes[0] ?? "", /** The job runs elsewhere and only says that it ran. */ heartbeat: null as string | null };
  });
  return [...own, ...heartbeatSchedules(wide.env)];
}

/** Acting on a task needs the person's own app sign-in. With Vigie's own login, actions stay in the app and Vigie links there. */
export const actionsEnabled = () => Boolean(config.appApiUrl && config.auth.oidcIssuer);
/** Whether this person may act on the runs of the place they are in. Without that there is no button. */
export const actionsHere = ({ access }: Doer) => ({ enabled: actionsEnabled() && ofApplication() && can(access, "tasks:act", APPLICATION), environment: APPLICATION.environment });
export const appTasksUrl = () => config.appTasksUrl || (config.appUrl ? `${config.appUrl.replace(/\/$/, "")}/admin/tasks` : "");

/** What the app gave this person when they signed in. An agent acts as the person it works for. An API key is nobody, so it has none. */
export function appTokenOf(actor: Actor) {
  const { principal } = actor.access;
  if (principal.type === "service") throw new HttpError(403, `An API key cannot do this: ${config.appName} acts only for a person who signed in. Nothing was changed.`);
  const token = appAccessToken(principal.type === "local" ? actor.id : principal.userId);
  if (!token) throw new HttpError(403, `This needs your own ${config.appName} sign-in. Sign in to Vigie with ${config.auth.oidcName}, then try again. Nothing was changed.`);
  return token;
}

/** Actions go through the app's own task API, as the signed-in person. Vigie never writes to the app's database. */
export async function callAppApi(actor: Actor, path: string, body: unknown) {
  // Whoever calls this: another project's run is never asked of this application.
  toAct(actor, APPLICATION.environment);
  if (!config.appApiUrl) throw new HttpError(409, "Acting on jobs needs VIGIE_APP_API_URL. Nothing was changed.");
  const token = appTokenOf(actor);
  const response = await fetch(`${config.appApiUrl.replace(/\/$/, "")}${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  const text = await response.text();
  if (!response.ok) {
    let reason = text.slice(0, 200);
    try {
      const body = JSON.parse(text) as { message?: string; errors?: { message?: string }[] };
      reason = body.message ?? body.errors?.[0]?.message ?? reason;
    } catch {
      // Not JSON: keep the text.
    }
    throw new HttpError(response.status === 401 || response.status === 403 ? 403 : response.status === 409 || response.status === 422 ? 409 : response.status === 404 ? 404 : 502, `The app refused this: ${reason}`);
  }
  return text;
}

export type TaskAction = "requeue" | "cancel" | "run-now" | "ignore";

const ACTION_DONE: Record<TaskAction, string> = { requeue: "Requeued a job", cancel: "Cancelled a job", "run-now": "Ran a job now", ignore: "Ignored a job" };

export async function taskAction(input: { id: string; /** Where the run was seen. */ env: string; action: TaskAction; reason?: string; /** Whoever asks knows that it went through, and wants it once more. */ again?: boolean; /** They read what is not usual about this one, and want it all the same. */ sure?: boolean }, actor: Actor): Promise<PressOut> {
  if (!input.reason?.trim()) throw new HttpError(400, "The app records a reason for everything done to a job. Give one.");
  letIn(actor, input.env);
  const stand = (await standing({ env: input.env, to: Date.now() }, [input.id])).get(input.id);
  if (stand && outboxCan(input.env, stand.kind)) return press({ ...input, reason: input.reason }, actor);
  toAct(actor, input.env);
  // The page that showed it may be older than what happened since.
  if (input.action === "requeue" && !input.again && (await wentThrough([input.id], input.env)).length) throw new HttpError(409, "This run went through since. Nothing was changed.");
  await callAppApi(actor, `/v1/tasks/${encodeURIComponent(input.id)}/actions/${input.action}`, { reason: input.reason ?? "" });
  audit(actor, ACTION_DONE[input.action], { target: { type: "task", id: input.id, name: input.id }, permission: "tasks:act", at: APPLICATION, reason: input.reason });
  return { ok: true };
}

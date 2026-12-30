/**
 * The contract of an adapter: what a library that runs jobs, requests or calls tells Vigie, and nothing of how Vigie writes
 * it. Ours use it too. Nothing here ever throws into the library, and what it was given to run runs once, whatever happens.
 */
import { type Emitting } from "./event-log.ts";
import { comes, goes } from "./in-hand.ts";
import { notes } from "./notes.ts";
import { carrier, closed, opened } from "./work.ts";
import { beginCall } from "./called.ts";
import { type Attributes, attach, beginSpan, type Context, ERROR, holding, idsOf, inContext, KINDS, type Span, spanIn } from "./otel.ts";
import { withoutValues } from "./queries.ts";
import { quietly } from "./quietly.ts";
import { automatic, codeOf, type Ending, endLog, eventOf, isHeard, type Log, openLog, openOwn, randomId, recorder, runEnds, sendLine, tellSeen } from "./recorder.ts";
import { say } from "./say.ts";
import { isRead, shared, type Told, to, type Wire } from "./runtime.ts";
import { count, measure } from "./schema.ts";
import { knownOf } from "./known.ts";

/** What this version of Vigie understands. An adapter that says another number is not followed, and its app goes on. */
export const ADAPTER_VERSION = 1;

/** Runs the work, and gives back what it gives. What happens in it is of this request, this run or this call. */
export type Scope = { within<T>(work: () => T): T };
/** How many jobs of one kind stand where. What a library cannot say is left out: Vigie shows "–", and never zero. */
export type Waiting = { kind: string; due: number; scheduled?: number; running?: number; held?: number; oldestMs?: number };
export type QueuedFacts = { name: string; /** The same at each try. */ id: string; queue?: string; askedAt: Date; /** When it may begin, for one that was put off. */ readyAt?: Date; /** What it is about: `order:7781`. */ about?: string };
export type RunFacts = {
  name: string;
  is?: "job" | "cron" | "command";
  /** The same at each try. */
  id?: string;
  queue?: string;
  /** 1 for the first. */
  attempt?: number;
  /** Since when it could have begun. Left out, how long it waited is unknown. */
  readyAt?: Date;
  /** What `carrier()` gave where it was asked for. */
  from?: string;
  /** What it is about: `order:7781`. */
  about?: string;
};
/** Ends once, by the first of these. What is said after it is not kept. */
export type RunScope = Scope & {
  done(): void;
  /** `last`: whether it is not tried again. Left out when the library does not know. */
  failed(error: unknown, more?: { last?: boolean }): void;
  /** It had nothing to do. */
  skipped(reason: string): void;
  /** Put off by the app itself, which is no failure. */
  later(reason: string, more?: { at?: Date }): void;
};
export type RequestFacts = { method: string; route?: string; headers: Headers };
export type RequestScope = Scope & { end(facts: { route?: string; status?: number; error?: unknown }): void };
export type CallFacts = { provider: string; operation: string; /** With it, a call that was seen by itself is named, and is not counted twice. */ host?: string };
export type CallScope = Scope & { end(facts: { status?: number; error?: unknown }): void };

export interface Host {
  /** Once the queue took it. */
  queued(facts: QueuedFacts): void;
  /** Asked once a minute, in a process that works on the queue. */
  queue(read: () => Promise<Waiting[]>): void;
  run(facts: RunFacts): RunScope;
  request(facts: RequestFacts): RequestScope;
  call(facts: CallFacts): CallScope;
  /** What goes with a job into the queue of the app: who asks for it, and for which customer, by an id. Nothing when nobody does. */
  carrier(): string | undefined;
}
export type Adapter = { /** Of the library, or of the package. */ name: string; /** Of this contract: 1. */ version: number };

// ── What our own packages say beside it ─────────────────────────────────────────────────────────────────────────────

type Opened = { log: Log; span?: Span; /** Said last, over what the end wrote. */ last: Wire; isForgotten?: boolean; enter(): Context | undefined };
const runs = notes<Scope, Opened>("runs");
/** The event of it: what only one library knows goes there, as what the app says. Nothing once Vigie could not open it. */
export const logOf = (scope: Scope): Log | undefined => runs.get(scope)?.log;
/** What a library has a word of its own for, over what its end says. */
export const lastly = (scope: Scope, fields: Wire) => {
  const one = runs.get(scope);
  if (one) one.last = { ...one.last, ...fields };
};
/** What the logger of the app said of it, now: before its end is told from what is on its event. `thrown`: what it broke with. */
export const gather = (scope: Scope, thrown?: unknown) => { const one = runs.get(scope); if (one) runEnds(one.log, thrown); };
/** Its result was not kept, or somebody else has it now: no end is said of it here. */
export function forget(scope: Scope) {
  const one = runs.get(scope);
  if (!one) return;
  one.isForgotten = true;
  runEnds(one.log);
  goes(one.log);
  one.span?.end();
}
/** The same, and a line in its trace says why. Not one more end: that would open it again, wherever it is by now. */
export function lose(scope: Scope, why: string, level: "warn" | "error" = "warn") {
  const one = runs.get(scope);
  if (!one) return;
  forget(scope);
  const { task, taskOutcome: _type, outcome: _outcome, ...rest } = one.log.getContext() as { task?: { kind?: string; id?: string }; taskOutcome?: unknown; outcome?: unknown };
  const line = openOwn({ ...rest, action: "task.lost", message: `${task?.kind} ended and its result was not kept: ${why}`, lost: { task: task?.id, why } });
  line.setLevel(level);
  sendLine(line);
}
/** The app opened a step of its own for it, which its work is in: ours is not sent. */
export function giveStep(scope: Scope) {
  const one = runs.get(scope);
  if (!one?.span) return;
  one.span = undefined;
  one.log.set(idsOf(spanIn()));
}
export const stepOf = (scope: Scope) => runs.get(scope)?.span;

type Channel = { end: { subscribe(leave: () => void): void; unsubscribe(leave: () => void): unknown } };
/** For a library that says its runs on a channel of Node, where there is no work to be given: from now to the end of what the channel runs. Its store was bound before. */
export function enterOn(channel: Channel, scope: Scope) {
  const context = runs.get(scope)?.enter();
  const token = context && attach(context);
  if (!token) return;
  // Heard last: whoever entered after us leaves before us, or the worker would stay inside this run.
  const left = () => (channel.end.unsubscribe(left), void quietly(() => token.dispose?.()));
  channel.end.subscribe(left);
}

type Given = { log: Log; send: (how?: Emitting) => unknown };
let given: Given | undefined;
/** For a framework whose own code opens the event: the next one that is opened here is this one. */
export function giving<T>(log: Log, send: () => unknown, open: () => T): T {
  given = { log, send };
  try {
    return open();
  } finally {
    given = undefined;
  }
}
function openWith(fields: Wire): Given {
  const taken = given;
  given = undefined;
  if (!taken) {
    const log = recorder().open(fields);
    return { log, send: (how) => endLog(log, { _durationMs: log.getContext().durationMs as number, ...how }) };
  }
  taken.log.set(fields);
  return taken;
}

/** Sends it, and then tells a test, which hears its level too. A framework may take a moment to send. */
function leave(send: () => unknown, tell: ((sent: unknown) => void) | undefined) {
  const sent = quietly(send);
  if (sent instanceof Promise) void sent.then((event) => quietly(() => tell?.(event)));
  else quietly(() => tell?.(sent));
}

// ── The work ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Runs it once, inside what `around` opens. When that fails, without it. */
function once<T>(work: () => T, around: (work: () => T) => T): T {
  let is: "waiting" | "begun" | "over" = "waiting";
  let result: T;
  try {
    return around(() => {
      is = "begun";
      result = work();
      is = "over";
      return result;
    });
  } catch (error) {
    // Its own error goes on as it is. One of ours is said, and the work has its result.
    if ((is as string) === "begun") throw error;
    quietly(() => { throw error; });
    return (is as string) === "over" ? result! : work();
  }
}
const ALONE: Scope = { within: (work) => work() };
const nothing = () => {};

const isTrace = (text: string | undefined) => /^[0-9a-f]{32}$/.test(text ?? "");
/** One that is no error has no stack, and ours would lead nowhere. */
function noteError(log: Log, error: unknown) {
  if (error instanceof Error) log.error(error);
  else log.setLevel("error");
  // Words alone say less than the error that the app noted.
  if (!(error instanceof Error) && log.getContext().error) return;
  const known = quietly(() => knownOf(error)) ?? (error === undefined || error instanceof Error ? undefined : { name: "Error", message: String(error) });
  if (known) log.set({ error: known });
}
/** Without what is not known. */
function only<T extends object>(fields: T): T {
  const given = {} as T;
  for (const name in fields) if (fields[name] !== undefined) given[name] = fields[name];
  return given;
}

/** An app that traces its queue has a step for the run already. */
function isOfRun(span: Span | undefined, id: string | undefined) {
  if (!span || !idsOf(span).traceId) return false;
  const { attributes = {}, kind } = span;
  return kind === KINDS.CONSUMER || (id !== undefined && attributes["task.id"] === id);
}

function openRun(by: string, joins: boolean, { name, is = "job", id = is === "cron" ? randomId(32) : undefined, queue, attempt, readyAt, from, about }: RunFacts): RunScope {
  const outer = openLog();
  const began = performance.now();
  const waitMs = readyAt && Math.max(0, Date.now() - readyAt.getTime());
  const fields = is === "command" ? { operation: "command.run", command: { name } } : { operation: name, task: only({ kind: name, id, attempt, queue, key: about, waitMs }) };
  const { log, send } = openWith(fields);
  comes(log);
  if (isTrace(from)) opened(log, undefined, from);
  else opened(log, from);
  if (is === "job") automatic().add(log);
  let isOver = false;
  let context: Context | undefined;
  let hasEntered = false;
  const one: Opened = {
    log,
    last: {},
    enter() {
      if (hasEntered) return context;
      hasEntered = true;
      const active = spanIn();
      const { run, id: told = id } = (log.getContext().task ?? {}) as { run?: number; id?: string };
      if (!isOfRun(active, told)) {
        const attributes = is === "command" ? { "command.name": name } : only({ "task.id": told, "task.kind": name, "task.attempt": attempt, "task.run": run, "task.queue": queue });
        // A worker has no step of its own. With one, the queries of a run are found from its page, and what it asks for knows where it comes from.
        one.span = beginSpan(by, `${is === "command" ? "command" : "task"} ${name}`, { kind: is === "command" ? 0 : KINDS.CONSUMER, root: !outer && !joins, attributes: attributes as Attributes });
        context = one.span && holding(one.span);
      }
      log.set(idsOf(one.span ?? active));
      if (is !== "command") quietly(() => begins(by, log));
      return context;
    },
  };
  function end(outcome: Ending, write: (isDenied: boolean) => void, seen: { reason?: string; last?: boolean; at?: Date } = {}, wrong?: string) {
    if (isOver || one.isForgotten) return;
    isOver = true;
    runEnds(log);
    goes(log);
    // The work was refused, for a reason that is nobody's fault, and says so on its event. Its queue has no such word: the job stays what the queue says, a failure or not, and its event stays refused.
    const { outcome: said, reason: why } = quietly(() => log.getContext()) ?? {};
    const isDenied = said === "denied";
    let tell: ((sent: unknown) => void) | undefined;
    quietly(() => {
      write(isDenied);
      const durationMs = Math.round(performance.now() - began);
      log.set({ durationMs, ...(is === "command" && { command: { durationMs } }) });
      const { error, ...last } = one.last;
      log.set(isDenied ? last : one.last);
      if (isDenied) {
        const code = textOf(why) ?? textOf(last.reason) ?? seen.reason;
        log.set({ outcome: said, reason: code, ...(is !== "command" && { taskOutcome: { code } }) });
        seen = only({ ...seen, reason: code });
      }
      closed(log);
      // One that is put back after it failed says so on its event, and its step is as wrong as that of one that broke.
      const { outcome: ended, reason, taskOutcome } = log.getContext();
      if (ended === "failed") wrong ??= textOf((taskOutcome as { reason?: unknown } | undefined)?.reason) ?? textOf(reason) ?? "";
      if (isHeard()) {
        const fields = log.getContext();
        const { cause, task, taskOutcome: said } = fields as { cause?: { trace_id?: string }; task?: { waitMs?: number }; taskOutcome?: { code?: string } };
        // The work itself may have said that it had nothing to do.
        const own = outcome === "done" && !isDenied ? ({ skipped: "skipped", retry: "later" } as const)[String(fields.outcome)] : undefined;
        if (own) [outcome, seen] = [own, only({ reason: said?.code })];
        // A library may have a word of its own for why, said last.
        else if (outcome === "failed") seen = only({ ...seen, reason: textOf(fields.reason) ?? seen.reason });
        tell = (sent) => tellSeen({ run: only({ adapter: by, is, name, id, queue, attempt, about, outcome: isDenied ? "denied" : outcome, ...seen, waitMs: task?.waitMs, cause: cause?.trace_id, event: eventOf(fields, sent) }) });
      }
    });
    leave(send, tell);
    quietly(() => {
      if (wrong !== undefined && !isDenied) one.span?.setStatus({ code: ERROR, message: withoutValues(wrong) });
      one.span?.end();
    });
  }
  const scope: RunScope = {
    within: (work) => once(work, (run) => recorder().within(log, () => inContext(quietly(one.enter), run))),
    done: () => end("done", (isDenied) => {
      const outcome = textOf(log.getContext().outcome) ?? "succeeded";
      // One that was stopped has no code.
      log.set({ outcome, ...(is === "command" && outcome !== "aborted" && { command: { exitCode: exitOf(log) ?? 0 } }), ...(isDenied && is !== "command" && { taskOutcome: { type: "SUCCEEDED" } }) });
    }),
    failed(error, { last } = {}) {
      const { message, name: kind } = error instanceof Error ? error : { message: String(error ?? ""), name: "Error" };
      runEnds(log, error);
      const reason = codeOf(error) ?? quietly(() => knownOf(error))?.name ?? kind;
      const exitCode = is === "command" ? exitOf(log) || 1 : 0;
      end("failed", (isDenied) => {
        // A refusal is no error of the app, and opens no issue.
        if (isDenied) log.setLevel("warn");
        else noteError(log, error);
        if (is === "command") log.set({ outcome: "failed", command: { exitCode } });
        else log.set({ outcome: "failed", reason, taskOutcome: { type: last === false ? "RETRY" : "FAILED", code: reason, ...(message && { reason: message }), ...(last === undefined && { last: "unknown" }) } });
      }, only({ reason, last }), is === "command" ? `exit code ${exitCode}` : message);
    },
    skipped: (reason) => end("skipped", () => log.set({ outcome: "skipped", ...(is !== "command" && { taskOutcome: { type: "SKIPPED", code: reason } }) }), { reason }),
    later: (reason, { at } = {}) => end("later", () => log.set({ outcome: "retry", ...(is !== "command" && { taskOutcome: { type: "RETRY", code: reason }, ...(at && { task: { retryAt: at.toISOString() } }) }) }), only({ reason, at })),
  };
  runs.set(scope, one);
  return scope;
}
const textOf = (value: unknown) => (typeof value === "string" ? value : undefined);
const exitOf = (log: Log) => {
  const { exitCode } = (log.getContext().command ?? {}) as { exitCode?: unknown };
  return typeof exitCode === "number" ? exitCode : undefined;
};

/** Said when the work begins: a worker that stops in the middle of it sends nothing more, and this is how one knows what it had in its hands. */
export function begins(by: string, log: Log) {
  const { task = {}, workerId, traceId, spanId } = log.getContext() as { task?: { kind?: string; id?: string; run?: number; attempt?: number; key?: string }; workerId?: string; traceId?: string; spanId?: string };
  const { kind, id, run, attempt, key } = task;
  if (!id || !kind) return;
  if (isHeard()) tellSeen({ begun: only({ adapter: by, name: kind, id, attempt }) });
  openOwn(only({ operation: `task.${kind}`, action: "task.started", message: `${kind} started`, task: only({ id, run, attempt, key }), workerId, traceId, spanId })).emit();
}

// ── What waits ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A step keeps 128 events, and forgets the first ones. */
const ON_ONE_SPAN = 100;
const said = notes<Span, number>("queued");
/** Those that are said in one breath, with no step to write on, share one. */
let spare: { of: Span | undefined; span: Span; at: number } | undefined;
function leaveSpare() {
  // It may be said later than it was. Its place in the trace is when the job entered the queue.
  spare?.span.end(spare.at);
  spare = undefined;
}
/** Says on the request, or on the job, that it put this in a queue. So each one knows who asked for it, and since when it waits. */
function noteQueued(by: string, named: (queue?: string) => string, { name, id, queue, askedAt, readyAt, about }: QueuedFacts) {
  const at = askedAt.getTime();
  if (isHeard()) tellSeen({ queued: only({ adapter: by, name, id, queue, askedAt, readyAt }) });
  const active = spanIn();
  let on = active?.isRecording() && (said.get(active) ?? 0) < ON_ONE_SPAN ? active : undefined;
  if (!on) {
    // Outside a request, or after it was answered, there is no step to write on.
    if (!spare || spare.of !== active || (said.get(spare.span) ?? 0) >= ON_ONE_SPAN) {
      leaveSpare();
      const span = beginSpan(by, named(queue), { kind: KINDS.PRODUCER, startTime: at });
      if (!span) return;
      spare = { of: active, span, at };
      queueMicrotask(() => quietly(leaveSpare));
    }
    on = spare.span;
  }
  said.set(on, (said.get(on) ?? 0) + 1);
  on.addEvent("task.recorded", only({ "task.id": id, "task.kind": name, "task.queue": queue, "task.key": about, "task.runAt": readyAt?.toISOString() }) as Attributes, at);
}

/** The two gauges that Vigie reads of a queue, whoever sends them. */
const WAITING: Told = { is: "gauge", id: "vigie.tasks", fields: { backlog: count(), oldest_due_age: measure("s") }, client: false };
function tellWaiting(kinds: readonly Waiting[]) {
  const tell = (fields: Wire) => to(WAITING.id, (runtime) => runtime.measure(WAITING, fields, fields, Date.now()));
  for (const { kind, oldestMs, ...states } of kinds) {
    const of = { "task.kind": kind };
    for (const [state, many] of Object.entries(states)) if (typeof many === "number") tell({ ...of, "task.state": state, backlog: many });
    if (oldestMs !== undefined || !states.due) tell({ ...of, oldest_due_age: (states.due && oldestMs ? oldestMs : 0) / 1_000 });
  }
}
const [FIRST_AFTER, EVERY] = [1_000, 60_000];
/** One that is long to count is counted less often. */
function askEvery(read: () => Promise<Waiting[]>, after = FIRST_AFTER) {
  const timer = setTimeout(async () => {
    const began = Date.now();
    // Not connected after a second is nowhere to send it, and it may still come.
    if (shared().runtime && isRead()) await quietly(async () => tellWaiting(await read()), "What waits in a queue could not be read");
    askEvery(read, Math.max(EVERY, (Date.now() - began) * 60));
  }, after);
  (timer as { unref?: () => void }).unref?.();
}

// ── Requests ────────────────────────────────────────────────────────────────────────────────────────────────────────

const TRACEPARENT = /^[0-9a-f]{2}-([0-9a-f]{32})-[0-9a-f]{16}-/;
function openRequest(by: string, { method, route, headers }: RequestFacts): RequestScope {
  const began = performance.now();
  const ids = idsOf(spanIn());
  // The page that asks has said which trace it is in. OpenTelemetry reads it by itself.
  const traceId = ids.traceId ?? TRACEPARENT.exec(headers.get("traceparent") ?? "")?.[1];
  const isGiven = given !== undefined;
  const { log, send } = openWith(only({ ...(isGiven ? {} : { method, path: route, requestId: headers.get("x-request-id") ?? crypto.randomUUID() }), ...ids, traceId }));
  let isOver = false;
  const one: Opened = { log, last: {}, enter: () => undefined };
  const scope: RequestScope = {
    within: (work) => once(work, (run) => recorder().within(log, run)),
    end({ route: found = route, status, error }) {
      if (isOver) return;
      isOver = true;
      let tell: ((sent: unknown) => void) | undefined;
      let how: Emitting | undefined;
      quietly(() => {
        const event = log.getContext();
        const answered = status ?? (error === undefined ? undefined : statusOf(error) ?? 500);
        if (error !== undefined && (answered ?? 500) >= 500) noteError(log, error);
        // Also when nothing was thrown.
        if (answered !== undefined && answered >= 500) how = { _defaultLevel: "error" };
        log.set(only({
          status: answered,
          durationMs: Math.round(performance.now() - began),
          ...(found && !event.route && { route: { pattern: found } }),
          operation: textOf(event.operation) ?? (found && `${method} ${found}`),
          outcome: textOf(event.outcome) ?? (answered === undefined ? undefined : answered === 401 || answered === 403 ? "denied" : answered >= 400 ? "failed" : "succeeded"),
          reason: textOf(event.reason) ?? (answered !== undefined && answered >= 400 ? (plainCode(error) ?? `HTTP_${answered}`) : undefined),
        }));
        log.set(one.last);
        closed(log);
        const fields = log.getContext();
        if (isHeard()) tell = (sent) => tellSeen({ request: only({ adapter: by, method, route: found, status: answered, event: eventOf(fields, sent) }) });
      });
      leave(() => send(how), tell);
    },
  };
  runs.set(scope, one);
  return scope;
}
const statusOf = (error: unknown) => {
  const { status, statusCode } = (error ?? {}) as { status?: unknown; statusCode?: unknown };
  return [status, statusCode].find((one): one is number => typeof one === "number");
};
/** A code that somebody chose, and not a sentence. */
const plainCode = (error: unknown) => {
  const code = codeOf(error);
  return code && /^[A-Z0-9_]+$/.test(code) ? code : undefined;
};

// ── The host ────────────────────────────────────────────────────────────────────────────────────────────────────────

const NO_RUN: RunScope = { ...ALONE, done: nothing, failed: nothing, skipped: nothing, later: nothing };
const NO_END = { ...ALONE, end: nothing };
const DEAF: Host = { queued: nothing, queue: nothing, run: () => NO_RUN, request: () => NO_END, call: () => NO_END, carrier: () => undefined };

/** For our own packages, which had these before the contract. `queued`: how the step is called that says what entered a queue, when there is none to write on. `joins`: a run is in the trace that it begins in, which the package has chosen. */
export function hostOf({ name: by, version }: Adapter, own: { queued?: (queue?: string) => string; joins?: boolean } = {}): Host {
  if (version !== ADAPTER_VERSION) {
    say(`${by} speaks version ${version} of the contract of adapters, and this Vigie knows ${ADAPTER_VERSION}. What it runs is not followed. Update @vigiejs/sdk, or that adapter.`);
    return DEAF;
  }
  const named = own.queued ?? ((queue) => `${queue ?? by} add`);
  return {
    queued: (facts) => void quietly(() => noteQueued(by, named, facts)),
    queue: (read) => void quietly(() => askEvery(read)),
    run: (facts) => quietly(() => openRun(by, own.joins === true, facts)) ?? NO_RUN,
    request: (facts) => quietly(() => openRequest(by, facts)) ?? NO_END,
    call: (facts) => quietly(() => beginCall(by, facts)) ?? NO_END,
    // It is written in the queue of the app, which has nothing of ours when there is no Vigie. A test hears whose job it is.
    carrier: () => (isRead() || isHeard() ? quietly(carrier) : undefined),
  };
}
/** What Vigie gives to whoever follows a library. Once for each, as the file is read. */
export const defineAdapter = (adapter: Adapter): Host => hostOf(adapter);

/**
 * Where the event of a request, a job or a command is written while it goes on. A framework has its own, with its masks and
 * its print: its package says so once. Anywhere else it is a line of ours, sent as the events of the app are.
 */
import { isOver, lineAround } from "./work.ts";
import { type Emitting, eventLog } from "./event-log.ts";
import { masked } from "./masks.ts";
import { type Notes, notes } from "./notes.ts";
import { hideValues } from "./queries.ts";
import { sayOutcome } from "./outcomes.ts";
import { quietly, writeBigints } from "./quietly.ts";
import { ambient, store, to, type Wire, within } from "./runtime.ts";

/** An event that is open. */
export type Log = {
  getContext(): Record<string, unknown>;
  set(fields: Wire): unknown;
  error(error: Error): unknown;
  /** `isLeast`: whatever else is said, it is no better than this. */
  setLevel(level: "warn" | "error", isLeast?: boolean): unknown;
  /** Once, when it is over. Gives the event as it was sent, with its level. */
  emit(how?: Emitting): unknown;
};
export type Recorder = {
  open(fields: Wire): Log;
  /** Of the work that goes on, or nothing. */
  current(): Log | undefined;
  within<T>(log: Log, work: () => T): T;
};

export type Ending = "done" | "failed" | "skipped" | "later";
/** What a run was, for a test and for the check of an adapter. `event`: the whole of it, as it is sent. */
export type RunSeen = {
  adapter: string; is: "job" | "cron" | "command"; name: string; id?: string; queue?: string; attempt?: number; about?: string;
  /** "denied": the work said on its event that it was refused. Whether its job failed is in `last`. */ outcome: Ending | "denied"; reason?: string; /** Whether it failed for good. Not there: nobody knows. */ last?: boolean; at?: Date;
  /** Milliseconds between when it could begin and when it did. */ waitMs?: number;
  /** The trace of who asked for it. */ cause?: string; event: Wire;
};
export type CallSeen = { adapter: string; provider: string; operation: string; host?: string; status?: number; outcome: "ok" | "failed" | "answered"; reason?: string; durationMs: number };
export type RequestSeen = { adapter: string; method: string; route?: string; status?: number; event: Wire };
export type QueuedSeen = { adapter: string; name: string; id: string; queue?: string; askedAt: Date; readyAt?: Date };
export type BegunSeen = { adapter: string; name: string; id?: string; attempt?: number };
/** What is sent with an event of its own, and is neither a run, a request nor a call: one of yours, a job that was lost, a queue that is down. */
export type LineSeen = { level: string; message?: string; event: Wire };
export type Seen = { run: RunSeen } | { line: LineSeen } | { call: CallSeen } | { request: RequestSeen } | { queued: QueuedSeen } | { begun: BegunSeen };

/** For a test: `say` is given each line of the loggers of the app, to be read later. Gives what ends it. */
type HearLines = (say: (read: () => LineSeen | undefined) => void) => () => void;
type Place = { recorder?: Recorder; heard: Set<(seen: Seen) => void>; hearLines?: HearLines; /** Ends what is over and has not left yet. */ leaveNow?: () => void; /** The runs that an adapter opened: the first `run` in one says more of it, and makes no second. */ automatic: WeakSet<object>; endings: Notes<object, (thrown?: unknown) => void> };
/** One for all the copies of the SDK in this process, as `runtime.ts` does. */
const place = (): Place => ((globalThis as unknown as Record<symbol, Place>)[Symbol.for("vigie@1.recorder")] ??= { heard: new Set(), automatic: new WeakSet(), endings: notes("ending") });

/** What a server has and a page has not, for a test. */
export const forTests = (): Pick<Place, "hearLines" | "leaveNow"> => place();
/** For the package of a framework, as it is read. */
export const recordWith = (recorder: Recorder) => void (place().recorder = recorder);
export const recorder = (): Recorder => place().recorder ?? lines;
export const openOwn = (fields: Wire): Log => recorder().open(fields);
export const endLog = (log: Log, how?: Emitting) => log.emit(how) as Wire | null | undefined;
export const automatic = () => place().automatic;
/** What the `run` of the app threw in one that an adapter opened: its queue may only hear that it is to be tried again. */
export const failures = new WeakMap<object, { error: unknown }>();
/** What the router of the app says of a request that somebody else ends. */
export const answers = new WeakMap<object, { route?: string; error?: unknown }>();
/** The messages of a batch, by their id, which `run` begins when it is given that id. */
export const given = new Map<string, <T>(work: () => T) => T>();
/** The event that can still be written on. Work that outlives its request keeps the event of it, which has left. */
export function openLog(): Log | undefined {
  const log = recorder().current();
  return log && !isOver(log) ? log : undefined;
}

export const isHeard = () => place().heard.size > 0;
export const hear = (listen: (seen: Seen) => void) => (place().heard.add(listen), () => void place().heard.delete(listen));
export const tellSeen = (seen: Seen) => place().heard.forEach((listen) => quietly(() => listen(seen)));

/** As it is sent, for a test. It is masked as it leaves, which it may not have done yet. */
export function eventOf(fields: object, sent?: unknown): Wire {
  const event = JSON.parse(JSON.stringify(masked(fields as Wire))) as Wire;
  // Only what sends it knows its level: the worst of what was said in it.
  return { ...event, level: (sent as Wire | null | undefined)?.level ?? event.level ?? "info" };
}
/** Sends an event of its own, that is nobody's run nor request. */
export function sendLine(line: Log, how?: Emitting) {
  const sent = endLog(line, how);
  if (!sent || !isHeard()) return;
  quietly(() => {
    const event = eventOf(sent);
    tellSeen({ line: { level: String(event.level), ...(typeof event.message === "string" && { message: event.message }), event } });
  });
}

/** What a library or the app calls it, whatever its words are: `ECONNREFUSED`. */
export const codeOf = (error: unknown) => {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" && code ? code : undefined;
};
export const randomId = (length: number) => Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join("");
/** Sends it as it is: it is no event of the app, and says itself what it is. */
export function record(fields: Wire, time = Date.now()) {
  const { traceId, spanId, ...event } = fields;
  quietly(() => (writeBigints(event), hideValues(event)));
  to(String(event.operation ?? event.span), (runtime) => runtime.record?.({ ...event, trace_id: traceId, span_id: spanId }, time));
}

/** For an app that has no framework of ours: in the trace it is in, or in one of its own. */
function openLine(fields: Wire): Log {
  const { trace, span } = ambient();
  return eventLog({ traceId: trace ?? randomId(32), spanId: span, ...fields }, (all, level) => {
    quietly(() => sayOutcome(all));
    const event = { ...masked(all), ...(level !== "info" && { level }) };
    record(event);
    return event;
  }, true);
}
type Held = { line?: Log };
const lines: Recorder = {
  open: openLine,
  current: () => (store?.getStore() as Held | undefined)?.line,
  within: (log, work) => within({ ...lineAround(log), line: log } as never, work),
};

/** What is known of a run only once it is over, and goes on its event all the same. */
export const beforeEnd = (log: Log, tell: (thrown?: unknown) => void) => void place().endings.set(log, tell);
/** `thrown`: what it broke with. */
export function runEnds(log: Log, thrown?: unknown): void {
  const { endings } = place();
  const tell = endings.get(log);
  endings.delete(log);
  if (tell) quietly(() => tell(thrown));
}

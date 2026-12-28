/**
 * What the adapter of a framework does with the SDK, the same in each. A request and a run already have an event of their
 * own, which the adapter opens and sends: here it learns what your contexts say, and tells your events what they are in.
 */
import { ambient, type Ambient, type Around, brought, carried, pack, quietly, surround, unpack, type Wire, within } from "./runtime.ts";
import { eventOf, open, type Put, type Started } from "./start.ts";

/** The event of a request or of a run, as evlog has it. */
export type Log = { getContext(): Record<string, unknown>; set(fields: Record<string, unknown>): void };
type Traced = { traceId?: string; spanId?: string };

const held = new WeakMap<Log, Ambient>();
/** One object for each, from its start to its end: what is learned on the way is known until then, and by nobody else. */
function heldBy(log: Log): Ambient {
  let mine = held.get(log);
  if (!mine) held.set(log, (mine = { context: isRequest(log) ? {} : brought() }));
  return mine;
}
type Known = { user?: { id?: unknown }; task?: { kind?: string; id?: string; attempt?: number; queue?: string }; requestId?: unknown; _parentRequestId?: unknown };
/** Anyone may have asked for it, wherever its server was opened. Work that a request leaves behind it, with `log.fork`, is not one. */
function isRequest(log: Log) {
  const { task, requestId, _parentRequestId } = log.getContext() as Known;
  return Boolean(requestId && !task && !_parentRequestId);
}

const units = new WeakMap<Log, string>();
/** Which request or job an event is of. The first that is known: a run may take another name on its way. An event of your own inside a request is in that request. */
function unitOf(log: Log): string | undefined {
  const { task, requestId } = log.getContext() as Known;
  const unit = units.get(log) ?? (task?.kind ? `${task.kind} ${task.id} ${task.attempt}` : text(requestId));
  if (unit) units.set(log, unit);
  return unit;
}

/** A run comes out of its queue with what was packed when it was asked for: who asked, for which customer. `trace`: all that is known, when its queue keeps nothing else. */
export function opened(log: Log, carrier: unknown, trace?: string | null): void {
  quietly(() => {
    const from: Ambient = { ...(trace && { cause: trace, root: trace }), ...unpack(carrier) };
    const { cause, root = cause, user } = from;
    held.set(log, { ...from, root, context: { ...brought(), ...from.context } });
    if (cause) log.set({ cause: { trace_id: cause, root_id: root } });
    if (user && !log.getContext().user) log.set({ user: { id: user } });
  });
}
/** Just before it is sent: what your contexts said in it. What the app wrote on the event itself stays. */
export function closed(log: Log): void {
  quietly(() => {
    const own = log.getContext();
    const said = Object.entries(within(heldBy(log), carried)).filter(([name]) => !(name in own));
    if (said.length) log.set(Object.fromEntries(said));
  });
}

const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : undefined);
/** What is true around the code that runs, from the event it is in and the span it is in. */
function around(log: Log | undefined, { traceId: trace, spanId: span }: Traced): Around | undefined {
  if (!log) return trace ? { trace, span } : undefined;
  const { user, task, requestId } = log.getContext() as Known;
  const mine = heldBy(log);
  const unit = unitOf(log);
  return { ...mine, ...(unit && { unit }), trace, span, user: text(user?.id) ?? mine.user, request: text(requestId), ...(task?.kind && { run: { kind: task.kind, id: task.id, attempt: task.attempt, queue: task.queue } }) };
}

/** Sends one of your events the way the adapter sends its own: masked, printed and kept with them. */
export type Emit = (event: Record<string, unknown>, how: { level?: "error"; durationMs?: number }) => void;
export type Connecting = { service: string; url?: string; key?: string; release?: string; environment?: string; current: () => Log | undefined; traced: () => Traced; emit: Emit };

let surrounded: Pick<Connecting, "current" | "traced"> | undefined;
export function connectApp({ current, traced, emit, ...app }: Connecting): Started {
  // An app that starts twice in one process, as in its tests, is asked once.
  if (!surrounded) surround(() => surrounded && around(surrounded.current(), surrounded.traced()));
  surrounded = { current, traced };
  const put: Put = (told, fields, _, at) => {
    const { trace_id: traceId, span_id: spanId, level, ...event } = eventOf(told, fields, at) as Wire & { level?: "error"; durationMs?: number };
    emit({ ...Object.fromEntries(Object.entries(event).filter(([, value]) => value !== undefined)), ...(traceId ? { traceId, spanId } : {}) }, { level, durationMs: event.durationMs });
  };
  return open(app, put);
}

/** What goes with a job into its queue. Undefined when there is nothing to say: a script asked for it, for nobody. */
export function carrier(): string | undefined {
  const { trace, user, context = {} } = ambient();
  return trace || user || Object.keys(context).length ? pack() : undefined;
}

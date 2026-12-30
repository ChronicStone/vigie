/** The event of a request or of a run while it is open: whom it is for, which work it is of, and what your contexts said in it. */
import { notes } from "./notes.ts";
import { type Ambient, type Around, brought, carried, pack, quietly, unpack, within } from "./runtime.ts";

/** The event of a request or of a run. */
export type Log = { getContext(): Record<string, unknown>; set(fields: Record<string, unknown>): void };
export type Traced = { traceId?: string; spanId?: string };

const held = notes<Log, Ambient>("held", { isCopied: true });
/** One object for each, from its start to its end: what is learned on the way is known until then, and by nobody else. */
function heldBy(log: Log): Ambient {
  let mine = held.get(log);
  if (!mine) held.set(log, (mine = { context: isRequest(log) ? {} : brought() }));
  return mine;
}
type Known = { user?: { id?: unknown }; task?: { kind?: string; id?: string; attempt?: number; queue?: string }; requestId?: unknown; _parentRequestId?: unknown };
/** Anyone may have asked for it, wherever its server was opened. Work that a request leaves behind it, with `log.fork`, is not one. */
export function isRequest(log: Log) {
  const { task, requestId, _parentRequestId } = log.getContext() as Known;
  return Boolean(requestId && !task && !_parentRequestId);
}

const units = notes<Log, unknown>("unit", { isCopied: true });
/** Which request or job an event is of. The first that is known: a run may take another name on its way. An event of your own inside a request is in that request. */
function unitOf(log: Log): unknown {
  const { task, requestId } = log.getContext() as Known;
  const unit = units.get(log) ?? (task?.kind ? `${task.kind} ${task.id} ${task.attempt}` : (text(requestId) ?? log));
  units.set(log, unit);
  return unit;
}

/** A run comes out of its queue with what was packed when it was asked for: who asked, for which customer. `trace`: all that is known, when its queue keeps nothing else. */
export function opened(log: Log, carrier: unknown, trace?: string | null): void {
  quietly(() => {
    const from: Ambient = { ...(trace && { cause: trace, root: trace }), ...(carrier ? unpack(carrier) : {}) };
    const { cause, root = cause, user } = from;
    held.set(log, { ...from, root, context: { ...brought(), ...from.context } });
    if (cause) log.set({ cause: { trace_id: cause, root_id: root } });
    if (user && !log.getContext().user) log.set({ user: { id: user } });
  });
}
/** Of the process: what hears a logger may be another copy of this file. */
const over = ((globalThis as unknown as Record<symbol, WeakSet<Log>>)[Symbol.for("vigie@1.over")] ??= new WeakSet());
/** It is on its way, or will be in the same breath: what is said from now on needs an event of its own. */
export const isOver = (log: Log): boolean => over.has(log);
export const ends = (log: Log): void => void over.add(log);
const closing = notes<Log, (status: unknown) => void>("closing", { isCopied: true });
/** Told once, with what the request answered. */
export const whenClosed = (log: Log, tell: (status: unknown) => void): void => void closing.set(log, tell);
/** Just before it is sent: what your contexts said in it. What the app wrote on the event itself stays. */
export function closed(log: Log): void {
  ends(log);
  quietly(() => {
    const own = log.getContext();
    const said = Object.entries(within(heldBy(log), carried)).filter(([name]) => !(name in own));
    if (said.length) log.set(Object.fromEntries(said));
    closing.get(log)?.(own.status);
  });
  // Its function holds the whole request, and what is weak outlives the first collections of Node.
  quietly(() => { heldBy(log).user ??= askerOf(log); });
  asking.delete(log);
}

const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : undefined);
const asking = notes<Log, () => string | undefined>("asking", { isCopied: true });
/** Who asks for it, as the framework knows once somebody has signed in: also said of what happens before its end. */
export const askedBy = (log: Log, who: () => string | undefined): void => void asking.set(log, who);
let isAsking = false;
function askerOf(log: Log): string | undefined {
  const who = asking.get(log);
  // What it writes or calls to find out is of the same request, and would ask again.
  if (!who || isAsking) return undefined;
  let asker: string | undefined;
  isAsking = true;
  quietly(() => { asker = who(); });
  isAsking = false;
  return asker;
}

/** What is true around the code that runs, from the event it is in and the span it is in. */
export function around(log: Log | undefined, { traceId: trace, spanId: span }: Traced): Around | undefined {
  if (!log) return trace ? { trace, span } : undefined;
  const { user, task, requestId } = log.getContext() as Known;
  const mine = heldBy(log);
  const unit = unitOf(log);
  return { ...mine, unit, trace, span, user: text(user?.id) ?? askerOf(log) ?? mine.user, request: text(requestId), ...(task?.kind && { run: { kind: task.kind, id: task.id, attempt: task.attempt, queue: task.queue } }) };
}

/** The same, for an event that carries its own ids: what our own line opens around the work. */
export function lineAround(log: Log): Ambient {
  const { traceId, spanId } = log.getContext() as Traced;
  const { unit: _, ...mine } = around(log, { traceId, spanId })!;
  return mine;
}

/** What goes with a job into its queue. Undefined when there is nothing to say: a script asked for it, for nobody. */
export { pack as carrier };

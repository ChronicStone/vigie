/**
 * What the adapter of a framework does with the SDK, the same in each. A request and a run already have an event of their
 * own, which the adapter opens and sends: here it learns what your contexts say, and tells your events what they are in.
 */
import { surround, type Wire } from "./runtime.ts";
import { eventOf, open, type Put, type Started } from "./start.ts";
import { around, type Log, type Traced } from "./work.ts";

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

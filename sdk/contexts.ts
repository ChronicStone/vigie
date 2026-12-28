/**
 * What an app says once in a request or a job, such as its customer, is for that one alone. Here it is OpenTelemetry that
 * knows which one runs, so what was said is kept beside its span, for every step inside it, and leaves on it when it ends.
 */
import { quietly } from "./quietly.ts";
import { type Around, HTTP, SPAN } from "./requests.ts";
import { brought, carried, type Wire, within } from "./runtime.ts";

type Span = { kind?: number; attributes: Wire; isRecording?(): boolean };
const [SERVER, CONSUMER] = [1, 4];

const said = new WeakMap<object, Wire>();
/** Those that are for one request, one job, or one trace of the app that goes on. */
const units = new WeakSet<Wire>();
/** The spans that opened one. */
const first = new WeakSet<object>();
/** Those of another OpenTelemetry, whose end nobody tells us. */
const unheard = new WeakSet<object>();
function open(span: object, wire: Wire) {
  said.set(span, wire);
  units.add(wire);
  first.add(span);
  return wire;
}
/** Anyone may ask a server, wherever it was opened. Any other work is what the `run` around it is for. */
const begun = (span: object, unit?: unknown) => open(span, (span as Span).kind === SERVER ? {} : brought(unit));

/** What was said in the request or the job that this context is in. Of a step that is not sampled, or that another OpenTelemetry follows, all that is known is its request: without one, nobody says when it ends, and what it opened serves everybody. */
export function saidIn(around: Around): { context?: Wire; unit?: Wire } {
  const span = around.getValue(SPAN) as object | undefined;
  if (!span) return {};
  const { span: http } = (around.getValue(HTTP) ?? {}) as { span?: object };
  const goesOn = () => (span as Span).isRecording?.() === true;
  const context = said.get(span) ?? (http ? (said.get(http) ?? open(http, {})) : goesOn() ? (unheard.add(span), begun(span)) : undefined);
  if (!context) return {};
  // One that we hear is closed when it ends. Of the others, only this span is known.
  const isOver = unheard.has(span) && !goesOn();
  return { context, ...(units.has(context) && !isOver && { unit: context }) };
}

/** A processor of spans, to be put before the one that sends them. The names go too, so that Vigie knows these from what a library writes. */
export const eachSays = {
  onStart: (span: object, parent?: object) =>
    void quietly(() => {
      const above = (parent as Around | undefined)?.getValue(SPAN) as object | undefined;
      const { kind } = span as Span;
      const same = kind !== SERVER && kind !== CONSUMER && above && said.get(above);
      if (same) said.set(span, same);
      else begun(span, parent && saidIn(parent as Around).unit);
    }),
  onEnd: (span: object) =>
    void quietly(() => {
      const { kind, attributes } = span as Span;
      const mine = said.get(span) ?? {};
      if (kind !== SERVER && kind !== CONSUMER) {
        // What still runs in it, such as a server that it opened, serves everybody.
        if (first.has(span)) units.delete(mine);
        return;
      }
      const fields = within({ context: mine }, carried);
      const names = Object.keys(fields);
      if (names.length) Object.assign(attributes, fields, { "vigie.says": names.join() });
    }),
  forceFlush: async () => {},
  shutdown: async () => {},
};

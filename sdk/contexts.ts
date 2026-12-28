/**
 * What an app says once in a request or a job, such as its customer, is for that one alone. Here it is OpenTelemetry that
 * knows which one runs, so what was said is kept beside its span, for every step inside it, and leaves on it when it ends.
 */
import { quietly } from "./quietly.ts";
import { type Around, HTTP, SPAN } from "./requests.ts";
import { brought, carried, type Wire, within } from "./runtime.ts";

type Span = { kind?: number; attributes: Wire };
const [SERVER, CONSUMER] = [1, 4];

const said = new WeakMap<object, Wire>();
/** Those of a request or a job. */
const units = new WeakSet<Wire>();
/** Those of a step that was in none, and that ended. */
const ended = new WeakSet<Wire>();
const of = (span: object) => said.get(span) ?? said.set(span, {}).get(span)!;

/** What was said in the request or the job that this context is in. With another OpenTelemetry, all that is known of a step is its request. */
export function saidIn(around: Around): { context?: Wire; unit?: Wire; ended?: boolean } {
  const span = around.getValue(SPAN) as object | undefined;
  if (!span) return {};
  const { span: http } = (around.getValue(HTTP) ?? {}) as { span?: object };
  const context = of(said.has(span) || !http ? span : http);
  return { context, ...(units.has(context) || (http && of(http) === context) ? { unit: context } : { ended: ended.has(context) }) };
}

/** A processor of spans, to be put before the one that sends them. The names go too, so that Vigie knows these from what a library writes. */
export const eachSays = {
  onStart: (span: object, parent?: object) =>
    void quietly(() => {
      const above = (parent as Around | undefined)?.getValue(SPAN) as object | undefined;
      const { kind } = span as Span;
      const isUnit = kind === SERVER || kind === CONSUMER;
      // A server that was opened in a `run` is asked by anyone. A job there is one that this `run` is for.
      const mine = kind === CONSUMER ? brought(parent && saidIn(parent as Around).unit) : (!isUnit && above && said.get(above)) || {};
      said.set(span, mine);
      if (isUnit) units.add(mine);
    }),
  onEnd: (span: object) =>
    void quietly(() => {
      const { kind, attributes } = span as Span;
      const mine = of(span);
      if (!units.has(mine)) ended.add(mine);
      if (kind !== SERVER && kind !== CONSUMER) return;
      const fields = within({ context: mine }, carried);
      const names = Object.keys(fields);
      if (names.length) Object.assign(attributes, fields, { "vigie.says": names.join() });
    }),
  forceFlush: async () => {},
  shutdown: async () => {},
};

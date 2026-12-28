/**
 * What an app says once in a request or a job, such as its customer, is for that one alone. Here it is OpenTelemetry that
 * knows which one runs, so what was said is kept beside its span, for every step inside it, and leaves on it when it ends.
 */
import { quietly } from "./quietly.ts";
import { type Around, HTTP, SPAN } from "./requests.ts";
import { carried, serves, type Wire, within } from "./runtime.ts";

type Span = { kind?: number; attributes: Wire };
const [SERVER, CONSUMER] = [1, 4];

const said = new WeakMap<object, Wire>();
const of = (span: object) => said.get(span) ?? said.set(span, {}).get(span)!;

/** What was said in the request or the job that this context is in. With another OpenTelemetry, all that is known of a step is its request. */
export function saidIn(around: Around): Wire | undefined {
  const span = around.getValue(SPAN) as object | undefined;
  if (!span || said.has(span)) return span && of(span);
  const { span: request = span } = (around.getValue(HTTP) ?? {}) as { span?: object };
  return of(request);
}

/** A processor of spans, to be put before the one that sends them. The names go too, so that Vigie knows these from what a library writes. */
export const eachSays = {
  onStart: (span: object, parent?: object) =>
    void quietly(() => {
      const above = (parent as Around | undefined)?.getValue(SPAN) as object | undefined;
      const { kind } = span as Span;
      if (kind === SERVER || kind === CONSUMER) serves();
      said.set(span, (kind !== SERVER && kind !== CONSUMER && above && said.get(above)) || {});
    }),
  onEnd: (span: object) =>
    void quietly(() => {
      const { kind, attributes } = span as Span;
      if (kind !== SERVER && kind !== CONSUMER) return;
      const fields = within({ context: of(span) }, carried);
      const names = Object.keys(fields);
      if (names.length) Object.assign(attributes, fields, { "vigie.says": names.join() });
    }),
  forceFlush: async () => {},
  shutdown: async () => {},
};

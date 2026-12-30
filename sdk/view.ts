/**
 * An app with an OpenTelemetry of its own sends its traces to somebody else too, and they get what they always had. What
 * Vigie writes in a step, and what it takes out of it, is then in a view of that step, which only the exporter to Vigie reads.
 */
type Span = { attributes?: Record<string, unknown>; status?: object; name?: string };
const VIEWS = Symbol.for("vigie.views");
const SHARED = Symbol.for("vigie.shares");
const held = globalThis as { [VIEWS]?: WeakMap<object, object>; [SHARED]?: boolean };
const views = () => (held[VIEWS] ??= new WeakMap());

/** Said by an adapter whose framework registers OpenTelemetry itself, with somebody else among its destinations. */
export const weShare = (isShared: boolean) => void (held[SHARED] = isShared);
export const isShared = () => Boolean(held[SHARED]);

/** What of a span that has ended Vigie is given. */
export const viewOf = <Of extends object>(span: Of): Of => (views().get(span) as Of | undefined) ?? span;
export function viewFor<Of extends object>(span: Of): Of {
  const { name, attributes, status } = span as Span;
  const own = (value: unknown) => ({ value, writable: true, enumerable: true });
  const view = Object.create(span, { name: own(name), attributes: own({ ...attributes }), ...(status && { status: own({ ...status }) }) }) as Of;
  views().set(span, view);
  return view;
}
/** An exporter to Vigie reads the views. That of metrics is given one thing, which has none, and the others a list. */
export function givesViews(exporter: object): void {
  const told = exporter as { export?(all: object[] | object, ...rest: unknown[]): unknown };
  const give = told.export;
  if (give) told.export = function (all, ...rest) {
    return give.call(this, Array.isArray(all) ? all.map(viewOf) : all, ...rest);
  };
}

import { type AsyncLocalStorage } from "node:async_hooks";
import { shapeOf } from "../known.ts";
import { type Answering, inside, knownBySpans, saysOf } from "./around.ts";
import { errorOf, hex, now, round, tellStage, when, worseOf } from "./request.ts";
import { giveWay, isOurs } from "./place.ts";
import { builtin } from "./runtime.ts";
import { type Fields, joins, sender, soon } from "./send.ts";

/**
 * What a framework that traces itself says, for an app that has no OpenTelemetry: as little of its interface as such a
 * framework calls, so that no other package has to be installed. An app that has one keeps it, and this does nothing.
 */
const SPAN = Symbol.for("OpenTelemetry Context Key SPAN");
const API = Symbol.for("opentelemetry.js.api.1");
/** The name of this site, as the browser wrote it. */
const HOST = Symbol.for("vigie.host");
type Time = number | Date | [number, number];
type Context = { getValue(key: symbol): unknown; setValue(key: symbol, value: unknown): Context; deleteValue(key: symbol): Context };
type Options = { kind?: number; attributes?: Fields; startTime?: Time; root?: boolean };
type Root = { facts: Fields; /** As in `Answering`. */ said: Fields; error?: Answering["error"]; seen: Set<string>; calls: number; status?: number; one?: Answering };
/** What a span is for Vigie, when the framework has a word of its own for it. */
export type Reading = {
  /** One request, from its first to its last byte. */
  request(span: Span): Fields | undefined;
  /** Its name here. None: it is not told, and what is in it belongs to what is around it. Asked when it begins. */
  stage(span: Span): string | undefined;
  /** It does not time what it calls. */
  calls?: boolean;
  /** It is over. For what it says of the whole request. */
  over?(span: Span, ms: number): void;
};

type Carrying = { get(carrier: unknown, key: string): string | string[] | undefined; set(carrier: unknown, key: string, value: string): void };
/** Headers as an object, when nobody says how to read them. */
const PLAIN: Carrying = { get: (carrier, key) => (carrier as Record<string, string> | null)?.[key], set: (carrier, key, value) => void ((carrier as Record<string, string>)[key] = value) };

const contextOf = (values: ReadonlyMap<symbol, unknown>): Context => ({
  getValue: (key) => values.get(key),
  setValue: (key, value) => contextOf(new Map(values).set(key, value)),
  deleteValue: (key) => contextOf(new Map([...values].filter(([name]) => name !== key))),
});
const NOWHERE = contextOf(new Map());
const timeOf = (time: Time | undefined) => (time === undefined ? now() : typeof time === "number" ? (time > 1e12 ? time - performance.timeOrigin : time) : Array.isArray(time) ? time[0] * 1_000 + time[1] / 1e6 - performance.timeOrigin : time.getTime() - performance.timeOrigin);

export class Span {
  readonly id: string;
  readonly start: number;
  readonly root: Root;
  readonly trace: string;
  readonly parent?: string;
  attributes: Fields;
  /** The nearest one that is told: this one, or one around it. */
  readonly told?: string;
  private readonly says?: string;
  ended = false;
  failed = false;
  constructor(
    public name: string,
    { attributes = {}, startTime, kind }: Options,
    above: { spanContext(): { traceId: string; spanId: string }; root?: Root; told?: string } | undefined,
    private readonly reading: Reading,
    /** The request as Node saw it begin, whose first header already says this span. */
    one?: Answering,
  ) {
    this.id = one?.span ?? hex(8);
    this.start = timeOf(startTime);
    this.attributes = { ...attributes };
    const { traceId, spanId } = above?.spanContext() ?? {};
    this.trace = traceId ?? one?.trace ?? hex(16);
    this.parent = above?.root ? above.told : (spanId ?? one?.parent);
    this.root = above?.root ?? { facts: one?.facts ?? {}, said: one?.said ?? {}, seen: new Set(), calls: 0, one };
    this.kind = kind;
    // What the SDK of the app sends to Vigie is no call of the app.
    this.says = String(attributes["http.url"]).startsWith(sender()?.url || "\n") ? undefined : reading.stage(this);
    this.told = this.says || reading.request(this) ? this.id : this.parent;
  }
  readonly kind?: number;
  spanContext = () => ({ traceId: this.trace, spanId: this.id, traceFlags: 1 });
  isRecording = () => !this.ended;
  setAttribute = (name: string, value: unknown) => (void (this.attributes[name] = value), this);
  setAttributes = (all: Fields) => (void Object.assign(this.attributes, all), this);
  addEvent = () => this;
  addLink = () => this;
  addLinks = () => this;
  updateName = (name: string) => (void (this.name = name), this);
  setStatus = ({ code }: { code: number }) => (void (this.failed = code === 2), this);
  recordException = (error: unknown) => {
    this.root.error ??= errorOf(error);
  };
  end = (time?: Time) => {
    if (this.ended) return;
    this.ended = true;
    const to = timeOf(time);
    const about = { trace: this.trace, span: this.id };
    this.reading.over?.(this, round(to - this.start));
    const request = this.reading.request(this);
    if (request) return soon(() => this.tell(request, to));
    const name = this.says;
    if (!name) return;
    const url = typeof this.attributes["http.url"] === "string" ? URL.parse(this.attributes["http.url"]) : null;
    if (url) this.root.calls++;
    tellStage({ ...about, within: this.parent ?? "" } as never, url
      ? { name: `${String(this.attributes["http.method"] ?? "GET")} ${url.host}${shapeOf(url.pathname)}`, kind: "client", from: this.start, to, span: this.id, failed: this.failed, more: { "http.request.method": this.attributes["http.method"], "http.response.status_code": this.attributes["http.status_code"], "url.template": shapeOf(url.pathname), "server.address": url.host } }
      : { name, from: this.start, to, span: this.id, failed: this.failed });
  };
  private tell(request: Fields, to: number) {
    const { facts, calls, one } = this.root;
    const { fields: { "vigie.level": level, ...fields }, onSpan } = saysOf(this.root.said);
    const error = this.root.error ?? one?.error;
    const { method, status, "route.pattern": route, path } = request;
    const isBroken = Boolean(error) || Number(status) > 499;
    const name = `${String(method)} ${String(route ?? path)}`;
    sender()?.send({ span: name, kind: "server", trace_id: this.trace, span_id: this.id, parent_id: this.parent, time: when(this.start), durationMs: round(to - this.start), failed: isBroken || undefined, ...onSpan, "http.request.method": method, "http.route": route, "http.response.status_code": status });
    sender()?.send({ ...fields, message: `${name} ${String(status)}`, level: worseOf(isBroken, level), outcome: isBroken ? "failed" : "succeeded", time: when(this.start), durationMs: round(to - this.start), trace_id: this.trace, span_id: this.id, ...request, ...facts, ...one?.extra, "ssr.calls": calls || undefined, error });
  }
}

/** The span of whoever asked, on another machine. A framework writes on the span it finds, so this one takes everything and keeps nothing. */
function elsewhere(traceId: string, spanId: string) {
  const span = { spanContext: () => ({ traceId, spanId, traceFlags: 1, isRemote: true }), isRecording: () => false, end: () => {}, recordException: () => {} } as Record<string, unknown>;
  for (const name of ["setAttribute", "setAttributes", "addEvent", "addLink", "addLinks", "setStatus", "updateName"]) span[name] = () => span;
  return span;
}

/** False when the app has an OpenTelemetry of its own. One that comes later takes the place too, and this is over. */
export function followSpans(reading: Reading) {
  const all = globalThis as unknown as Record<symbol, { trace?: unknown } | undefined>;
  const hooks = builtin("node:async_hooks");
  if (!hooks || all[API]?.trace) return false;
  const isOver = () => !isOurs();
  const storage: AsyncLocalStorage<Context> = new hooks.AsyncLocalStorage<Context>();
  const active = () => storage.getStore() ?? NOWHERE;
  knownBySpans(() => {
    const span = isOver() ? undefined : (active().getValue(SPAN) as Span | undefined);
    return span?.root && { unit: span.root.said, trace: span.trace, span: span.told, context: span.root.said };
  });
  const run = <Out>(context: Context, make: (...args: unknown[]) => Out, self?: unknown, ...args: unknown[]) => storage.run(context, () => make.apply(self, args));
  const startSpan = (name: string, options: Options = {}, context = active()) => {
    const above = options.root ? undefined : (context.getValue(SPAN) as Span | undefined);
    const one = above ? undefined : inside();
    if (!one || one.taken) return new Span(name, options, above, reading);
    one.taken = true;
    return new Span(name, options, above, reading, one);
  };
  const tracer = {
    startSpan,
    startActiveSpan(name: string, ...rest: unknown[]) {
      const make = rest.pop() as (span: Span) => unknown;
      const [options, context = active()] = rest as [Options?, Context?];
      const span = startSpan(name, options, context);
      return run(context.setValue(SPAN, span), () => make(span));
    },
  };
  const headerOf = (context: Context) => {
    const { traceId, spanId } = (context.getValue(SPAN) as Span | undefined)?.spanContext() ?? {};
    return traceId && `00-${traceId}-${spanId}-01`;
  };
  // A new one: from 1.10 on, nobody may write the version of the one that is there.
  all[API] = Object.assign({ ...all[API] }, {
    // An `@opentelemetry/api` takes no part in one that is older than itself, and every 1.x asks for what is here.
    version: "1.99.0",
    trace: { getTracer: () => tracer },
    context: { active, with: run, bind: <Of>(context: Context, target: Of) => (typeof target === "function" ? (((...args: unknown[]) => run(context, target as never, undefined, ...args)) as Of) : target), enable: () => {}, disable: () => {} },
    propagation: {
      inject(context: Context, carrier: unknown, { set }: Pick<Carrying, "set"> = PLAIN) {
        const header = headerOf(context);
        if (header) set(carrier, "traceparent", header);
      },
      extract(context: Context, carrier: unknown, { get }: Pick<Carrying, "get"> = PLAIN) {
        const [, traceId, spanId] = /^00-([\da-f]{32})-([\da-f]{16})-/.exec(String(get(carrier, "traceparent") ?? "")) ?? [];
        const asked = context.setValue(HOST, get(carrier, "host"));
        return traceId ? asked.setValue(SPAN, elsewhere(traceId, spanId!)) : asked;
      },
      fields: () => ["traceparent"],
    },
  });
  giveWay(() => console.warn("vigie: something else follows the requests of this app, and Vigie leaves them to it. The pages, their errors and their visits still arrive. To see the requests in both: https://vigie.chronicstone.dev/docs/start/beside"));
  // What it calls goes on with the trace. Next times its calls and leaves the header to others, and SvelteKit does neither.
  type Asked = { request: { method: string; headers: unknown; origin: unknown; path: string; addHeader(name: string, value: string): void }; response?: { statusCode: number }; error?: unknown };
  const calls = new WeakMap<object, Span>();
  const on = (name: string, hear: (said: Asked) => void) => builtin("node:diagnostics_channel")?.subscribe(`undici:request:${name}`, (said) => void (isOver() || hear(said as Asked)));
  on("create", ({ request }) => {
    const address = `${String(request.origin)}${request.path}`;
    const above = active();
    if (!headerOf(above) || String(request.headers).includes("traceparent") || address.startsWith(sender()?.url ?? "\n")) return;
    const call = reading.calls ? startSpan("fetch", { attributes: { "http.method": request.method, "http.url": address } }, above) : undefined;
    if (call) calls.set(request, call);
    if (joins(String(request.origin), (above.getValue(HOST) as string | undefined) ?? (above.getValue(SPAN) as Span | undefined)?.root?.one?.host)) request.addHeader("traceparent", headerOf(call ? above.setValue(SPAN, call) : above)!);
  });
  on("headers", ({ request, response }) => {
    const status = response?.statusCode ?? 0;
    calls.get(request)?.setAttribute("http.status_code", status).setStatus({ code: status > 499 ? 2 : 0 });
  });
  on("trailers", ({ request }) => calls.get(request)?.end());
  on("error", ({ request }) => calls.get(request)?.setStatus({ code: 2 }).end());
  return true;
}

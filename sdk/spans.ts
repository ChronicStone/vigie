/**
 * For an app that follows its requests already, with OpenTelemetry or with something built on it: one processor more, and
 * Vigie gets the same spans.
 *
 *     spanProcessors: [theirs, vigieSpans()]
 *     traceExporter: alsoToVigie(theirs)
 *
 * It needs no package of OpenTelemetry, so it fits the version that is there, and no part of Node, so it also runs at the
 * edge. A span may hold anything that the app gave: nothing that is done with it here ever throws into the app.
 */
import { drain, isRefusal } from "./drain.ts";
import { readEnv } from "./env.ts";
import { stacksInOwnFiles } from "./files.ts";
import { briefly, unseen, unsent } from "./quietly.ts";
import { refused, say } from "./say.ts";

type Time = readonly [seconds: number, nanos: number];
type Attributes = Record<string, unknown>;
type Around = { traceId: string; spanId: string; traceFlags?: number };
type Scope = { name: string; version?: string };
/** What every version of OpenTelemetry gives of a span that has ended. */
type Ended = {
  name: string; kind: number; spanContext(): Around; startTime: Time; endTime: Time; status: { code: number; message?: string };
  attributes: Attributes; events: readonly { name: string; time: Time; attributes?: Attributes }[]; links: readonly { context: Around; attributes?: Attributes }[];
  resource: { attributes: Attributes }; parentSpanContext?: Around; parentSpanId?: string; instrumentationScope?: Scope; instrumentationLibrary?: Scope;
};
export type SpansOptions = { /** Without it, `VIGIE_URL`, also from a `.env`. */ url?: string; /** Without it, `VIGIE_KEY`. */ key?: string };
export type VigieSpans = { onStart(): void; onEnd(span: Ended): void; forceFlush(): Promise<void>; shutdown(): Promise<void> };

const EVERY = 1_000;
const AT_ONCE = 512;
/** In memory, while Vigie does not answer. */
const MOST = 10_000;

function nanos([seconds, more]: Time) {
  const at = BigInt(seconds) * 1_000_000_000n + BigInt(Math.round(more));
  if (at < 0n) throw new RangeError("A span has a time before 1970");
  return String(at);
}
const valueOf = (value: unknown): object => {
  if (typeof value === "boolean") return { boolValue: value };
  // JSON has no word for what is no number.
  if (typeof value === "number" && Number.isFinite(value)) return Number.isSafeInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(valueOf) } };
  return { stringValue: String(value) };
};
const listOf = (attributes: Attributes = {}) => Object.entries(attributes).flatMap(([key, value]) => (value === undefined || value === null ? [] : [{ key, value: valueOf(value) }]));

function spanOf(span: Ended) {
  const { traceId, spanId } = span.spanContext();
  return {
    traceId, spanId, parentSpanId: span.parentSpanContext?.spanId ?? span.parentSpanId, name: span.name,
    // OTLP counts from one, where zero is not said.
    kind: span.kind + 1, startTimeUnixNano: nanos(span.startTime), endTimeUnixNano: nanos(span.endTime),
    attributes: listOf(span.attributes),
    events: span.events.map(({ name, time, attributes }) => ({ name, timeUnixNano: nanos(time), attributes: listOf(stacksInOwnFiles({ ...attributes })) })),
    links: span.links.map(({ context, attributes }) => ({ traceId: context.traceId, spanId: context.spanId, attributes: listOf(attributes) })),
    status: { code: span.status.code, message: span.status.message },
  };
}

/** Each by itself, so that one that cannot be written takes no other along. */
function written(spans: readonly Ended[]): string | undefined {
  const all = new Map<unknown, { resource: string; scopes: Map<unknown, { scope: string; spans: string[] }> }>();
  for (const span of spans) {
    try {
      const text = JSON.stringify(spanOf(span));
      const { resource, instrumentationScope: scope = span.instrumentationLibrary } = span;
      const of = all.get(resource) ?? { resource: JSON.stringify({ attributes: listOf(resource.attributes) }), scopes: new Map() };
      const within = of.scopes.get(scope) ?? { scope: JSON.stringify({ name: scope?.name, version: scope?.version }), spans: [] };
      within.spans.push(text);
      of.scopes.set(scope, within);
      all.set(resource, of);
    } catch (error) {
      unsent(error);
    }
  }
  if (!all.size) return undefined;
  const resources = [...all.values()].map(({ resource, scopes }) => `{"resource":${resource},"scopeSpans":[${[...scopes.values()].map(({ scope, spans: own }) => `{"scope":${scope},"spans":[${own.join()}]}`).join()}]}`);
  return `{"resourceSpans":[${resources.join()}]}`;
}

const NONE: VigieSpans = { onStart() {}, onEnd() {}, forceFlush: async () => {}, shutdown: async () => {} };
export function vigieSpans({ url, key }: SpansOptions = {}): VigieSpans {
  readEnv();
  const env = globalThis.process?.env ?? {};
  const [base, secret] = [(url ?? env.VIGIE_URL)?.replace(/\/$/, ""), key ?? env.VIGIE_KEY];
  if (!base) return NONE;
  const waiting: Ended[] = [];
  const size = { now: AT_ONCE, most: AT_ONCE };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = Promise.resolve();
  let isOver = false;
  const later = (after = EVERY) => {
    timer ??= setTimeout(() => ((timer = undefined), void flush()), after);
    timer.unref?.();
  };
  const headers = { "content-type": "application/json", ...(secret && { authorization: `Bearer ${secret}` }) };
  async function post(body: string) {
    const answer = await unseen(() => fetch(`${base}/otlp/v1/traces`, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) }));
    await answer.body?.cancel().catch(() => {});
    return answer;
  }
  async function send() {
    const stopped = await drain(waiting, { url: base!, write: written, post, size });
    waiting.splice(MOST);
    if (stopped === undefined) return void (waiting.length && later());
    if (!isRefusal(stopped)) {
      if (stopped === 404) say(`Vigie at ${base} answered 404. The requests of this app wait, and are sent again. If it goes on, look at VIGIE_URL.`);
      return later(10_000);
    }
    refused(base!, stopped);
    isOver = true;
    waiting.length = 0;
  }
  const flush = () => (sending = sending.then(send).catch(unsent));
  try {
    globalThis.process.once("beforeExit", () => void briefly(flush()));
  } catch {
    // At the edge, Next.js has a `process` with an `env`, and whatever else one asks of it throws.
  }
  return {
    onStart() {},
    onEnd(span) {
      try {
        if (isOver || !((span.spanContext().traceFlags ?? 1) & 1) || waiting.length >= MOST) return;
        waiting.push(span);
        later();
      } catch (error) {
        unsent(error);
      }
    },
    async forceFlush() {
      await briefly(flush());
    },
    async shutdown() {
      await briefly(flush());
      isOver = true;
    },
  };
}

type Exporter = { export(spans: Ended[], done: (result: never) => void): void; shutdown(): Promise<void>; forceFlush?(): Promise<void> };
/** For an app that says an exporter and no processor. What theirs does, and what it answers, is as before. */
export function alsoToVigie<Theirs>(theirs: Theirs, options?: SpansOptions): Theirs {
  const { export: send, shutdown } = (theirs ?? {}) as Partial<Exporter>;
  // Said for an exporter that is only there in production.
  if (!send || Object.isFrozen(theirs)) return theirs;
  const vigie = vigieSpans(options);
  return Object.assign(theirs as object, {
    export(spans: Ended[], done: (result: never) => void) {
      for (const span of spans) vigie.onEnd(span);
      send.call(theirs as never, spans, done);
    },
    shutdown: () => Promise.all([shutdown?.call(theirs as never), vigie.shutdown()]).then(() => {}),
  }) as Theirs;
}

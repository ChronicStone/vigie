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
import { fromEnv, readEnv } from "./env.ts";
import { atLast, enough } from "./leaving.ts";
import { type Ended, written } from "./otlp.ts";
import { briefly, unsent } from "./quietly.ts";
import { unseen } from "./unseen.ts";
import { refused, say } from "./say.ts";

export type SpansOptions = { /** Without it, `VIGIE_URL`, also from a `.env`. */ url?: string; /** Without it, `VIGIE_KEY`. */ key?: string };
export type VigieSpans = { onStart(): void; onEnd(span: Ended): void; forceFlush(): Promise<void>; shutdown(): Promise<void> };

/** By the names of OpenTelemetry. `maxQueueSize`: in memory, while Vigie does not answer. */
type Batch = { scheduledDelayMillis?: number; maxExportBatchSize?: number; maxQueueSize?: number; exportTimeoutMillis?: number; /** Hears of those that leave, just before. */ leaving?: (spans: readonly Ended[]) => void };

/** As a text, which is a sixth of what it takes in memory: what is kept while Vigie is away, whatever is in the spans. */
const MOST_AWAY = 4_000_000;
const NONE: VigieSpans = { onStart() {}, onEnd() {}, forceFlush: async () => {}, shutdown: async () => {} };
export function vigieSpans({ url, key }: SpansOptions = {}, { scheduledDelayMillis: every = 1_000, maxExportBatchSize: atOnce = 512, maxQueueSize: most = 10_000, exportTimeoutMillis: longest = 10_000, leaving = () => {} }: Batch = {}): VigieSpans {
  readEnv();
  const said = fromEnv();
  const [base, secret] = [(url ?? said.url)?.replace(/\/$/, ""), key ?? said.key];
  if (!base) return NONE;
  const waiting: Ended[] = [];
  let [ceiling, usual] = [most, 1_000];
  const size = { now: atOnce, most: atOnce };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = Promise.resolve();
  let [isOver, lost] = [false, 0];
  const later = (after = every) => {
    timer ??= setTimeout(() => ((timer = undefined), void flush()), after);
    timer.unref?.();
  };
  const headers = { "content-type": "application/json", ...(secret && { authorization: `Bearer ${secret}` }) };
  async function post(body: string) {
    const answer = await unseen(() => fetch(`${base}/otlp/v1/traces`, { method: "POST", headers, body, signal: enough(longest) }));
    await answer.body?.cancel().catch(() => {});
    return answer;
  }
  function write(spans: readonly Ended[]) {
    leaving(spans);
    const text = written(spans);
    // A few that are long say little of the others.
    if (text) usual += (text.length / spans.length - usual) * Math.min(1, spans.length / atOnce);
    return text;
  }
  async function send() {
    const stopped = await drain(waiting, { url: base!, write, post, size });
    ceiling = stopped === undefined ? most : Math.min(most, Math.ceil(MOST_AWAY / usual));
    lost += waiting.splice(ceiling).length;
    if (stopped === undefined && lost) {
      say(`${lost} steps of requests were lost: Vigie did not answer, or they came faster than they could leave.`);
      lost = 0;
    }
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
    globalThis.process.once("beforeExit", () => void atLast(flush));
  } catch {
    // At the edge, Next.js has a `process` with an `env`, and whatever else one asks of it throws.
  }
  return {
    onStart() {},
    onEnd(span) {
      try {
        if (isOver || !((span.spanContext().traceFlags ?? 1) & 1)) return;
        if (waiting.length >= ceiling) return void lost++;
        // Enough for one request: those that follow need not wait beside them.
        if (waiting.push(span) === atOnce) void flush();
        else later();
      } catch (error) {
        unsent(error);
      }
    },
    async forceFlush() {
      await briefly(flush());
    },
    async shutdown() {
      await atLast(flush);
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

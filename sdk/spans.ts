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
import { type Ended, type Text, together, writer } from "./otlp.ts";
import { briefly, unsent } from "./quietly.ts";
import { unseen } from "./unseen.ts";
import { refused, say } from "./say.ts";

export type SpansOptions = { /** Without it, `VIGIE_URL`, also from a `.env`. */ url?: string; /** Without it, `VIGIE_KEY`. */ key?: string };
export type VigieSpans = { onStart(): void; onEnd(span: Ended): void; forceFlush(): Promise<void>; shutdown(): Promise<void> };

/** By the names of OpenTelemetry. `maxQueueSize`: in memory, while Vigie does not answer. */
type Batch = { scheduledDelayMillis?: number; maxExportBatchSize?: number; maxQueueSize?: number; exportTimeoutMillis?: number; /** Hears of those that leave, just before. */ leaving?: (spans: readonly Ended[]) => void };

/** As a text, which is a sixth of what it takes in memory: what is kept while Vigie is away, whatever is in the spans. */
const MOST_AWAY = 4_000_000;
/** So many wait as they are, before they are written: a span is some fifty objects, and Node.js carries each that waits from one collection to the next. */
const AS_THEY_ARE = 32;
const [CLIENT, FAILED] = [2, 2];
/** What an app is may take it a moment to know, such as the id of its machine, and is known once somebody asks. */
type Resource = { asyncAttributesPending?: boolean; waitForAsyncAttributes?(): Promise<void> } | undefined;
const isPending = ({ resource }: Ended) => (resource as Resource)?.asyncAttributesPending === true;
/**
 * Nobody says more of it: a query or a command that went well. The app may still say things of a request until it leaves, a
 * call to a provider or to a database over HTTP is named and judged once its answer is read, and the words of what broke wait
 * for the answer of its request.
 */
function isDone(span: Ended): boolean {
  try {
    const { attributes: said } = span;
    if (span.kind !== CLIENT || (said["db.system.name"] ?? said["db.system"]) === undefined) return false;
    return (said["http.request.method"] ?? said["http.method"]) === undefined && span.status.code !== FAILED && !span.events.length && !isPending(span);
  } catch {
    // It has no such thing, and what is wrong with it is said when it is written.
    return false;
  }
}
const lettersOf = (those: readonly Text[]) => those.reduce((sum, { text }) => sum + text.length, 0);
const NONE: VigieSpans = { onStart() {}, onEnd() {}, forceFlush: async () => {}, shutdown: async () => {} };
export function vigieSpans({ url, key }: SpansOptions = {}, { scheduledDelayMillis: every = 1_000, maxExportBatchSize: atOnce = 512, maxQueueSize: most = 10_000, exportTimeoutMillis: longest = 10_000, leaving = () => {} }: Batch = {}): VigieSpans {
  readEnv();
  const said = fromEnv();
  const [base, secret] = [(url ?? said.url)?.replace(/\/$/, ""), key ?? said.key];
  if (!base) return NONE;
  const waiting: Text[] = [];
  const ended: Ended[] = [];
  /** Those that are written as they leave, and no sooner. */
  const last: Ended[] = [];
  const textOf = writer();
  /** The letters of what waits, and whether Vigie is away. */
  let [weight, isAway] = [0, false];
  const size = { now: atOnce, most: atOnce };
  const many = () => waiting.length + ended.length + last.length;
  let asked: Resource | undefined;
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
    // At once, and not when all that waited has left: there is room again for what ends meanwhile.
    if (answer.ok) isAway = false;
    return answer;
  }
  function write(spans: readonly Ended[]) {
    if (!spans.length) return;
    try {
      leaving(spans);
    } catch (error) {
      unsent(error);
    }
    for (const span of spans) {
      const one = textOf(span);
      if (!one) continue;
      // Longer than all that may wait: it would keep out what ends until the next try.
      if (isAway && one.text.length > MOST_AWAY) {
        lost++;
        continue;
      }
      waiting.push(one);
      weight += one.text.length;
    }
  }
  function writeEnded() {
    const those: Ended[] = [];
    for (const one of ended.splice(0)) (isDone(one) ? those : last).push(one);
    write(those);
    // As many as leave at once: the ones before them have had their time.
    if (last.length >= atOnce) write(last.splice(0));
  }
  async function send() {
    write([...ended.splice(0), ...last.splice(0)]);
    const stopped = await drain(waiting, { url: base!, write: (those) => ((weight -= lettersOf(those)), together(those)), post, size });
    isAway = stopped !== undefined;
    if (isAway) {
      let room = MOST_AWAY;
      const all = waiting.splice(0);
      // The first that waited stay, and one that is too long by itself takes the place of no other.
      for (const one of all) if (waiting.length < most && one.text.length <= room) room -= (waiting.push(one), one.text.length);
      lost += all.length - waiting.length;
    }
    weight = lettersOf(waiting);
    if (stopped === undefined && lost) {
      say(`${lost} steps of requests were lost: Vigie did not answer, or they came faster than they could leave.`);
      lost = 0;
    }
    if (stopped === undefined) return void (many() && later());
    if (!isRefusal(stopped)) {
      if (stopped === 404) say(`Vigie at ${base} answered 404. The requests of this app wait, and are sent again. If it goes on, look at VIGIE_URL.`);
      return later(10_000);
    }
    refused(base!, stopped);
    isOver = true;
    waiting.length = ended.length = last.length = 0;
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
        if (many() >= most || (isAway && weight >= MOST_AWAY)) return void lost++;
        if (asked !== span.resource && isPending(span)) Promise.resolve((asked = span.resource as Resource)?.waitForAsyncAttributes?.()).catch(unsent);
        // Before this one is with them: a processor that comes after us may still take something out of it.
        if (ended.length >= AS_THEY_ARE) writeEnded();
        ended.push(span);
        // Enough for one request: those that follow need not wait beside them.
        if (many() === atOnce) void flush();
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

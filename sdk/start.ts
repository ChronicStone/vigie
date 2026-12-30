/** Connects a process that has no framework: a page, a worker, a script. The adapters of Adonis and Nest connect theirs. */
import { openMetrics } from "./metrics.ts";
import { ambient, type Ambient, connect, inDevelopment, quietly, refused, say, shared, type Told, VERSION, type Wire, within } from "./runtime.ts";
import { after, atEnd, begin, enough, linesTo, unseen } from "#following";
import { type Before, type VigieOptions } from "./options.ts";
import { type MeaningJson, type MeaningsJson, type ToldByJson, type ToldJson } from "./json/index.ts";
import { drain, isRefusal } from "./drain.ts";
import { ending } from "./ended.ts";
import { fitting, KEPT, listed, weigh } from "./parts.ts";
import { type Fields, meaningOf } from "./schema.ts";

/** On a server, the same as every other way to start. In a page, `url` is a path of your own site that leads to Vigie, such as "/vigie", and `key` a public one, or none behind that path. */
export type StartOptions = VigieOptions & Before & {
  /** Who is there. Read each time something is sent. */
  user?: string | (() => string | undefined);
  /** Asked before each sending. While it says no, what happened waits in memory, the last 200. */
  consent?: () => boolean;
};
export type Started = { /** Sends what waits, now: before a function that freezes, or in a script. */ flush(): Promise<void>; stop(): void };

const inPage = typeof document !== "undefined";
const id = (length: number) => Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join("");
/** The trace of the request that served this page. */
const served = () => !inPage ? undefined : (performance.getEntriesByType("navigation") as PerformanceNavigationTiming[])[0]?.serverTiming?.find(({ name }) => name === "traceparent")?.description.split("-")[1] ?? document.querySelector<HTMLMetaElement>('meta[name="traceparent"]')?.content.split("-")[1];
const EVERY = 2_000;
const AT_ONCE = 1_000;

export function start(options: StartOptions): Started {
  // The Vite plugin is there already: it sends for everybody, and nothing twice.
  if (inPage && shared().runtime) return { flush: async () => {}, stop() {} };
  // A preload has started this process already, and what is said here is added to it.
  return begin(options, true) ?? open(options);
}
export const isConnected = () => Boolean(shared().runtime);
export type Put = (told: Told, fields: Wire, time: number, around: Ambient) => void;
/**
 * One of your events as it is sent: what you gave, what it is, and what it happened in. The run is `run.…` and not `task.…`,
 * which would make it one more run of that job.
 */
export const eventOf = ({ id, is }: Told, fields: Wire, { trace, span, cause, root, user, request, run }: Ambient): Wire => ({
  ...fields,
  operation: id,
  "vigie.is": is,
  trace_id: trace,
  span_id: span,
  "cause.trace_id": cause,
  "cause.root_id": root,
  "user.id": user,
  "request.id": request,
  ...(run && { "run.kind": run.kind, "run.id": run.id, "run.attempt": run.attempt, "run.queue": run.queue }),
});
/**
 * `put`: how an event leaves, for an adapter whose app already sends its own. Without an address, only that is left: nothing
 * is counted and nothing is declared. `wait`: how the next sending is waited for, where a timer may not be kept.
 */
export function open({ service, url, key, release, environment, user, consent = () => true }: StartOptions, put?: Put, wait: (then: () => void, ms: number) => unknown = after): Started & { send(): Promise<void> } {
  const most = inPage ? 200 : 10_000;
  const resource = { "service.name": service, "service.version": release, "deployment.environment.name": environment };
  const metrics = openMetrics(resource);
  const trace = served() ?? id(32);
  const told = new Set<Told>();
  const waiting: Wire[] = [];
  let lost = 0;
  let timer: unknown;
  const later = (time = EVERY) => { timer ??= wait(() => { timer = undefined; void flush(); }, time); };
  const at = (path: string) => `${url!.replace(/\/$/, "")}/v1/${path}${inPage && key ? `?key=${encodeURIComponent(key)}` : ""}`;
  const post = async (path: string, body: unknown) => said(path, JSON.stringify(body));
  /** The answer is read to its end, though it says nothing: until then a browser counts what was sent among what it still keeps. The status came before it: an answer that breaks after a 200 was taken, and is not sent again. */
  const said = async (path: string, body: string) => {
    const answer = await unseen(() => fetch(at(path), { method: "POST", body, keepalive: inPage && weigh(body) < KEPT, headers: inPage || !key ? {} : { authorization: `Bearer ${key}` }, signal: enough(10_000) }));
    await answer.text().catch(() => {});
    return answer;
  };

  const keep = (event: Wire, time: number) => {
    if (waiting.push({ time, service, release, environment, ...event }) === most / 2) void flush();
    if (waiting.length <= most) return;
    waiting.shift();
    lost++;
  };
  const leaves: Put = put ?? ((told, fields, time, around) => keep(eventOf(told, fields, { ...around, trace: around.trace ?? (inPage ? trace : undefined), user: around.user ?? (typeof user === "function" ? user() : user) }), time));
  const leave: Put = (told, fields, time, around) => {
    leaves(told, fields, time, around);
    later();
  };
  /** What this process can say, as far as it has read. Only from a server: a key that anyone can read declares nothing. */
  async function definitions() {
    const fresh = [...shared().definitions.values()].filter((one) => !inPage && !told.has(one));
    for (const one of fresh) told.add(one);
    if (!fresh.length) return;
    const around = Object.assign({}, ...[...shared().around.values()].map(meanings)) as MeaningsJson;
    const { status } = await post("definitions", { service, release, definitions: fresh.map(toldJson), around } satisfies ToldByJson).catch(() => ({ status: 500 }));
    // Said again at the next sending when Vigie was not there to hear it.
    if (status > 499) for (const one of fresh) told.delete(one);
  }
  let sending = Promise.resolve();
  const failed = (error: unknown) => quietly(() => { throw error; });
  // Whatever goes wrong in one of them, the next one is sent.
  const flush = () => (sending = sending.then(send).catch(failed));
  const size = { now: AT_ONCE, most: AT_ONCE };
  async function send() {
    if (!url) return void metrics.take();
    if (!consent()) return later();
    // Counts that do not arrive are not sent again: twice would be worse than never.
    const counts = Promise.all([definitions(), ...metrics.take().map((counted) => post("metrics", counted).catch(() => {}))]).catch(failed);
    // Nothing waits: nothing is asked of Vigie.
    const how = { url, write: (those: readonly Wire[]) => listed(those, failed), post: (body: string) => said("events", body), size, inPage };
    const stopped = (await drain(waiting, how)) ?? (await lines?.send(how));
    if (stopped === undefined) {
      if (lost) say(`${lost} events were lost while Vigie did not answer.`);
      lost = 0;
      if (waiting.length) later();
    } else {
      if (!inPage && isRefusal(stopped)) refused(url, stopped);
      else say(`Vigie does not answer at ${url}. The last ${most} events wait.${stopped ? ` It answered ${stopped}.` : ""}`);
      waiting.splice(0, waiting.length - most);
      later(10_000);
    }
    await counts;
  }

  const lines = linesTo?.(url, resource, later, flush, waiting, key);
  const stop = connect({
    version: VERSION,
    side: inPage ? "client" : "server",
    url,
    emit: (told, fields, _, time) => leave(told, fields, time, ambient()),
    record: (event, time) => { keep(event, time); later(); },
    measure: (told, fields) => { metrics.measure(told, fields); later(); },
    begin(told, _, time) {
      const outer = ambient();
      const mine: Ambient = { ...outer, trace: outer.trace ?? (inPage ? trace : id(32)), span: id(16) };
      const steps: Wire[] = [];
      const began = performance.now();
      const since = (from: number) => Math.round(performance.now() - from);
      return {
        within: (work) => within(mine, work),
        step(name, work) {
          const from = performance.now();
          const step: Wire = { name, at: since(began) };
          steps.push(step);
          const over = () => (step.ms = since(from));
          return within({ ...ambient(), span: id(16) }, () => ending(work, work, over, () => { step.failed = true; over(); }));
        },
        end: (fields, error) => leave(told, { durationMs: since(began), outcome: error ? "failed" : "succeeded", ...(error && { level: "error", error: error.is instanceof Error ? { name: error.is.name, message: error.is.message, stack: error.is.stack } : { message: String(error.is) } }), ...fields, ...(steps.length && { steps }) }, time, mine),
      };
    },
  });
  /** The page may never come back, and only a beacon outlives it. */
  const last = () => {
    if (!consent()) return;
    for (const counted of metrics.take()) navigator.sendBeacon(at("metrics"), JSON.stringify(counted));
    while (waiting.length) {
      const { many } = fitting(waiting);
      const those = listed(waiting.slice(0, many));
      // A browser that has no more room for them keeps none, and they may leave yet if the page comes back.
      if (those && !navigator.sendBeacon(at("events"), those)) return;
      waiting.splice(0, many);
    }
  };
  if (inPage) {
    addEventListener("visibilitychange", () => document.visibilityState === "hidden" && last());
    addEventListener("pagehide", last);
  }
  else {
    atEnd(flush);
    later(inDevelopment() ? 200 : EVERY);
  }
  return { flush, stop, send };
}

/**
 * What fields mean, as data. How a value is turned into the unit of Vigie stays here: it is done before it is sent. Which
 * values are bad is of the look of an event, with its title and its columns: `vigie apply` says it, and no page carries it.
 */
export const meanings = (fields: Fields): MeaningsJson =>
  Object.fromEntries(Object.entries(fields).map(([name, schema]) => {
    const { given: _, times: __, cents: ___, bad: ____, ...meaning } = meaningOf(schema);
    return [name, meaning as MeaningJson];
  }));
/** A definition as data. */
export const toldJson = ({ client, fields, at: _, ...told }: Told): ToldJson => ({ ...told, ...(client && { client }), fields: meanings(fields) });

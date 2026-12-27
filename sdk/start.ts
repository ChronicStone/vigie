/** Connects a process that has no framework: a page, a worker, a script. The adapters of Adonis and Nest connect theirs. */
import { openMetrics } from "./metrics.ts";
import { ambient, type Ambient, connect, inDevelopment, quietly, refused, say, shared, type Told, VERSION, type Wire, within } from "./runtime.ts";
import { type MeaningJson, type MeaningsJson, type ToldByJson, type ToldJson } from "./json/index.ts";
import { drain, isRefusal } from "./drain.ts";
import { fitting, KEPT, listed, weigh } from "./parts.ts";
import { unseen } from "./quietly.ts";
import { type Fields, meaningOf } from "./schema.ts";

export type StartOptions = {
  /** What this process is called: "api", "worker", "web". */
  service: string;
  /** Where Vigie is. In a page, a path of your own site, such as "/vigie", that leads to it. */
  url: string;
  /** On a server, a key that sends. In a page, a public one, or none behind a path of your own site. */
  key?: string;
  release?: string;
  environment?: string;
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
  return open(options);
}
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
 * is counted and nothing is declared.
 */
export function open({ service, url, key, release, environment, user, consent = () => true }: Omit<StartOptions, "url"> & { url?: string }, put?: Put): Started {
  const most = inPage ? 200 : 10_000;
  const resource = { "service.name": service, "service.version": release, "deployment.environment.name": environment };
  const metrics = openMetrics(resource);
  const trace = served() ?? id(32);
  const told = new Set<Told>();
  const waiting: Wire[] = [];
  let lost = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (time = EVERY) => { timer ??= setTimeout(() => { timer = undefined; void flush(); }, time); if (!inPage) (timer as { unref?: () => void }).unref?.(); };
  const at = (path: string) => `${url!.replace(/\/$/, "")}/v1/${path}${inPage && key ? `?key=${encodeURIComponent(key)}` : ""}`;
  const post = (path: string, body: unknown) => said(path, JSON.stringify(body));
  /** The answer is read to its end, though it says nothing: until then a browser counts what was sent among what it still keeps. The status came before it: an answer that breaks after a 200 was taken, and is not sent again. */
  const said = async (path: string, body: string) => {
    const answer = await unseen(() => fetch(at(path), { method: "POST", body, keepalive: inPage && weigh(body) < KEPT, headers: inPage || !key ? {} : { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) }));
    await answer.text().catch(() => {});
    return answer;
  };

  const leaves: Put = put ?? ((told, fields, time, around) => {
    const of = { ...around, trace: around.trace ?? (inPage ? trace : undefined), user: around.user ?? (typeof user === "function" ? user() : user) };
    const many = waiting.push({ time, service, release, environment, ...eventOf(told, fields, of) });
    if (many <= most) return;
    waiting.shift();
    lost++;
  });
  const leave: Put = (told, fields, time, around) => {
    leaves(told, fields, time, around);
    later();
  };
  /** What this process can say, as far as it has read. Only from a server: a key that anyone can read declares nothing. */
  function definitions() {
    const fresh = [...shared().definitions.values()].filter((one) => !inPage && !told.has(one));
    for (const one of fresh) told.add(one);
    if (!fresh.length) return undefined;
    const around = Object.assign({}, ...[...shared().around.values()].map(meanings)) as MeaningsJson;
    // Said again at the next sending when Vigie was not there to hear it.
    const again = () => fresh.forEach((one) => told.delete(one));
    return post("definitions", { service, release, definitions: fresh.map(toldJson), around } satisfies ToldByJson).then(({ status }) => void (status >= 500 && again()), again);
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
    const counts = Promise.all([definitions, () => Promise.all(metrics.take().map((counted) => post("metrics", counted)))].map(async (send) => send())).catch(() => {});
    if (waiting.length) {
      const stopped = await drain(waiting, { url, write: (those) => listed(those, failed), post: (body) => said("events", body), size, inPage });
      if (stopped === undefined) {
        if (lost) say(`${lost} events were lost while Vigie did not answer.`);
        lost = 0;
        if (waiting.length) later();
      } else {
        if (isRefusal(stopped) && !inPage) refused(url, stopped);
        else say(`Vigie does not answer at ${url}. The last ${most} events wait.${stopped ? ` It answered ${stopped}.` : ""}`);
        waiting.splice(0, waiting.length - most);
        later(10_000);
      }
    }
    await counts;
  }

  const stop = connect({
    version: VERSION,
    side: inPage ? "client" : "server",
    emit: (told, fields, _, time) => leave(told, fields, time, ambient()),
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
          const [from, step] = [performance.now(), { name, at: since(began) } as Wire];
          steps.push(step);
          const over = () => (step.ms = since(from));
          return within({ ...ambient(), span: id(16) }, () => { let result: any; try { result = work(); } catch (error) { over(); step.failed = true; throw error; } return typeof result?.then === "function" ? result.then((value: unknown) => (over(), value), (error: unknown) => { over(); step.failed = true; throw error; }) : (over(), result); });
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
  // A script that is done says what it still holds before it ends.
  else {
    (globalThis as { process?: { once?(event: string, run: () => void): void } }).process?.once?.("beforeExit", () => void flush());
    later(inDevelopment() ? 200 : EVERY);
  }
  return { flush, stop };
}

/** What fields mean, as data. How a value is turned into the unit of Vigie stays here: it is done before it is sent. */
export const meanings = (fields: Fields): MeaningsJson =>
  Object.fromEntries(Object.entries(fields).map(([name, schema]) => {
    const { given: _, times: __, cents: ___, ...meaning } = meaningOf(schema);
    return [name, meaning as MeaningJson];
  }));
/** A definition as data. */
export const toldJson = ({ client, fields, at: _, ...told }: Told): ToldJson => ({ ...told, ...(client && { client }), fields: meanings(fields) });

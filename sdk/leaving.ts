/**
 * The end of a process. A host asks for it with `SIGTERM`, and the work that the app has in hand goes on after it.
 *
 * `process.exit` ends at once, as Node says, and is never replaced. So once an app was told to stop, what it says leaves as it
 * is said, and not a second later. And an app never waits more than two seconds in all for a Vigie that is away, whatever is
 * left to send and however many things send it: they share one count of what may still be waited, and nothing tries again.
 */
import { briefly, unsent } from "./quietly.ts";
import { say } from "./say.ts";
import { givesViews } from "./view.ts";

/** Docker gives an app 10 seconds to stop. What Vigie takes of them, the app does not have to close what is its own. */
const LAST_MS = 2_000;
/** Of those, for what leaves while the app still closes: it may be over before the answer is there. */
const CLOSING_MS = 1_000;
/** How often what was said meanwhile leaves. */
const EVERY = 5;
const AWAY = "Vigie did not answer, and the app is leaving.";

type End = {
  /** What may still be waited. */
  left: number;
  /** This is the last time that anything is sent. */
  isLast: boolean;
  /** Vigie did not answer in time. What was cut would go on with the next thing it has to send, and an app that has closed would never end. */
  isShut: boolean;
  /** A worker of Cloudflare lives for one request, and its host ends it: it has no timer of ours, and nothing to wait for. */
  hasNoTimers?: boolean;
  /** What is still open, and is ended by it. */
  stops: Set<() => void>;
  /** What waits before it tries again: now, or never. */
  wakes: Set<() => void>;
};
/** One for the process, whatever number of copies of this package it has. */
const one = <Of>(name: string, make: () => Of) => ((globalThis as unknown as Record<symbol, Of>)[Symbol.for(`vigie@1.${name}`)] ??= make());
const end = () => one("end", (): End => ({ left: LAST_MS, isLast: false, isShut: false, stops: new Set(), wakes: new Set() }));
/** All that this process may still have to send, for a server that ends it by itself: `@vigiejs/web` asks each one before. */
export const waits = () => one("waits", () => new Set<() => Promise<unknown>>());

/** What listens to `SIGTERM` for us, here and in `@vigiejs/web`, and is not the app. */
const ours = () => one("listens", () => new Set<Function>());

export const withoutTimers = () => void (end().hasNoTimers = true);
export const hasTimers = () => !end().hasNoTimers;

type Held = { [name: symbol]: (() => Promise<unknown>) | undefined };
const LEAVES = Symbol.for("vigie@1.leaves");
/**
 * Once an app was told to stop, it may end as soon as its last run is over: Next.js does within a millisecond of its last
 * answer. So a run is over when Vigie has what it said, a few milliseconds later. Only once Vigie has answered since then:
 * before, and while it is away, nobody waits for anything.
 */
export const arrived = async (): Promise<void> => {
  const send = (globalThis as Held)[LEAVES];
  if (send) await briefly(send(), RUN_MS);
};
/** How much later a run may be over. */
const RUN_MS = 500;

/** What is only waited for by us never keeps a process alive. */
export function after(then: () => void, ms: number): unknown {
  const timer = setTimeout(then, ms) as { unref?: () => void } | undefined;
  timer?.unref?.();
  return timer;
}
/** A script that is done says what it still holds before it ends. */
export function atEnd(flush: () => Promise<unknown>): void {
  process.once?.("beforeExit", () => void flush());
  waits().add(flush);
}

const all = (those: Set<() => void>) => [...those].forEach((then) => then());
const cut = () => {
  end().isShut = true;
  all(end().stops);
};
/** Nothing is opened any more, or not now. */
const isOver = () => end().isShut || end().left <= 0;

/** For one request to Vigie: as long as this at most, and no longer than the app has. An open one keeps a process running. */
export function enough(ms: number): AbortSignal {
  if (end().hasNoTimers) return AbortSignal.timeout(ms);
  const [{ stops }, controller] = [end(), new AbortController()];
  const stop = () => {
    clearTimeout(timer as never);
    stops.delete(stop);
    controller.abort();
  };
  const timer = after(stop, ms);
  stops.add(stop);
  if (isOver()) stop();
  return controller.signal;
}
/** Before another try. False: there is none. An app that leaves meanwhile has one last try now. */
export function pause(ms: number): Promise<boolean> {
  const { isLast, stops, wakes } = end();
  if (isLast) return Promise.resolve(false);
  return new Promise((resolve) => {
    const over = (isAgain: boolean) => {
      clearTimeout(timer as never);
      stops.delete(stop);
      wakes.delete(wake);
      resolve(isAgain);
    };
    const [stop, wake] = [() => over(false), () => over(true)];
    const timer = after(wake, ms);
    stops.add(stop);
    wakes.add(wake);
  });
}

/** Sends what is left, for the last time. All that call this share the same two seconds. Says whether it was over in time. */
export async function atLast(send: () => Promise<unknown> | undefined, most = LAST_MS): Promise<boolean> {
  const now = end();
  now.isLast = true;
  all(now.wakes);
  const [from, ms] = [performance.now(), Math.min(most, Math.max(0, now.left))];
  const isSent = await briefly(send(), ms);
  now.left = isSent || ms < now.left ? now.left - (performance.now() - from) : 0;
  if (now.left <= 0) cut();
  return isSent;
}

type Answer = { status: string; error?: Error };
type Asked = { destroy(error: Error): unknown; once(event: "close", then: () => void): unknown };
type Transport = {
  send(data: unknown, ms: number): Promise<Answer>;
  retry?(data: unknown, ms: number, wait: number): Promise<Answer>;
  _transport?: Transport;
  _parameters?: { url?: string };
  _loadUtils?(): Promise<{ request(...of: unknown[]): Asked }>;
};
type Result = { code: number; error?: Error & { code?: unknown } };
/** What is no answer of a Vigie that is away, restarts or has another key: those are said where our own events leave. */
const isOdd = ({ error }: Result) => error instanceof TypeError || error instanceof RangeError || (typeof error?.code === "number" && error.code < 500 && ![401, 403, 404, 408, 425, 429].includes(error.code));
/** OpenTelemetry tells what goes wrong to nobody, unless the app asked it to. It cost an app all of its metrics, without a word. */
function saysWhatFails(exporter: object): void {
  const told = exporter as { export?(all: unknown, done: (result: Result) => void): void };
  const give = told.export;
  if (give) told.export = function (all, done) {
    const what = "What OpenTelemetry measured or followed could not be sent";
    try {
      give.call(this, all, (result) => {
        if (typeof result?.error?.code === "number" && isOdd(result)) say(`${what}: Vigie answered ${result.error.code}.`);
        else if (result?.error && isOdd(result)) unsent(result.error, what);
        done(result);
      });
    } catch (error) {
      unsent(error, what);
      done({ code: 1, error: error as Error });
    }
  };
}
/** An exporter of OpenTelemetry that sends to Vigie, held to the same. */
export function inTime<Of extends object>(exporter: Of, url: string): Of {
  allInTime(exporter, url);
  return exporter;
}
/**
 * OpenTelemetry tries again for ten seconds, and has no word to stop it. `held` is an exporter of it, or what holds several.
 * Those of somebody else are left alone. False: none is for Vigie, or this version keeps them elsewhere, and all is as it does it.
 */
export function allInTime(held: object, url: string, deep = 6, seen = new Set<object>()): boolean {
  if (seen.has(held)) return false;
  seen.add(held);
  const transport = (held as { _delegate?: { _transport?: Transport } })._delegate?._transport;
  if (!transport) return deep > 0 && Object.values(held).filter((one) => typeof one === "object" && one !== null && allInTime(one, url, deep - 1, seen)).length > 0;
  const { _transport: inner = transport } = transport;
  if (!inner._parameters?.url?.startsWith(url)) return false;
  givesViews(held);
  saysWhatFails(held);
  const { send } = transport;
  // What did not arrive at the end is lost, and an app that closed well does not fail for it: Adonis would, with an exit code of 1.
  transport.send = async function (data, ms) {
    const answer = await send.call(this, data, ms);
    return end().isLast ? { status: "success" } : answer;
  };
  // An error without a code is one that it does not try again after.
  transport.retry = async (data, ms, wait) => ((await pause(wait)) ? inner.send(data, ms) : { status: "failure", error: new Error(AWAY) });
  const load = inner._loadUtils;
  if (load) inner._loadUtils = async function () {
    const loaded = await load.call(this);
    return {
      ...loaded,
      request(...of) {
        const asked = loaded.request(...of);
        const { stops } = end();
        const stop = () => void asked.destroy(new Error(AWAY));
        stops.add(stop);
        asked.once("close", () => stops.delete(stop));
        if (isOver()) stop();
        return asked;
      },
    };
  };
  return true;
}

type App = Pick<NodeJS.Process, "pid"> & {
  listeners(event: "SIGTERM"): Function[];
  on(event: "SIGTERM", run: () => void): unknown;
  once(event: "beforeExit", run: () => void): unknown;
  off(event: "SIGTERM", run: () => void): unknown;
  kill(pid: number, signal: string): unknown;
  exit(): unknown;
};
type Leaving = {
  /** Sends what waits, and goes on. */
  flush: () => Promise<unknown>;
  /** The last time: nothing is followed after it. */
  shutdown: () => Promise<unknown>;
  /** Who else listens to `SIGTERM`, and is not the app. */
  others?: () => number;
};

/** The app closes by itself, and may end at any moment: what it says leaves at once. Gives what ends that. */
function sendAsItComes(flush: () => Promise<unknown>): () => void {
  const now = end();
  now.left = Math.min(now.left, LAST_MS - CLOSING_MS);
  let [isSending, isAway] = [false, false];
  const held = globalThis as Held;
  const timer = setInterval(send, EVERY);
  timer.unref();
  async function send() {
    if (isSending) return;
    isSending = true;
    now.isShut = false;
    isAway = !(await briefly(flush(), CLOSING_MS));
    if (isAway) {
      held[LEAVES] = undefined;
      cut();
      // Nothing is open now, so an app that has closed ends here.
      await new Promise<void>((resolve) => void after(resolve, CLOSING_MS));
    }
    // `@vigiejs/web` sends all that this has, and more.
    else held[LEAVES] ??= flush;
    isSending = isAway = false;
  }
  void send();
  return () => {
    clearInterval(timer);
    if (isAway) now.left = 0;
  };
}

/**
 * An app may have evlog, which listens too once it has something to send, and leaves the end of the app to whoever else
 * listens. Taken for the app, each would wait for the other and the app would never end.
 */
const evlogListens = () => ((globalThis as unknown as Record<symbol, { installed?: boolean } | undefined>)[Symbol.for("evlog.drains.v2")]?.installed ? 1 : 0);

/**
 * Listening cancels Node's own exit, so `SIGTERM` is sent again, unless the app listens too. Then it closes by itself, and
 * ends its work first: what it still says is sent as it comes. Nest sends it to itself once it has closed.
 */
export function sendBeforeLeaving({ flush, shutdown, others = evlogListens }: Leaving, app: App = process): void {
  let stopSending: (() => void) | undefined;
  function last() {
    stopSending?.();
    // A line with an error waits for the answer of its request. What ends the traces lets it go, and the SDK has it then.
    const said = () => Promise.all([...waits()].map((flush) => flush()));
    return atLast(() => shutdown().catch((error: unknown) => unsent(error, "What OpenTelemetry still had could not be sent")).then(said));
  }
  const told = () => {
    // Told again while it closes, it hears that by itself.
    if (app.listeners("SIGTERM").filter((each) => !ours().has(each)).length > others()) return void (stopSending ??= sendAsItComes(flush));
    void last().then(() => (app.off("SIGTERM", told), app.kill(app.pid, "SIGTERM")));
  };
  ours().add(told);
  app.on("SIGTERM", told);
  app.once("beforeExit", () => void last().then((isOver) => isOver || app.exit()));
}

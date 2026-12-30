import { around, type Fields } from "./around.ts";
import { makePublic, words } from "../known.ts";
import { type PageOptions } from "../page/options.ts";
import { lastWords } from "./last-words.ts";
import { isNear } from "./near.ts";
import { leftOut } from "./runtime.ts";

export { type Fields } from "./around.ts";

/** In memory. A server that says more than this between two tries has lost its Vigie, and serves pages first. */
const MOST = 5_000;
const AT_ONCE = 500;
const EVERY = 1_000;
const LONGEST = 30_000;
/** The caller has gone, and the app may work on for as long as it likes. */
const HELD = 20_000;
/** Vigie takes 16 MB in one request. In characters: one may weigh three bytes. */
const LARGEST = 5_000_000;

/** One for the process, whatever number of files the build put this in. */
const OPEN = Symbol.for("vigie.server");
type Sender = { url: string; /** For the SDK, when the app has it and never starts it: what it says goes the same way, of the same app and in the same request. */ key?: string; about?: Fields; around?: typeof around; /** Other sites whose calls carry the trace. */ origins?: string[]; send: (fields: Fields) => void; /** What is over, once all that listen to its end have heard: the logger of the app often says then all it knows of a request. */ soon?: (tell: () => void) => void; /** What its caller did not wait for: it is said when the app is done with it, by what this gives. */ hold?: (tell: () => void) => () => void; flush: (isLast?: boolean) => Promise<void>; /** The last time, nobody took it. */ isAway?: () => boolean; /** For a server that ends its process as soon as it is told to stop: what waits then leaves all the same. */ endsAtOnce?: () => void };
const all = globalThis as { [OPEN]?: Sender };

/** The address and the key are read when the server runs: one build may be in many places, and a key is in no file. */
export function open({ url: built, service, release, environment, build, origins, addresses, words: said }: PageOptions) {
  said?.forEach((word) => words.add(word));
  if (addresses === "public") makePublic();
  if (all[OPEN]) return;
  const { env } = process;
  const url = (env.VIGIE_URL ?? built)?.replace(/\/$/, "");
  if (!url) return;
  // The ten calls that a stack keeps by itself may all be of a database client, and none of the app.
  if (Error.stackTraceLimit === 10) Error.stackTraceLimit = 30;
  const about = { service: env.VIGIE_SERVICE ?? service, release: env.VIGIE_RELEASE ?? env.APP_VERSION ?? release, environment: env.VIGIE_ENVIRONMENT ?? environment, build };
  // Before anything of the app puts its own in its place.
  const ask = globalThis.fetch;
  let waiting: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = EVERY;
  let atOnce = AT_ONCE;
  let closed = false;
  let warned = false;

  const later = () => {
    keepOpen();
    timer ??= setTimeout(() => void flush(), wait);
    timer.unref?.();
  };
  const leaving = new Set<() => void>();
  const held = new Set<() => void>();
  const leaveNow = () => {
    for (const tell of leaving) tell();
    leaving.clear();
  };
  const allOfIt = () => {
    for (const tell of held) tell();
    leaveNow();
  };
  let keepOpen = () => {};
  async function flush(isLast = false) {
    if (isLast) allOfIt();
    else leaveNow();
    clearTimeout(timer);
    timer = undefined;
    if (!waiting.length || closed) return;
    let many = 0;
    for (let size = 0; many < Math.min(atOnce, waiting.length); many++) if ((size += waiting[many]!.length) > LARGEST && many) break;
    const those = waiting.splice(0, many);
    let status = 0;
    try {
      const answer = await ask(`${url}/v1/events`, { method: "POST", headers: { "content-type": "application/x-ndjson", ...(env.VIGIE_KEY && { authorization: `Bearer ${env.VIGIE_KEY}` }) }, body: those.join("\n"), signal: AbortSignal.timeout(10_000) });
      ({ status } = answer);
      await answer.body?.cancel();
    } catch {}
    if (status === 401 || status === 403) closed = true;
    const isTooMuch = status === 413 && those.length > 1;
    // A proxy answers 404 while Vigie restarts. None of these is about what was sent.
    const passes = !status || [404, 408, 425, 429].includes(status) || status > 499;
    if (passes || isTooMuch) waiting = [...those, ...waiting].slice(0, MOST);
    if (isTooMuch) atOnce = Math.ceil(those.length / 2);
    else if (status === 200) atOnce = Math.min(AT_ONCE, atOnce * 2);
    wait = passes ? Math.min(LONGEST, wait * 2) : EVERY;
    if (status !== 200 && !isTooMuch && !warned) {
      warned = true;
      console.warn(`vigie: ${url} ${status ? `answered ${status}` : "does not answer"}${closed ? ". Set VIGIE_KEY to a key for servers" : ""}.`);
    }
    if (waiting.length) later();
  }
  all[OPEN] = {
    url,
    key: env.VIGIE_KEY || undefined,
    about,
    around,
    origins,
    flush,
    soon(tell) {
      if (typeof setImmediate === "undefined") return tell();
      if (!leaving.size) setImmediate(leaveNow);
      leaving.add(tell);
    },
    hold(tell) {
      const now = () => {
        clearTimeout(most);
        if (held.delete(now)) tell();
      };
      const most = setTimeout(now, HELD);
      most.unref?.();
      held.add(now);
      return () => soon(now);
    },
    isAway: () => wait > EVERY,
    endsAtOnce: () => void (keepOpen = lastWords({ url, key: env.VIGIE_KEY, take: () => (allOfIt(), closed ? [] : waiting.splice(0)) })),
    send(fields) {
      if (closed || waiting.length >= MOST) return;
      try {
        waiting.push(JSON.stringify({ ...about, ...fields }));
        later();
      } catch (error) {
        // What JSON has no word for, such as a bigint. It is not said, and the request goes on.
        leftOut(error);
      }
    },
  };
  process.once?.("beforeExit", () => void flush(true));
}

export const sender = () => all[OPEN];
export function soon(tell: () => void) {
  const { soon: later } = { ...sender() };
  if (later) later(tell);
  else tell();
}
/** Docker gives an app ten seconds to stop, and what is its own comes first. */
const LAST = 2_000;
/** All that waits, of this package and of the SDK of the app, for a server that ends its process by itself. False: Vigie is away. */
export async function sendAll() {
  const others = (globalThis as { [name: symbol]: Set<() => Promise<unknown>> | undefined })[Symbol.for("vigie@1.waits")] ?? [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<false>((resolve) => (timer = setTimeout(resolve, LAST, false)));
  const isOver = await Promise.race([enough, Promise.allSettled([sender()?.flush(true), ...[...others].map((flush) => flush())]).then(() => true)]);
  clearTimeout(timer);
  return isOver && !sender()?.isAway?.();
}
/**
 * Whether a call may say which trace it is of: to this site, to a machine beside it, and to those on the list, as in the
 * page. To anyone else it is the number of someone's visit, and none of their business.
 */
export function joins(origin: string | URL, host?: string) {
  const url = URL.parse(String(origin));
  return Boolean(url && (url.host === String(host).toLowerCase() || isNear(url.origin) || sender()?.origins?.includes(url.origin)));
}

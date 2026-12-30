// The same as sdk/place.ts, to the letter: this package installs no other. A test holds it.
/**
 * One OpenTelemetry follows a process: the first that registers stays, and the next is refused without a word. Ours must
 * never be the one that stands where the app's own belongs, whichever loads first. So it looks before it registers, and
 * once it is there it hears the next one ask, and is gone before the answer.
 */

const API = Symbol.for("opentelemetry.js.api.1");
/** Said here and not kept: the copy of the SDK in ESM and the one in CJS have to agree. */
const OURS = Symbol.for("vigie.follows");
type Registered = Record<string, unknown> & { version?: string };
const all = globalThis as unknown as { [API]?: Registered; [OURS]?: boolean };

const NEWEST = "1.99.0";

/** Requests are nothing without all three. The metrics and the logs of an app each go their own way. */
const OF_TRACES = ["trace", "context", "propagation"];

/** For an adapter whose framework registers OpenTelemetry itself, with a destination that is Vigie or is not. */
export const weFollow = (ours: boolean) => void (all[OURS] = ours);
/** Something else follows the requests of this process. */
export const isFollowed = () => Boolean(all[API]?.trace) && !all[OURS];
/** Its traces are ours: a span that is found here may be named, and one more may be made. */
export const isOurs = () => Boolean(all[OURS]);

type Called = (...given: never[]) => unknown;
type Maker<Name extends string> = Record<Name, (...of: unknown[]) => Record<string, Called>>;
/**
 * What someone asked of ours before it was over goes to theirs from then on: their own instrumentations ask for a tracer
 * before their SDK registers, and keep it.
 */
function passedOn<Name extends string>(name: Name, does: readonly string[], ours: Maker<Name>, isOver: () => boolean, theirs: () => Maker<Name> | undefined): Maker<Name> {
  const make = (...of: unknown[]) => {
    const mine = ours[name](...of);
    let next: Record<string, Called> | undefined;
    const now = () => (isOver() ? (next ??= theirs()?.[name](...of)) : undefined) ?? mine;
    return Object.fromEntries(does.flatMap((each) => (mine[each] ? [[each, (...given: never[]) => now()[each]?.(...given)]] : [])));
  };
  return { [name]: make } as Maker<Name>;
}
type Proxied = Maker<"getTracer"> & { getDelegate?(): Maker<"getTracer">; setDelegate?(to: Maker<"getTracer">): void };

/** Told once it is over with ours, while the other one registers. */
export function giveWay(leave: () => void): void {
  const held = all[API];
  if (!held?.trace) return;
  all[OURS] = true;
  const ours = new Set(["metrics", "logs", ...OF_TRACES].filter((each) => held[each]));
  let asks = false;
  let asker: string | undefined;
  const over = () => {
    if (!isOurs()) return;
    all[OURS] = false;
    leave();
  };
  // An app may have a newer `@opentelemetry/api` than the one held here, and it only speaks to one that is not older than itself.
  const state: Registered = { ...held, version: NEWEST };
  const [tracers, loggers] = [held.trace as Proxied, held.logs as Maker<"getLogger"> | undefined];
  const own = tracers.getDelegate?.();
  const passing = passedOn("getTracer", ["startSpan", "startActiveSpan", "enabled"], own ?? tracers, () => !isOurs(), () => all[API]?.trace as Proxied | undefined);
  if (own) tracers.setDelegate?.(passing);
  else state.trace = passing;
  if (loggers) state.logs = passedOn("getLogger", ["emit", "enabled"], loggers, () => !ours.has("logs"), () => all[API]?.logs as Maker<"getLogger"> | undefined);
  const place = new Proxy(state, {
    get(_, name: string) {
      const [isAsked, version] = [asks, asker];
      [asks, asker] = [false, undefined];
      // It refuses to stand beside another version of itself, and asks for that last.
      if (name === "version") return (isAsked ? versionOfWhoAsks() : version) ?? state.version;
      if (!isAsked) return state[name];
      if (!ours.has(name)) {
        asker = versionOfWhoAsks();
        return state[name];
      }
      const isTraces = OF_TRACES.includes(name);
      for (const each of isTraces ? OF_TRACES : [name]) if (ours.delete(each)) delete state[each];
      // Nothing is left of ours.
      state.version = versionOfWhoAsks() ?? state.version;
      if (isTraces) over();
      return undefined;
    },
    set(_, name: string, value) {
      asks = false;
      state[name] = value;
      return true;
    },
  });
  // Whoever registers writes this first, with what it has just read there. Whoever only wants a span never writes it.
  Object.defineProperty(all, API, {
    configurable: true,
    enumerable: false,
    get: () => place,
    set(next: Registered) {
      if (next === place) asks = true;
      else {
        Object.defineProperty(all, API, { configurable: true, writable: true, enumerable: false, value: next });
        over();
      }
    },
  });
}

const upOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");
/** The version of `@opentelemetry/api` that is asking, from where its code is. */
function versionOfWhoAsks(): string | undefined {
  // Asked of Node only now: an import would stop an app at the edge, where there is none.
  const files = globalThis.process?.getBuiltinModule?.("node:fs");
  if (!files) return undefined;
  for (const line of new Error().stack?.split("\n").slice(1) ?? []) {
    const file = /((?:\/|[A-Za-z]:[\\/])[^()]+?):\d+:\d+\)?$/.exec(line.replace(/file:\/\/(?:\/(?=[A-Za-z]:))?/, ""))?.[1];
    if (!file) continue;
    for (let folder = upOf(file); folder; folder = upOf(folder)) {
      try {
        const { name, version } = JSON.parse(files.readFileSync(`${folder}/package.json`, "utf8")) as { name?: string; version?: string };
        if (name === "@opentelemetry/api") return version;
        if (name) break;
      } catch {}
    }
  }
  return undefined;
}

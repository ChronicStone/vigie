import { AsyncLocalStorage } from "node:async_hooks";
import { type Notes, notes } from "./notes.ts";
import { say } from "./say.ts";
import { site } from "./web.ts";

/** `unit`: the request or the job that this code is in, when that is known. */
type Around = { unit?: unknown; context?: object; request?: unknown; run?: unknown };
type Store = Around & { context: object; /** The event that is open here, when it is ours. */ line?: object; /** What a `run` said, before anyone added to it. */ given?: object };
/** What is true around the code that runs: on a server, many requests at once, each with its own. One for all the copies of the SDK in this process. */
const here = globalThis as unknown as Record<symbol, unknown>;
/** Asked when something is said, for a request that may be over: whether it still goes with it. */
export const LATE = Symbol.for("vigie@1.late");
const storage = (here[Symbol.for("vigie@1.around")] ??= new AsyncLocalStorage<object>()) as AsyncLocalStorage<object>;
/** In which request or job each store was opened. */
const opened = (here[Symbol.for("vigie@1.opened")] ??= notes<object, unknown>("opened", { isCopied: true })) as Notes<object, unknown>;
/** The store that is open. A server that began to listen inside a `run` hands its store to every request: there it is not theirs. */
function mine(unit: unknown): Store | undefined {
  const store = storage.getStore() as Store | undefined;
  return store && unit !== undefined && opened.has(store) && opened.get(store) !== unit ? undefined : store;
}
export const around = {
  storage,
  over(known: Around) {
    const { unit, ...all } = site(known);
    return { ...all, ...mine(unit) };
  },
  /** What a `run` around this code said, for a job that begins in it. */
  given: (unit: unknown) => mine(unit)?.given,
  /** The first one around some work opens its context. One inside it has the same, unless it brings its own. */
  run<T>(value: Around, work: () => T, surroundings: () => Around): T {
    const { unit, context } = site(surroundings());
    const above = mine(unit);
    // What is only handed on was not said here: it may be what a request learned.
    const isSaid = value.context && value.context !== (above?.context ?? context);
    const store: Store = { ...above, ...value, context: value.context ?? above?.context ?? {}, given: isSaid ? { ...value.context } : above?.given };
    opened.set(store, unit);
    return storage.run(store, work);
  },
  /**
   * What is said in a request or a job goes with it. Anywhere else nobody can tell whom it is for: a server that was
   * opened there would have it on the requests of all, so only a function is taken, for the whole process.
   */
  kept(name: string, said: unknown, read: () => object, surroundings: () => Around): boolean | "gone" {
    if (typeof document !== "undefined") return false;
    const { unit, context } = site(surroundings());
    const store = mine(unit);
    // Without anyone who follows it, whoever opened it may have said which request or which job it is.
    const own = (unit ?? store?.request ?? store?.run ?? store?.line) !== undefined && (store?.context ?? context);
    if (own) {
      Object.assign(own, read());
      return (here[LATE] as ((own: object) => boolean) | undefined)?.(own) === false ? "gone" : true;
    }
    if (typeof said === "function") return false;
    say(`"${name}" was set outside of any request or job that Vigie follows, so it is not kept: it could be on the requests of others. Around a message of a WebSocket, a script or a loop of your own, use run({ … }, work). For what is true of this whole process, give set a function.`);
    return true;
  },
};

import { AsyncLocalStorage } from "node:async_hooks";
import { say } from "./say.ts";

/** `unit`: the request or the job that this code is in, when that is known. `ended`: what was around it is over. */
type Around = { unit?: unknown; ended?: boolean; context?: object };
type Store = Around & { context: object; /** What a `run` said, before anyone added to it. */ given?: object };
/** What is true around the code that runs: on a server, many requests at once, each with its own. One for all the copies of the SDK in this process. */
const here = globalThis as unknown as Record<symbol, unknown>;
const storage = (here[Symbol.for("vigie@1.around")] ??= new AsyncLocalStorage<object>()) as AsyncLocalStorage<object>;
/** In which request or job each store was opened. */
const opened = (here[Symbol.for("vigie@1.opened")] ??= new WeakMap<object, unknown>()) as WeakMap<object, unknown>;
/** Those whose work is done. What still runs in one, such as a server that began there, serves everybody. */
const done = new WeakSet<object>();
/** The store that is open. A server that began to listen inside a `run` hands its store to every request: there it is not theirs. */
function mine(unit: unknown): Store | undefined {
  const store = storage.getStore() as Store | undefined;
  return store && unit !== undefined && opened.has(store) && opened.get(store) !== unit ? undefined : store;
}
/** What is around this code, and whether something added to it would reach others. */
function nearest({ unit, ended, context }: Around) {
  const store = mine(unit);
  return { store, context: store?.context ?? context, isShared: unit === undefined && Boolean(store ? done.has(store) : ended) };
}
export const around = {
  storage,
  over: ({ unit, ended, ...all }: Around) => ({ ...all, ...mine(unit) }),
  /** What a `run` around this code said, for a job that begins in it. */
  given: (unit: unknown) => mine(unit)?.given,
  /** The first one around some work opens its context. One inside it has the same, unless it brings its own. */
  run<T>(value: Around, work: () => T, surroundings: () => Around): T {
    const at = surroundings();
    const { store: above, context: before, isShared } = nearest(at);
    const context = value.context ?? above?.context ?? {};
    const store: Store = { ...above, ...value, context: isShared && context === before ? { ...context } : context, given: value.context ? { ...value.context } : above?.given };
    opened.set(store, at.unit);
    const answer = storage.run(store, work);
    // In a request or a job, nobody else can come in.
    if (at.unit !== undefined) return answer;
    const end = () => void done.add(store);
    const { then, constructor } = (answer ?? {}) as { then?: unknown; constructor?: unknown };
    if (typeof then !== "function") end();
    // A promise of a library may be one that begins when it is asked for: it is left alone.
    else if (constructor === Promise) return (answer as Promise<unknown>).finally(end) as T;
    return answer;
  },
  /**
   * What is said in a request or a job goes with it. Outside of them it would name one person on the requests of all the
   * others, so only a function is for the whole process.
   */
  kept(name: string, said: unknown, read: () => object, surroundings: () => Around): boolean {
    if (typeof document !== "undefined") return false;
    const { context, isShared } = nearest(surroundings());
    if (context && !isShared) Object.assign(context, read());
    else if (typeof said === "function") return false;
    else say(`"${name}" was set outside of any request or job that Vigie follows, so it is not kept: it would be on the requests of others. Around a message of a WebSocket, a script or a loop of your own, use run({ … }, work). For what is true of this whole process, give set a function.`);
    return true;
  },
};

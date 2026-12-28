import { AsyncLocalStorage } from "node:async_hooks";
import { say } from "./say.ts";

type Around = { unit?: unknown; context?: object };
/** What is true around the code that runs: on a server, many requests at once, each with its own. One for all the copies of the SDK in this process. */
const here = globalThis as unknown as Record<symbol, unknown>;
const storage = (here[Symbol.for("vigie@1.around")] ??= new AsyncLocalStorage<object>()) as AsyncLocalStorage<object>;
/** In which request or job each store was opened. */
const opened = (here[Symbol.for("vigie@1.opened")] ??= new WeakMap<object, unknown>()) as WeakMap<object, unknown>;
/** The store that is open. A server that began to listen inside a `run` hands its store to every request: there it is not theirs. */
function mine(unit: unknown): object | undefined {
  const store = storage.getStore();
  return store && unit !== undefined && opened.has(store) && opened.get(store) !== unit ? undefined : store;
}
export const around = {
  storage,
  /** `unit`: the request or the job that this code is in, when that is known. */
  over: ({ unit, ...all }: Around) => ({ ...all, ...mine(unit) }),
  /** The first one around some work opens its context. One inside it has the same, unless it brings its own. */
  run<T>(value: Around, work: () => T, surroundings: () => Around): T {
    const { unit } = surroundings();
    const store = { context: {}, ...mine(unit), ...value };
    opened.set(store, unit);
    return storage.run(store, work);
  },
  /**
   * What is said in a request or a job goes with it. Outside of them it would name one person on the requests of all the
   * others, so only a function is for the whole process.
   */
  kept(name: string, said: unknown, read: () => object, ambient: () => Around): boolean {
    if (typeof document !== "undefined") return false;
    const { context } = ambient();
    if (context) Object.assign(context, read());
    else if (typeof said === "function") return false;
    else say(`"${name}" was set outside of any request or job that Vigie follows, so it is not kept: it would be on the requests of others. Around a message of a WebSocket, a script or a loop of your own, use run({ … }, work). For what is true of this whole process, give set a function.`);
    return true;
  },
};

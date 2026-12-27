import { AsyncLocalStorage } from "node:async_hooks";
/** What is true around the code that runs: on a server, many requests at once, each with its own. One for all the copies of the SDK in this process. */
const storage = ((globalThis as unknown as Record<symbol, unknown>)[Symbol.for("vigie@1.around")] ??= new AsyncLocalStorage<object>()) as AsyncLocalStorage<object>;
export const around = { storage, get: (): object | undefined => storage.getStore(), run: <T>(value: object, work: () => T): T => storage.run(value, work) };

import { AsyncLocalStorage } from "node:async_hooks";

/** The request being answered, for what is written about it. `left` tells when the page that asked for a read is gone. */
export type Asking = { id: string; ip: string | null; userAgent: string | null; left?: AbortSignal; /** A proxy that Vigie was not told of passed it on: the address is the one of the proxy. */ isBehind?: boolean };

const current = new AsyncLocalStorage<Asking>();
export const whileAsked = <T>(asking: Asking, run: () => T): T => current.run(asking, run);
/** Null for Vigie's own work, which nobody asked for. */
export const nowAsked = () => current.getStore() ?? null;
/** For what is kept for others too, such as a value in a cache: it goes on when this page leaves. */
export const forEveryone = <T>(run: () => T): T => {
  const asking = current.getStore();
  return asking ? current.run({ ...asking, left: undefined }, run) : run();
};

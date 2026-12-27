import { serving } from "./fetch.ts";

type Handle = (request: Request, ...rest: unknown[]) => Response | Promise<Response>;

/** TanStack Start says nothing of what it does, so its handler and its router are followed from outside. */
export const handler =
  (real: (...args: unknown[]) => Handle) =>
  (...args: unknown[]) =>
    serving(real(...args));

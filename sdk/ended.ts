/** How some work of the app ends, heard without a change to what the app gets of it. */
import { quietly } from "./runtime.ts";

/**
 * Gives back what `begin` gives, throws what it throws, and tells how it ended, now or later. `work` is the function of the app in it.
 *
 * What an `async` function gives is new, so nobody has heard of its error yet: the app gets a promise that goes on from it, and one
 * that it forgets is an unhandled rejection, as without us. Any other promise may be one that the app keeps, and whose error it handles
 * already: it is given back itself, as a second one would fail with nobody to handle it.
 */
export function ending<T>(begin: () => T, work: object, done: (value: unknown) => void, failed: (error: unknown) => void): T {
  const tell = (how: (what: any) => void, what: unknown) => (quietly(() => how(what)), what);
  let result: any;
  try { result = begin(); } catch (error) { throw tell(failed, error); }
  if (typeof result?.then !== "function") return tell(done, result) as T;
  // A query that begins when it is waited for would run twice, were it given back.
  const isKept = result instanceof Promise && !isAsync(work);
  const next = result.then((value: unknown) => tell(done, value), (error: unknown) => { tell(failed, error); if (!isKept) throw error; });
  return isKept ? result : next;
}
type Work = { [Symbol.toStringTag]?: string };
export const isAsync = (work: object): boolean => (work as Work)[Symbol.toStringTag] === "AsyncFunction";
/** `work` calls `method`, and gives what it gives: what is said here of an `async` one goes for both. */
export const calls = <W extends object>(work: W, method: object): W => (isAsync(method) ? Object.defineProperty(work, Symbol.toStringTag, { value: "AsyncFunction" }) : work);

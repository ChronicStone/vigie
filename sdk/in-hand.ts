/**
 * The requests and the jobs that this process has in hand. A logger that collects its lines and writes them together, as tslog 5
 * does at the end of each turn, does not say whose each one is. When there was one request and nothing else, they are all of it.
 */
import { builtin } from "./builtin.ts";

/**
 * A list, and no `Set`: each time that one is full of what has left, it makes itself anew, and the one that it was still leads to
 * it. The first of those that V8 calls old then keeps all that follow, with the requests that were in them.
 */
type Hand = { all: object[]; /** When one last came or left. */ since: number };
const MOST = 10_000;
const hand = () => ((globalThis as unknown as Record<symbol, Hand>)[Symbol.for("vigie@1.in-hand")] ??= { all: [], since: 0 });

export function comes(one: object): void {
  const mine = hand();
  // One that is lost never says that it is over.
  if (mine.all.push(one) > MOST) mine.all.shift();
  mine.since = Date.now();
}
export function goes(one: object): void {
  const mine = hand();
  const at = mine.all.lastIndexOf(one);
  if (at < 0) return;
  mine.all.splice(at, 1);
  // What was said in the same millisecond may be of the one that left.
  mine.since = Date.now() + 1;
}
/** Since when there is one alone. Undefined: there are many, or none. */
export const aloneSince = (): number | undefined => (hand().all.length === 1 ? hand().since : undefined);

type Asked = { request?: object; response?: { once(name: "close", then: () => void): unknown } };
/** Node says itself when a request comes, whatever answers it. On Bun, what follows its server says it. */
export function countRequests(): void {
  builtin("node:diagnostics_channel")?.subscribe("http.server.request.start", (said) => {
    const { request, response } = said as Asked;
    if (!request || !response) return;
    comes(request);
    response.once("close", () => goes(request));
  });
}

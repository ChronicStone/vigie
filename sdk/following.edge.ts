/** On a Worker of Cloudflare nothing is followed, and `console` stays with Cloudflare. What the app gives to `vigie.drain` leaves. */
import { type Lines, linesOf, openLines } from "./lines.ts";
import { type Wire } from "./runtime.ts";

export { after, atEnd, begin, enough } from "./following.page.ts";
export { tell } from "./told.ts";
export { unseen } from "./unseen.ts";
export function linesTo(url: string | undefined, resource: Wire, wake: () => void, now: () => unknown): Lines | undefined {
  if (!url) return undefined;
  openLines();
  return linesOf(resource, wake, now);
}

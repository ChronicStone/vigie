import { type Acts, type Call, LOST } from "./acts.ts";
import { isLive } from "./clock.ts";
import { type EarlyCall } from "./early.ts";

/** The data of a page of Nuxt, a file that it asks for as soon as a link to that page is in sight. */
const PAYLOAD = "*/_payload.json";
/** Next says so when nobody has asked for the page yet: 1 to 3 in its App Router, and 4 is someone who goes there. `purpose` is of its Pages Router. */
const isAhead = (headers: Headers) => /^[1-3]$/.test(headers.get("next-router-prefetch") ?? "") || headers.get("purpose") === "prefetch";

/**
 * Every call of the page, timed until its answer begins. Nothing of what is sent or answered is read. What is in the page
 * from the start has `fetch`, and asks here whether a call is followed. The trace goes to the site itself and to those on
 * the list: to another one, a header it does not expect would break the call.
 */
export function followCalls(acts: Acts, quiet: string[] = []) {
  const rules = [PAYLOAD, ...quiet];
  const isQuiet = ({ origin, pathname }: URL, headers?: Headers) => origin === location.origin && (rules.some((rule) => (rule[0] === "*" ? pathname.endsWith(rule.slice(1)) : pathname.startsWith(rule))) || Boolean(headers && isAhead(headers)));
  const whyOf = (status: number, name?: string) => (status || name === undefined ? undefined : name === "AbortError" ? "aborted" : LOST);
  const begun = new Map<EarlyCall, Call>();
  return {
    call(one: EarlyCall) {
      const call = acts.call(one.method, one.url, isQuiet(one.url, one.headers), isLive() ? undefined : one);
      // It leaves with these, unless it has left already.
      [one.trace, one.span] = [call.trace, call.span];
      begun.set(one, call);
    },
    done(one: EarlyCall, status: number, name?: string) {
      begun.get(one)?.done(status, whyOf(status, name));
      begun.delete(one);
    },
  };
}

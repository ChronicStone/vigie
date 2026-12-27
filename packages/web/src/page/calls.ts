import { type Acts, type Call, LOST } from "./acts.ts";

/** What a framework asks its own server, to load the app again or to see that there is a new build. No code of the app does. */
const OF_FRAMEWORK = /^\/(?:__(?!data\.json)|_nuxt\/)/;

/**
 * Every call of the page, timed until its answer begins. Nothing of what is sent or answered is read. The trace goes to
 * the site itself and to those on the list: to another one, a header it does not expect would break the call. What goes to
 * Vigie is not seen here: it took `fetch` before this did.
 */
export function watchCalls(acts: Acts, { origins = [], sampled, isApart }: { origins?: string[]; sampled: boolean; isApart: () => boolean }) {
  const real = globalThis.fetch;
  const joins = (url: URL) => sampled && (url.origin === location.origin || origins.includes(url.origin));
  const isOne = (url: URL) => !isApart() && url.protocol.startsWith("http") && !(url.origin === location.origin && OF_FRAMEWORK.test(url.pathname));
  /** Someone gave it a trace of their own: they follow it already. */
  const TRACE = "traceparent";

  globalThis.fetch = function (input, init) {
    let call: Call | undefined;
    try {
      const request = input instanceof Request ? input : undefined;
      const url = new URL(request?.url ?? String(input), location.href);
      const headers = new Headers(init?.headers ?? request?.headers);
      if (isOne(url) && !headers.has(TRACE)) {
        call = acts.call((init?.method ?? request?.method ?? "GET").toUpperCase(), url);
        if (joins(url)) {
          headers.set(TRACE, call.header);
          init = { ...init, headers };
        }
      }
    } catch {}
    const answer = real.call(globalThis, input, init);
    if (call) answer.then(({ status }) => call.done(status), (error) => call.done(0, error?.name === "AbortError" ? "aborted" : LOST));
    return answer;
  };

  const { open, send, setRequestHeader } = XMLHttpRequest.prototype;
  const about = new WeakMap<XMLHttpRequest, { method: string; url: URL; own?: boolean }>();
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: [boolean]) {
    try {
      about.set(this, { method: method.toUpperCase(), url: new URL(url, location.href) });
    } catch {}
    return open.call(this, method, url, ...rest);
  } as typeof open;
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    const one = about.get(this);
    if (one && name.toLowerCase() === TRACE) one.own = true;
    return setRequestHeader.call(this, name, value);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const one = about.get(this);
    if (one && !one.own && isOne(one.url)) {
      const call = acts.call(one.method, one.url);
      if (joins(one.url)) setRequestHeader.call(this, TRACE, call.header);
      this.addEventListener("loadend", () => call.done(this.status, this.status ? undefined : LOST), { once: true });
    }
    return send.call(this, body);
  };
}

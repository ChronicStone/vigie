import { isKnown, makePublic, pageAt } from "../known.ts";
import { cameWith } from "./came.ts";
import { HERE, type Page } from "./here.ts";
import { hex, type Left } from "./left.ts";

/**
 * In the files of the app, before everything else of it. It keeps what a browser forgets: presses, what the framework
 * says, and the calls, which leave with their trace. All else is in the file that comes once the page is there, and reads
 * these in order, as if it had been there.
 */
export type Entry = [name: string, at: number, path: string, args: unknown[], trace?: string];
/** Its trace is changed by who knows it better, once that is there. */
export type EarlyCall = { method: string; url: URL; headers?: Headers; trace: string; span: string };
export type Early = Entry[] & {
  left: Left;
  /** The trace of the load, once a call has left with it. */
  first: string | undefined;
  served(): string[];
};

const TRACE = "traceparent";
/** What a framework asks its own server, to load the app again or to see that there is a new build. No code of the app does. */
const OF_FRAMEWORK = /^\/(?:__(?!data\.json)|_nuxt\/)/;

/** Some browsers send these to another site without a question before it. */
const UNSURE = /^(?:range|save-data|device-memory|dpr|(?:viewport-)?width|rtt|downlink|ect)$/;
/**
 * Whether it is sure that the browser asks the other site first, whatever we do. The browser says it: a request of `no-cors`
 * keeps only what needs no question. What an upload is watched by cannot be seen, and is taken for no.
 */
function asksFirst(method: string, given?: Headers, body?: unknown) {
  const headers = new Headers(given);
  const { type } = (body ?? {}) as Partial<Blob>;
  if (type && !headers.has("content-type")) headers.set("content-type", type);
  const [sent, plain] = (["cors", "no-cors"] as const).map((mode) => new Request("/", { headers, mode }).headers);
  return !"GET HEAD POST".includes(method) || [...sent!.keys()].some((name) => !plain!.has(name) && !UNSURE.test(name));
}

/** The lines of a stack that are of code, in Chrome and in the two others. */
const LINES = /^(?: +at [^(@\n]*\(?|[\w$.*/<]*@)https?:[^?#\s]+\.m?js:\d+:\d+\)?$/gm;
export function early(left: Left) {
  const { off = [], origins = [], addresses } = left.options;
  if (addresses === "public") makePublic();
  const page = globalThis as typeof globalThis & { [HERE]?: object; vigie?: object };
  if (page[HERE]) return;
  const { fetch, performance } = page;
  /** Calls that the server answered with an error of its own. */
  let broken: number | undefined;
  /** Of what goes on now. */
  let trace: string | undefined;
  let pressedAt = -1e4;
  /** The page they are on, or go to, stays out. */
  let [isOut, goesOut, isThere] = [false, false, false];
  const keep = (name: string, ...args: unknown[]) => void (said.length < 1e3 && said.push([name, performance.now(), location.pathname, args, trace]));

  const said: Early = Object.assign([] as Entry[], {
    left, first: undefined,
    /** The span of the server that made this page. An answer that a cache kept has none, or it would be the trace of someone else. */
    served() {
      const { serverTiming = [], transferSize } = (performance.getEntriesByType("navigation")[0] ?? {}) as Partial<PerformanceNavigationTiming>;
      return transferSize === 0 ? [] : (serverTiming.find(({ name }) => name === TRACE)?.description ?? document.querySelector<HTMLMetaElement>(`meta[name=${TRACE}]`)?.content ?? "").split("-");
    },
  });

  /**
   * Of a call that is followed. `give` puts the trace in it, where it goes to someone who expects one. To another site, that
   * header makes the browser ask first, one more round trip: while the page loads, only a call that asks anyway has it.
   */
  function begins(method: string, address: string | URL, give: (header: string) => void, headers?: Headers, body?: unknown) {
    const url = new URL(address, location.href);
    const isOwn = url.origin === location.origin;
    if (isOut || goesOut || !url.protocol.startsWith("http") || (isOwn && OF_FRAMEWORK.test(url.pathname))) return;
    if (performance.now() - pressedAt < 1e3) trace = hex(16);
    pressedAt = -1e4;
    trace ??= said.first = said.served()[1] || hex(16);
    const call: EarlyCall = { method: method.toUpperCase(), url, headers, trace, span: hex(8) };
    keep("call", call);
    if (left.sampled && (isOwn || (origins.includes(url.origin) && (left.isThere || asksFirst(call.method, headers, body))))) give(`00-${call.trace}-${call.span}-01`);
    left.calls.add(call);
    return call;
  }

  function done(call: EarlyCall, status: number, why?: string) {
    if (status > 499) broken = (broken ?? 0) + 1;
    keep("done", call, status, why);
    left.calls.delete(call);
  }

  page[HERE] = new Proxy(said, {
    get: (_, name) =>
      name in said
        ? said[name as keyof Early]
        : (...args: unknown[]) => {
            if (name === "going") {
              if (isThere) trace = hex(16);
              goesOut = Boolean(args[1]);
              // What it asks for from here on is of the page they go to, and no more of what they pressed.
              pressedAt = -1e4;
            }
            if (name === "arrived") {
              // The server says it better, where one made the page.
              const route = args[0] as string | undefined;
              if (!isThere) left.route = goesOut ? null : (left.route ?? (route && pageAt(route.replace(/\/$/, "") || "/", location.pathname)));
              [isOut, isThere] = [goesOut, true];
            }
            if (name === "stayed") goesOut = isOut;
            left.isOut = isOut || goesOut;
            if (name === "broke") left.broke(args[0]);
            keep(name as string, ...args);
            return () => keep("over");
          },
  });
  page.vigie = {
    consent(yes: boolean) {
      left.waits = !yes;
      keep("consent", yes);
    },
  };

  // For someone who leaves before the rest is there. No words of an error: they may name someone, and what hides that is not there yet.
  left.more = () => ({ ...cameWith(), "calls.broken": broken });
  left.isKnown = isKnown;
  left.stackOf = ({ name, stack }) => [name, ...(String(stack).match(LINES) ?? [])].join("\n");
  const heard = (event: Event) => {
    const { error, reason = error } = event as ErrorEvent & Partial<PromiseRejectionEvent>;
    if (event.type === "error") keep("error", event);
    else keep("rejected", reason);
  };
  for (const event of left.before.splice(0)) {
    heard(event);
    said.at(-1)![1] = event.timeStamp;
  }
  left.before.push = (event) => (heard(event), 0);
  addEventListener("click", (event) => {
    pressedAt = performance.now();
    // Read later, when it may be gone: then only this still says what was around it.
    keep("click", event, event.composedPath());
  }, true);
  const { error } = console;
  console.error = function (...all) {
    const thrown = all.find((one) => one instanceof Error);
    if (thrown) (page[HERE] as Page).broke(thrown, "caught");
    return error.apply(this, all);
  };

  if (!off.includes("calls")) {
    page.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      let call: EarlyCall | undefined;
      try {
        const { method, url = String(input), headers: own } = input as Partial<Request>;
        // One that can be read only once is of the app: it goes on untouched, and its trace with it.
        const isOnce = typeof (init?.headers as { next?: unknown } | undefined)?.next === "function";
        const headers = new Headers(isOnce ? undefined : (init?.headers ?? own));
        // Someone gave it a trace of their own: they follow it already.
        if (!headers.has(TRACE))
          call = begins(init?.method ?? method ?? "GET", url, (header) => {
            headers.set(TRACE, header);
            if (!isOnce) init = { ...init, headers };
          }, headers, init?.body);
      } catch {}
      const answer = fetch.call(page, input, init);
      if (call) answer.then(({ status }) => done(call, status), (error) => done(call, 0, error?.name));
      return answer;
    } as typeof fetch;
    const old = XMLHttpRequest.prototype;
    const { open, send, setRequestHeader } = old;
    /** What it asks, until someone gives it a trace of their own. */
    const about = new WeakMap<XMLHttpRequest, { method: string; url: string | URL; headers: [string, string][] }>();
    old.open = function (this: XMLHttpRequest, ...all: [string, string | URL, boolean]) {
      about.set(this, { method: all[0], url: all[1], headers: [] });
      return open.apply(this, all);
    } as typeof open;
    old.setRequestHeader = function (name, value) {
      setRequestHeader.call(this, name, value);
      if (name.toLowerCase() === TRACE) about.delete(this);
      about.get(this)?.headers.push([name, value]);
    };
    old.send = function (body) {
      try {
        const { method, url, headers } = about.get(this)!;
        const call = begins(method, url, (header) => setRequestHeader.call(this, TRACE, header), new Headers(headers), body);
        for (const [event, why] of [["abort", "AbortError"], ["loadend", ""]] as const) if (call) this.addEventListener(event, () => done(call, this.status, why), { once: true });
      } catch {}
      return send.call(this, body);
    };
  }

  // Heard after who says that they left.
  addEventListener("visibilitychange", () => keep(document.hidden ? "hidden" : "shown", left.isTold));
  // They looked away before the app was there.
  if (left.isTold) for (const name of ["hidden", "shown"].slice(0, document.hidden ? 1 : 2)) keep(name, true);
}

import { cameFrom } from "./came.ts";
import { type PageOptions } from "./options.ts";
import { type Fields } from "./send.ts";

/**
 * In the HTML of a page, before the app, so every byte is one that the page waits for. It keeps what no browser keeps, the
 * errors, and asks for the rest once the page is loaded. Someone who leaves before that is still said, in one small send.
 */
export type Left = {
  options: PageOptions;
  /** Where they came, before a router writes the address anew. */
  href: string;
  /** What a page paints while nobody looks is no wait. */
  wasHidden: boolean;
  /** Its id in Vigie, whoever says it. */
  view: string;
  /** What the page is called, by who made it. Null: only the app knows whether it stays out, so nothing is said of it here. None: the words of its address say. */
  route?: string | null;
  sampled: boolean;
  /** They were asked, and have not said yes. */
  waits: boolean;
  /** What went wrong, and who hears of it once the app is there. */
  wrong: Wrong[];
  heard?: (event: Event) => void;
  /** Once the app is there: what else is known of the page, and where in its code something was thrown. */
  more?: () => Fields;
  /** A word of an address that the code writes. */
  isKnown?: (word: string) => boolean;
  stackOf?: (thrown: Error) => string;
  /** They are on a page that stays out: nothing is kept of it. */
  isOut?: boolean;
  /** It was said that they left. */
  isTold?: boolean;
  /** The rest is there, and says everything from now on. */
  isOver?: boolean;
  /** The page is there, or they press something: what costs a moment delays nothing of it any more. */
  isThere?: boolean;
  /** Calls that wait for their answer: what the app shows next may wait for one. */
  calls: Set<object>;
  /** The one of the browser. */
  ask: typeof fetch;
};

export type Wrong = Partial<Pick<ErrorEvent & PromiseRejectionEvent, "error" | "reason" | "target" | "timeStamp">>;

/** Once loaded, a page is there when no file came, no call waits and nothing larger was painted for so long. What is asked for before that delays it. */
const QUIET = 1e3;
/** Longest wait for a page that never ends to load or is never quiet, after its HTML was read. */
const LONGEST = 1e4;
/** Of what went wrong, in one small send. */
const MOST = 9;
/** Without one of these there is no app. What others put on a page is blocked by many, and a picture breaks nothing. */
const OF_APP = 'script[type=module],script[src^="/"],link[href^="/"]';

export const hex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** They said that they do not want to be followed. */
export const isRefused = ({ consent = "signal" }: PageOptions, { doNotTrack, globalPrivacyControl } = navigator as { doNotTrack?: string | null; globalPrivacyControl?: boolean }) => consent === "signal" && (doNotTrack === "1" || globalPrivacyControl === true);

const last = (entries: PerformanceEntryList) => entries.at(-1)?.startTime;

/** The browser kept it, and gives it at once to who asks. */
function largest() {
  const observer = new PerformanceObserver(() => {});
  observer.observe({ type: "largest-contentful-paint", buffered: true });
  return last(observer.takeRecords());
}

/** `load` asks for the rest, and calls what it is given when it did not come. */
export function openLeft(options: PageOptions, load: (failed: () => void) => void, route?: string | null): Left {
  const { url, key = "", service, release, environment, build, consent, sample = 1, off = [], words = [] } = options;
  // Before anything puts its own in its place.
  const ask = fetch;
  const left: Left = { options, href: location.href, wasHidden: document.hidden, view: String(Math.random()).slice(2), route, sampled: Math.random() < sample, waits: consent === "ask", wrong: [], calls: new Set(), ask };
  const hear = (event: Event) => {
    // The rest itself, which someone blocks, is no file of the app.
    if (left.isOut || (event.target as { isVigie?: boolean }).isVigie) return;
    left.wrong.push(event);
    left.heard?.(event);
  };
  addEventListener("error", hear, true);
  addEventListener("unhandledrejection", hear);

  let isAsked = false;
  let quiet: ReturnType<typeof setTimeout>;
  const go = () => {
    if (!isAsked) load(() => (isAsked = false));
    isAsked = true;
    paints.disconnect();
  };
  const soon = () => {
    left.isThere = true;
    (window.requestIdleCallback ?? setTimeout)(go, { timeout: 3e3 } as never);
  };
  const again = () => {
    clearTimeout(quiet);
    // One that comes only when someone scrolls to it is not waited for.
    if (document.readyState === "complete") quiet = setTimeout(() => (left.calls.size || [...document.images].some((one) => !one.complete && one.loading !== "lazy") ? again() : soon()), QUIET);
  };
  const paints = new PerformanceObserver(again);
  paints.observe({ entryTypes: ["resource", "largest-contentful-paint"] });
  again();
  addEventListener("load", again);
  addEventListener("DOMContentLoaded", () => setTimeout(soon, LONGEST));
  // They act: the largest paint is over for the browser too.
  for (const act of ["click", "keydown"]) addEventListener(act, soon, true);

  addEventListener("visibilitychange", () => {
    // They came back, and it may not have come the first time.
    if (!document.hidden) return void soon();
    if (left.isOver || left.isTold || left.waits || left.route === null) return;
    const now = performance.now();
    const [{ responseStart, type }] = performance.getEntriesByType("navigation") as [PerformanceNavigationTiming];
    const of: Fields = { service, release, environment, build, "route.pattern": left.route ?? new URL(left.href).pathname.replace(/[^/]+/g, (part) => (words.includes(part) || left.isKnown?.(part) ? part : ":id")), "page.view": left.view, time: Date.now() - now };
    const view = { ...of, operation: "page.viewed", "page.how": type.replace("navigate", "load"), "page.stayedMs": now | 0, "page.sample": sample < 1 ? sample : undefined, "page.zone": Intl.DateTimeFormat().resolvedOptions().timeZone, ...cameFrom(left.href), ...(!left.wasHidden && { "vitals.ttfb": responseStart, "vitals.fcp": last(performance.getEntriesByName("first-contentful-paint")), "vitals.lcp": largest() }), ...left.more?.() };
    // Of what went wrong, its kind: a message may name someone, and what would hide that is not there yet.
    const wrong = left.wrong.slice(0, MOST).flatMap(({ error, reason = error, target }) => {
      const isFile = target instanceof Element;
      const name = isFile ? target.matches(OF_APP) && "FileNotLoaded" : reason instanceof Error ? reason.name : reason && "Error";
      const operation = isFile ? "page.asset_failed" : "page.failed";
      if (!name || name === "AbortError" || off.includes(isFile ? "assets" : "errors")) return [];
      return { ...of, operation, level: "error", message: name, "asset.name": isFile ? new URL((target as HTMLScriptElement).src || (target as HTMLLinkElement).href).pathname : undefined, error: { name, message: name, stack: left.stackOf?.(reason), fingerprint: isFile ? operation : undefined } };
    });
    const said = left.sampled && !off.includes("views") ? [view, ...wrong] : wrong;
    if (!said.length) return;
    left.isTold = true;
    ask(`${url}/v1/events?key=${key}&sent=${Date.now()}`, { method: "POST", body: JSON.stringify(said), keepalive: true, credentials: "omit" });
  });
  return left;
}

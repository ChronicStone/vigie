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
  /** What went wrong before the app was there. From then on, whoever hears of it takes each as it comes. */
  before: Event[];
  /** Of what went wrong, what is said when they leave early. It holds no element, or one that the app took away would stay. */
  wrong: Wrong[];
  broke: (thrown: unknown, file?: string) => void;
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

/** `file`: the address of one that did not load, and nothing for a script that has none of its own. */
export type Wrong = { name: string; thrown: unknown; file?: string };

/**
 * Once loaded, a page is there when no file came, no call waits and nothing larger was painted for so long. What is asked for
 * before that delays it. A script that the app imports late says nothing while it comes, only once it has come, and on a slow
 * phone that takes seconds: a shorter silence is no proof.
 */
const QUIET = 3e3;
/** Longest wait for a page that never ends to load or is never quiet, after its HTML was read. On a slow phone, large scripts and pictures are still coming after ten seconds, and would come later. */
const LONGEST = 3e4;
/** Of what went wrong, in one small send. */
const MOST = 9;
/** The path of an address, and nothing of one that is none: a script written in the page has no address. */
const PATH = /^\w+:..[^/]+([^?#]+)/;
/** A blocker that stopped it twice stops it every time. */
const TRIES = 2;
/** Without one of these there is no app. What others put on a page is blocked by many, and a picture breaks nothing. */
const OF_APP = 'script[type=module],script[src^="/"],link[href^="/"]';

export const hex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** They said that they do not want to be followed, or nobody has given the page its key: it stays silent. */
export const isRefused = ({ key, consent = "signal" }: PageOptions, { doNotTrack, globalPrivacyControl } = navigator as { doNotTrack?: string | null; globalPrivacyControl?: boolean }) => key === "later" || consent === "signal" && (doNotTrack === "1" || globalPrivacyControl === true);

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
  const left: Left = { options, href: location.href, wasHidden: document.hidden, view: String(Math.random()).slice(2), route, sampled: Math.random() < sample, waits: consent === "ask", before: [], wrong: [], broke, calls: new Set(), ask };
  function broke(thrown: unknown, file?: string) {
    const name = file !== undefined ? "FileNotLoaded" : thrown instanceof Error ? thrown.name : thrown ? "Error" : "";
    if (name && name !== "AbortError" && !left.isOver && !left.isOut && left.wrong.length < MOST) left.wrong.push({ name, thrown, file });
  }
  const hear = (event: Event) => {
    // The rest itself, which someone blocks, is no file of the app.
    if (left.isOut || (event.target as { isVigie?: boolean }).isVigie) return;
    if (!left.before[99]) left.before.push(event);
    const { target, error, reason = error } = event as ErrorEvent & PromiseRejectionEvent;
    if (!(target instanceof Element)) broke(reason);
    else if (target.matches(OF_APP)) broke(0, (target as HTMLScriptElement).src || (target as unknown as HTMLLinkElement).href || "");
  };
  addEventListener("error", hear, true);
  addEventListener("unhandledrejection", hear);

  let [isAsked, tries] = [false, TRIES];
  let quiet: ReturnType<typeof setTimeout>;
  const go = () => {
    if (!isAsked && tries--) load(() => (isAsked = !tries));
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

  const leave = () => {
    if (left.isOver || left.isTold || left.waits || left.route === null) return;
    const now = performance.now();
    // Some who guard a page against being recognised leave this list empty.
    const [{ responseStart, type = "load" } = {}] = performance.getEntriesByType("navigation") as Partial<PerformanceNavigationTiming>[];
    const of: Fields = { service, release, environment, build, "route.pattern": left.route ?? new URL(left.href).pathname.replace(/[^/]+/g, (part) => (words.includes(part) || left.isKnown?.(part) ? part : ":id")), "page.view": left.view, time: Date.now() - now };
    const view = { ...of, operation: "page.viewed", "page.how": type.replace("navigate", "load"), "page.stayedMs": now | 0, "page.sample": sample < 1 ? sample : undefined, "page.zone": Intl.DateTimeFormat().resolvedOptions().timeZone, ...cameFrom(left.href), ...(!left.wasHidden && { "vitals.ttfb": responseStart, "vitals.fcp": last(performance.getEntriesByName("first-contentful-paint")), "vitals.lcp": largest() }), ...left.more?.() };
    // Of what went wrong, its kind: a message may name someone, and what would hide that is not there yet.
    const wrong = left.wrong.flatMap(({ name, thrown, file }) => {
      const isFile = file !== undefined;
      const operation = isFile ? "page.asset_failed" : "page.failed";
      if (off.includes(isFile ? "assets" : "errors")) return [];
      return { ...of, operation, level: "error", message: name, "asset.name": PATH.exec(file!)?.[1], error: { name, message: name, stack: thrown instanceof Error ? left.stackOf?.(thrown) : undefined, fingerprint: isFile ? operation : undefined } };
    });
    const said = left.sampled && !off.includes("views") ? [view, ...wrong] : wrong;
    if (!said.length) return;
    left.isTold = true;
    ask(`${url}/v1/events?key=${key}&sent=${Date.now()}`, { method: "POST", body: JSON.stringify(said), keepalive: true, credentials: "omit" }).catch(() => {});
  };
  addEventListener("visibilitychange", () => {
    // They came back, and it may not have come the first time.
    if (!document.hidden) return soon();
    // Whatever a browser lacks here is no error of the app.
    try {
      leave();
    } catch {}
  });
  return left;
}

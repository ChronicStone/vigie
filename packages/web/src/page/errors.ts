import { cleaned, cleanedStack } from "../known.ts";
import { fileOf, placeOf } from "./look.ts";
import { type Fields } from "./send.ts";

/**
 * What broke, once each. A framework in production catches what its components throw and only writes it to the console,
 * so the console is read too: an Error in it is an error, a sentence is not.
 */
const MOST_ALIKE = 3;
/** Of an extension, of a script of another site that says nothing, or of a browser that is only busy. */
const NOT_OURS = /^\w+-extension:|\b[a-z-]+-extension:\/\//;
const NOISE = /^ResizeObserver loop|^Script error\.?$/;
/** A file of the app that is not there any more, in the words of Chrome, Firefox and Safari. The last ones are for a server that answers with a page instead. */
const GONE = /dynamically imported module|importing a module script failed|not a valid JavaScript MIME type/i;
/** Safari does not say which file. It is the last one that came with nothing in it. */
const lastEmpty = () =>
  (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).findLast(({ name, transferSize, decodedBodySize }) => /\.m?js(\?|$)/.test(name) && !transferSize && !decodedBodySize)?.name ?? "";

export function watchErrors({ seen, report, mismatch, assets, errors, quiet }: { seen: WeakSet<object>; report: (fields: Fields) => void; mismatch: (where?: string) => void; assets: boolean; errors: boolean; /** What was only turned on for Vigie is not for the console. */ quiet: boolean }) {
  const alike: Record<string, number> = {};

  /**
   * After a deploy, a tab that was open asks for files of the build before. Each has a name of its own, so it says which
   * without saying it in its message: a deploy is one problem.
   */
  function lost(address: string, kind: string) {
    const url = new URL(address || "/", location.href);
    const own = url.origin === location.origin || /\.(m?js|css)$/.test(url.pathname) && Boolean(document.querySelector(`script[src^="${url.origin}"]`));
    const name = !address ? "A file of the app" : own ? fileOf(url.href) : url.host;
    if ((alike[name] = (alike[name] ?? 0) + 1) > 1 || !assets) return;
    const status = (performance.getEntriesByName(url.href)[0] as { responseStatus?: number } | undefined)?.responseStatus || undefined;
    const isApp = own && kind !== "img";
    // Those who block what others put on a page are many, and it is no problem of the app.
    report({ operation: "page.asset_failed", level: isApp ? "error" : "warn", message: `${name} did not load`, "asset.name": address ? name : undefined, "asset.kind": kind, "asset.status": status, ...(isApp && { error: { name: "FileNotLoaded", message: status === 404 || kind === "chunk" ? "A file of the app is not there any more" : "A file of the app did not load", fingerprint: "page.asset_failed" } }) });
  }

  /** `extra`: what the framework knows of it. */
  function broke(thrown: unknown, how: string, extra: Fields = {}) {
    if (thrown && typeof thrown === "object") {
      if (seen.has(thrown)) return;
      seen.add(thrown);
    }
    const isError = thrown instanceof Error;
    // Of an object that is no error only the kind is said: it may be an answer, with someone in it.
    const says = (isError ? thrown.message : typeof thrown === "object" ? `${thrown?.constructor?.name ?? "Nothing"} was thrown` : String(thrown));
    const message = cleaned(says).slice(0, 500);
    if (GONE.test(message)) return lost(isError ? (/https?:\/\/[^\s'"]+/.exec(thrown.message)?.[0] ?? lastEmpty()) : "", "chunk");
    const name = isError ? thrown.name : "Error";
    const stack = isError ? cleanedStack(thrown.stack ?? "", says).slice(0, 8_000) : "";
    if (!errors || name === "AbortError" || NOISE.test(message) || NOT_OURS.test(stack)) return;
    const is = `${name}${message}${stack.slice(0, 400)}`;
    if ((alike[is] = (alike[is] ?? 0) + 1) > MOST_ALIKE) return;
    report({ operation: "page.failed", level: "error", message: `${name}: ${message}`, error: { name, message, stack: stack || undefined }, "exception.mechanism": how, "exception.handled": how === "caught", ...extra });
  }

  addEventListener(
    "error",
    (event) => {
      const { target } = event;
      if (target instanceof Element) return lost((target as HTMLScriptElement).src || (target as HTMLLinkElement).href, target.localName === "link" ? "css" : target.localName);
      broke(event.error ?? event.message, "uncaught");
    },
    true,
  );
  addEventListener("unhandledrejection", ({ reason }) => broke(reason, "unhandled promise"));
  const { error, warn } = console;
  console.error = function (...said) {
    const thrown = said.find((one) => one instanceof Error);
    if (thrown) broke(thrown, "caught");
    else if (String(said[0]).startsWith("Hydration completed")) mismatch();
    return error.apply(this, said);
  };
  // Vue names the element, and quotes both texts, which stay here.
  console.warn = function (...said) {
    if (/^\[Vue warn\]: Hydration|hydration_mismatch/.test(String(said[0]))) {
      mismatch(placeOf(said.find((one) => one instanceof Node)));
      if (quiet) return;
    }
    return warn.apply(this, said);
  };
  return broke;
}

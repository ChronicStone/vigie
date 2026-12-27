import { openActs } from "./acts.ts";
import { watchCalls } from "./calls.ts";
import { watchClicks } from "./clicks.ts";
import { watchErrors } from "./errors.ts";
import { makePublic, words } from "../known.ts";
import { HERE } from "./here.ts";
import { findPages, hideTexts, now, round } from "./look.ts";
import { type PageOptions, type Part } from "./options.ts";
import { type Fields, openSender } from "./send.ts";
import { openViews } from "./views.ts";
import { watchVitals } from "./vitals.ts";
import { askVite } from "./written.ts";

export type { Consent, PageOptions, Part } from "./options.ts";

const MOST_CRUMBS = 30;

/** They said that they do not want to be followed. */
const saidNo = () => {
  const { doNotTrack, globalPrivacyControl } = navigator as { doNotTrack?: string | null; globalPrivacyControl?: boolean };
  return doNotTrack === "1" || globalPrivacyControl === true;
};

/** `written`: reads a stack as the files that someone wrote, where only the framework can. */
export type Written = (stack: string) => Promise<string>;
export function start(options: PageOptions, written: Written | undefined = options.written ? askVite(options.written) : undefined) {
  const page = globalThis as typeof globalThis & { [HERE]?: object; vigie?: { consent(yes: boolean): void } };
  const { consent = "signal", off = [], origins, quiet, sample = 1, texts = true, addresses, url, build } = options;
  if (page[HERE] || (consent === "signal" && saidNo())) return;
  options.words?.forEach((word) => words.add(word));
  if (!texts) hideTexts();
  if (addresses === "public") makePublic();
  const on = (part: Part) => !off.includes(part);

  let allowed = consent !== "ask";
  const sender = openSender({ ...options, url: url.replace(/\/$/, "") }, () => allowed);
  const sampled = Math.random() < sample;
  const crumbs: Fields[] = [];
  let isApart = () => false;
  const note = (crumb: Fields) => void (!isApart() && crumbs.push({ at: Date.now(), ...crumb }) > MOST_CRUMBS && crumbs.shift());
  const often = (fields: Fields) => void (sampled && sender.send(fields));

  const acts = openActs((fields) => on("calls") && often(fields), note);
  const views = openViews({ acts, note, send: (fields) => on("views") && often(fields), vitals: on("vitals") ? watchVitals() : undefined, sample: sample < 1 ? sample : undefined, forget: () => { crumbs.length = 0; sender.forget(); } });
  ({ isApart } = views);
  /** A problem, with where they were and what they had just done. */
  function report(fields: Fields) {
    if (isApart()) return;
    const all = { time: Date.now(), ...views.about(), build, breadcrumbs: JSON.stringify(crumbs), ...fields };
    const { stack } = (fields.error ?? {}) as { stack?: string };
    if (!written || !stack) return sender.send(all);
    written(stack).then((stack) => sender.send({ ...all, error: { ...(fields.error as Fields), stack } }), () => sender.send(all));
  }
  const seen = new WeakSet<object>();
  let differs = 0;
  /** The page that the server made is not the one the browser would have. `where`: the element, or the components around it. */
  function mismatch(where = "", stack?: string, thrown?: object) {
    if (thrown) seen.add(thrown);
    views.facts({ "hydration.mismatches": ++differs });
    // The first is the cause. Vue goes on to say each place after it, and then that there were some.
    if (differs > 1 || !on("errors")) return;
    report({ operation: "page.failed", level: "error", message: `The page of the server was not the one of the browser${where && `, at ${where}`}`, error: { name: "HydrationMismatch", message: "The page of the server was not the one of the browser", stack, fingerprint: where ? `hydration ${views.about()["route.pattern"]} ${where}` : undefined }, "hydration.at": where || undefined });
  }
  const broke = watchErrors({ seen, report, mismatch, assets: on("assets"), errors: on("errors"), quiet: Boolean(build) });
  if (on("calls")) watchCalls(acts, { origins, quiet, sampled, isApart });
  watchClicks({ acts, note, isApart, pressed: views.pressed, report: on("clicks") ? report : undefined });
  // After the view has said what it knows.
  addEventListener("visibilitychange", () => document.visibilityState === "hidden" && sender.flush());

  const told = {
    ...views,
    broke,
    /** What the server made is about to be brought to life. The answer says that it was. */
    hydrating() {
      const from = now();
      views.facts({ "page.rendered": "server", "hydration.start": round(from) });
      return () => views.facts({ "hydration.ms": round(now() - from) });
    },
    mismatch,
    /** Only of a public site: elsewhere a link is said by the words of the app. */
    finds: (by: Parameters<typeof findPages>[0]) => void (addresses === "public" && findPages(by)),
    /** Someone else has said this one. */
    known: (thrown: object) => void seen.add(thrown),
  };
  page[HERE] = told;
  page.vigie = {
    consent(yes) {
      allowed = yes;
      sender.answered(yes);
    },
  };
  return told;
}

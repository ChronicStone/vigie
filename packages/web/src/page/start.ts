import { openActs } from "./acts.ts";
import { followCalls } from "./calls.ts";
import { watchClicks } from "./clicks.ts";
import { watchErrors } from "./errors.ts";
import { here, isLive, now, relive, rewind } from "./clock.ts";
import { makePublic, words } from "../known.ts";
import { type Early, type EarlyCall, type Entry } from "./early.ts";
import { HERE } from "./here.ts";
import { findPages, hideTexts, placeOf, round, when } from "./look.ts";
import { type Part } from "./options.ts";
import { type Fields, openSender } from "./send.ts";
import { openViews } from "./views.ts";
import { watchVitals } from "./vitals.ts";
import { askVite } from "./written.ts";

export type { Consent, PageOptions, Part } from "./options.ts";

const MOST_CRUMBS = 30;

/** `written`: reads a stack as the files that someone wrote, where only the framework can. */
export type Written = (stack: string) => Promise<string>;
/**
 * Reads what was kept since the page began, as if it had been here, and goes on from there. `patternOf`: of a framework
 * whose router cannot be asked. Nothing was kept of someone who asked not to be followed.
 */
export function start(written?: Written, patternOf?: (path: string) => string | undefined) {
  const said = (globalThis as { [HERE]?: Early })[HERE];
  if (!said) return;
  const { left } = said;
  const { options, sampled } = left;
  const { consent, off = [], quiet, sample = 1, texts = true, addresses, url, build } = options;
  left.isOver = true;
  left.wrong = [];
  written ??= options.written ? askVite(options.written) : undefined;
  /** It was said already, by who counts those who leave early, and they came back. True until what is read now is later than that. */
  let isTold = left.isTold;
  rewind(new URL(left.href).pathname);
  options.words?.forEach((word) => words.add(word));
  if (!texts) hideTexts();
  if (addresses === "public") makePublic();
  const on = (part: Part) => !off.includes(part);

  let allowed = consent !== "ask";
  const sender = openSender({ ...options, url: url.replace(/\/$/, "") }, () => allowed);
  const crumbs: Fields[] = [];
  let isApart = () => false;
  const note = (crumb: Fields) => void (!isApart() && crumbs.push({ at: Math.round(when(now())), ...crumb }) > MOST_CRUMBS && crumbs.shift());
  const often = (fields: Fields) => void (sampled && sender.send(fields));

  const acts = openActs((fields) => on("calls") && often(fields), note);
  const vitals = on("vitals") ? watchVitals(left.wasHidden) : undefined;
  const views = openViews({ acts, said, note, send: (fields) => !isTold && on("views") && often(fields), vitals, sample: sample < 1 ? sample : undefined, forget: () => { crumbs.length = 0; sender.forget(); } });
  ({ isApart } = views);
  /** A problem, with where they were and what they had just done. */
  function report(fields: Fields) {
    if (isApart() || isTold) return;
    const all = { time: Math.round(when(now())), ...views.about(), build, breadcrumbs: JSON.stringify(crumbs), ...fields };
    const { stack } = (fields.error ?? {}) as { stack?: string };
    if (!written || !stack) return sender.send(all);
    written(stack).then((stack) => sender.send({ ...all, error: { ...(fields.error as Fields), stack } }), () => sender.send(all));
  }
  const seen = new WeakSet<object>();
  let differs = 0;
  /** The page that the server made is not the one the browser would have. `where`: the element, or the components around it. */
  function mismatch(at: Node | string = "", stack?: string, thrown?: object) {
    if (thrown) seen.add(thrown);
    const where = typeof at === "string" ? at : placeOf(at);
    views.facts({ "hydration.mismatches": ++differs });
    // The first is the cause. Vue goes on to say each place after it, and then that there were some.
    if (differs > 1 || !on("errors")) return;
    report({ operation: "page.failed", level: "error", message: `The page of the server was not the one of the browser${where && `, at ${where}`}`, error: { name: "HydrationMismatch", message: "The page of the server was not the one of the browser", stack, fingerprint: where ? `hydration ${views.about()["route.pattern"]} ${where}` : undefined }, "hydration.at": where || undefined });
  }
  const { broke, heard } = watchErrors({ seen, report, assets: on("assets"), errors: on("errors") });
  const calls = followCalls(acts, quiet);
  const click = watchClicks({ acts, note, isApart, pressed: views.pressed, report: on("clicks") ? report : undefined });

  let alive: (() => void) | undefined;
  const told = {
    ...views,
    broke,
    /** What the server made is about to be brought to life. The answer says that it was. */
    hydrating() {
      const from = now();
      views.facts({ "page.rendered": "server", "hydration.start": round(from) });
      alive = () => views.facts({ "hydration.ms": round(now() - from) });
    },
    over: () => alive?.(),
    mismatch,
    /** Only of a public site: elsewhere a link is said by the words of the app. */
    finds: (by: Parameters<typeof findPages>[0]) => void (addresses === "public" && findPages(by)),
    /** Someone else has said this one. */
    known: (thrown: object) => void seen.add(thrown),
  };
  /** What the page keeps by itself, by the names that it gives them. */
  const does = {
    ...told,
    ...calls,
    click,
    error: heard,
    rejected: (reason: unknown) => broke(reason, "unhandled promise"),
    consent(yes: boolean) {
      allowed = yes;
      sender.answered(yes);
    },
    hidden(wasTold?: boolean) {
      vitals?.hidden();
      views.hidden();
      if (wasTold) isTold = false;
      // After the view has said what it knows.
      sender.flush();
    },
  };
  let path = here();
  const look = () => {
    if (here() === path) return;
    path = here();
    if (patternOf) views.arrived(patternOf(path));
    else views.moved();
  };
  const take = ([name, , , args, trace]: Entry) => {
    acts.left(isLive() ? undefined : ((args[0] as EarlyCall | undefined)?.trace ?? trace));
    look();
    (does as Record<string, (...args: unknown[]) => unknown>)[name]?.(...args);
  };
  if (patternOf) {
    told.finds(patternOf);
    views.arrived(patternOf(path));
  }
  relive(said, take, () => {
    acts.left();
    look();
    said.push = (entry) => (take(entry), 0);
    for (const name of ["pushState", "replaceState"] as const) {
      const real = history[name];
      history[name] = function (...args) {
        real.apply(this, args);
        look();
      };
    }
    addEventListener("popstate", look);
  });
  return told;
}

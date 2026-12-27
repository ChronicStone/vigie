import { type Act, type Acts } from "./acts.ts";
import { cameFrom, cameWith } from "./came.ts";
import { fileOf, hex, knowParams, now, round, shapeOf, when } from "./look.ts";
import { pageAt } from "../known.ts";
import { type Fields } from "./send.ts";
import { type watchVitals } from "./vitals.ts";

/** What was asked, and not loaded: a stream of the server stays open as long as the page, and is no slow file. */
const NO_FILE = /fetch|xmlhttp|beacon|eventsource|other/;

/** One event for each page someone saw, with all that is known of it, said when they leave it. */
type View = { id: string; how: string; act: Act; /** As the router says it. None: what is known of the address. */ route?: string; path: string; from?: string; ready?: number; facts: Fields; clicks: Pressed[]; /** It stays out: `definePageMeta({ vigie: false })`. */ apart: boolean };
/** One thing they pressed, by its name. `at`: ms since the view began. */
type Pressed = { name: string; at: number; testId?: string; press: Press };
/** Its act is there once it called something. */
type Press = ReturnType<Acts["pressed"]>;
/** For a funnel, whose steps are the first things pressed. */
const MOST_CLICKS = 50;

/** Asked as late as can be, since the words of the app are known once its files have run. */
const routeOf = ({ route, path }: View) => route ?? shapeOf(path);

const loaded = () => (performance.getEntriesByType("navigation")[0] ?? {}) as Partial<PerformanceNavigationTiming>;

/** The span of the server that made this page. An answer that a cache kept has none, or it would be the trace of someone else. */
function served(): string[] {
  const { serverTiming = [], transferSize } = loaded();
  const said = serverTiming.find(({ name }) => name === "traceparent")?.description ?? document.querySelector<HTMLMetaElement>("meta[name=traceparent]")?.content ?? "";
  return transferSize === 0 ? [] : said.split("-");
}

export function openViews({ acts, send, note, vitals, sample, forget }: { acts: Acts; /** Everything of this load that has not left yet. */ forget: () => void; /** The share of the loads that say this. None: all of them. */ sample?: number; send: (fields: Fields) => void; note: (crumb: Fields) => void; vitals?: ReturnType<typeof watchVitals> }) {
  const device: Fields = { ...cameWith(), "page.sample": sample };
  const [, trace, parent] = served();
  let view: View;
  /** A router says where one is by the name of the route. Until one does, the address has its ids taken out. */
  let hasRouter = false;
  /** Asked for, and not there yet. */
  let next: Act | undefined;
  /** The person is away. What comes after is a second part of the same view. */
  let away = false;
  /** The page that they are on or go to stays out. */
  let apart = false;

  function open(how: string, act: Act, route?: string, from?: string) {
    const one: View = { id: hex(8), how, act, route, path: location.pathname, from, facts: { "page.rendered": "browser" }, clicks: [], apart };
    act.apart = apart;
    // It is ready when what it asked for is there.
    act.over = () => {
      act.name = `${how} ${routeOf(one)}`;
      if (how === "load") act.last = Math.max(act.last, loaded().loadEventEnd ?? 0);
      one.ready ??= act.last;
    };
    view = one;
    note({ category: "navigation", url: { toJSON: () => routeOf(one) } });
    return one;
  }

  function assets(): Fields {
    const files = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter(({ initiatorType, startTime, name }) => startTime >= view.act.start && (!NO_FILE.test(initiatorType) || acts.files.has(name)));
    // Nobody waits for what is loaded ahead.
    const slow = files.filter(({ name }) => !acts.files.has(name)).toSorted((a, b) => b.duration - a.duration)[0];
    return { "page.files": files.length || undefined, "page.bytes": files.reduce((sum, file) => sum + file.transferSize, 0) || undefined, "page.slowestFile": slow && fileOf(slow.name), "page.slowestFileMs": slow && round(slow.duration) };
  }

  /** Says the view. */
  function close() {
    const { act, how, facts } = view;
    // They went on before what it asked for was there.
    const left = view.ready === undefined && act.open > 0;
    acts.end(act);
    const seen = vitals?.take();
    if (view.apart) return void acts.broken();
    if (away) {
      // Only when there is something to say: most of those who come back only look.
      if (seen?.["vitals.inp"] || seen?.["vitals.cls"]) send({ operation: "page.resumed", ...about(), ...device, ...seen });
      return;
    }
    const { waited = (view.ready ?? act.last) - act.start, ...first } = how === "load" ? (vitals?.load() ?? {}) : {};
    send({
      operation: "page.viewed", ...about(), time: when(act.start), durationMs: round(waited) || undefined,
      "page.how": how === "load" ? loaded().type?.replace("navigate", "load") : how, "page.from": view.from, "page.left": left || undefined,
      // Until they left it, or looked away for the first time.
      "page.stayedMs": Math.round(now() - act.start),
      ...device, ...facts, ...first, ...seen, ...assets(),
      "calls.count": act.calls || undefined, "calls.failed": act.failed || undefined, "calls.broken": acts.broken() || undefined, "calls.slowest": act.slow || undefined, "calls.slowestMs": act.slowest || undefined,
      // With the trace of what each one asked for: a request finds the press behind it, and its visit.
      "page.clicks": view.clicks.length ? view.clicks.map(({ press, ...click }) => ({ ...click, trace: press.act && acts.isSaid(press.act) ? press.act.trace : undefined })) : undefined,
    });
  }
  const about = (): Fields => ({ trace_id: view.act.trace, "route.pattern": routeOf(view), "page.view": view.id });

  const load = acts.begin("load", 0, { trace, parent });
  const { facts } = open("load", load);
  if (trace) facts["page.rendered"] = "server";
  if (document.readyState !== "complete") addEventListener("load", acts.hold(load));
  Object.assign(facts, cameFrom());

  addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    close();
    acts.leave();
    away = true;
  });
  // The browser kept the whole page and shows it again at once.
  addEventListener("pageshow", ({ persisted, timeStamp }) => {
    if (!persisted) return;
    away = false;
    open("back", acts.begin("back", timeStamp), view.route);
  });

  /** They are on another page of the app. */
  function arrive(route?: string, params?: Fields) {
    const from = view.apart ? undefined : routeOf(view);
    const act = next ?? acts.begun() ?? acts.begin("navigation", acts.asked());
    next = undefined;
    close();
    away = document.visibilityState === "hidden";
    knowParams(params);
    open("navigation", act, route, from);
    // Until it is painted.
    const painted = acts.hold(act);
    requestAnimationFrame(() => setTimeout(painted));
  }

  let path = location.pathname;
  const moved = () => {
    if (hasRouter || location.pathname === path) return;
    path = location.pathname;
    arrive();
  };
  for (const name of ["pushState", "replaceState"] as const) {
    const real = history[name];
    history[name] = function (...args) {
      real.apply(this, args);
      moved();
    };
  }
  addEventListener("popstate", moved);

  let first = true;
  return {
    about,
    /** Nothing is said now: also while they leave such a page, since what happens then may still be of it. */
    isApart: () => apart || view.apart,
    /** What is known of this view, for its event. */
    facts: (facts: Fields) => void Object.assign(view.facts, facts),
    pressed(press: Press, testId?: string) {
      if (view.clicks.length < MOST_CLICKS) view.clicks.push({ name: press.says, at: round(now() - view.act.start), testId, press });
    },
    /** For routers: someone asked for a page. What it calls from now on is for that page. `staysOut`: nothing is said of that one. */
    going(params?: Fields, staysOut = false) {
      hasRouter = true;
      apart = staysOut;
      if (first) {
        // They came to it straight away, and what was heard before is of this page too.
        view.apart = view.act.apart = apart;
        if (apart) forget();
        return;
      }
      if (params) knowParams(params);
      next ??= acts.begin("navigation", acts.asked());
      next.apart = apart;
    },
    /** And here it is. `route` is the pattern, as the app wrote it. None when no route is for this address. `path`: as the router has it, when the address says something else. */
    arrived(pattern?: string, params?: Fields, path = location.pathname) {
      hasRouter = true;
      const route = pattern && pageAt(pattern.replace(/\/$/, "") || "/", path);
      if (!first) return arrive(route, params);
      first = false;
      knowParams(params);
      view.route = route;
    },
    /** It went nowhere. */
    stayed() {
      apart = view.apart;
      if (next?.apart) acts.end(next);
      next = undefined;
    },
    close,
  };
}
export type Views = ReturnType<typeof openViews>;

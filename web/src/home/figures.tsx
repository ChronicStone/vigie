import type { ReactNode } from "react";
import type { homeFiguresFn, homeRouteFn } from "@web/fns/home.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";
import { at as moment, change, count, figure, length, read as apart, share } from "@web/lib/say.ts";
import { Answer, Block, Button, ButtonLink, Chart, Figures, Hole, Measure, Menu, MenuItem, Past, PixelIcon, Read, type Asked, type ChartProps, type Figure, type Kind, type Reading, type Values } from "../kit/index.ts";
import { Go } from "@web/lib/go.tsx";
import { toOf } from "@web/lib/subject.ts";
import { AGAINST, SHOWN, type Against, type Shown } from "./choices.ts";
import { useNarrow } from "../kit/media.ts";
import css from "./home.module.css";

type FiguresData = Awaited<ReturnType<typeof homeFiguresFn>>;
type RouteData = Awaited<ReturnType<typeof homeRouteFn>>;
/** Those one route has too. */
export const OF_A_ROUTE: readonly Shown[] = ["requests", "failed", "took"];

const LABELS: Record<Shown, string> = { requests: "Requests", failed: "Error rate", took: "Latency p95", jobs: "Jobs finished", own: "", customers: "Active customers", events: "Events" };

const KINDS: Record<Shown, Kind> = { requests: "browser", failed: "alert", took: "clock", jobs: "run", own: "chart", customers: "person", events: "chart" };

/** What this app has: no jobs, no figure about jobs. One that only sends events of its own has those. With nothing at all, the requests that will come first. */
export function figuresOf(data: FiguresData): Shown[] {
  const jobs = data.totals.finished + data.totals.failedJobs > 0;
  const events = data.totals.events !== null;
  const asked = data.totals.requests > 0 || !(jobs || events || (!data.works && data.totals.own));
  const has: Record<Shown, boolean> = { requests: asked, failed: asked, took: asked, jobs, own: data.totals.own !== null, customers: data.totals.customers > 0, events };
  return SHOWN.filter((id) => has[id]);
}

/** Those of the first visit: an app that answers, works, counts something of its own and has customers. */
export const FIRST: Shown[] = ["requests", "failed", "took", "jobs", "own", "customers"];

/** Those the big chart can draw instead. The one that is pressed takes its place there, and leaves its own to the first. On a phone they stand over the chart, all of them, and it draws the one that is lit. */
export function HomeFigures({ data, ids, shown, onChange }: { data: FiguresData | undefined; /** Those there are, or those there were the last time. */ ids: readonly Shown[]; shown: Shown; onChange: (value: Shown) => void }) {
  const isNarrow = useNarrow();
  const others = isNarrow ? ids : ids.slice(1).map((id) => (id === shown ? ids[0]! : id));
  const said = { label: "This app", value: isNarrow ? shown : null, onChange: (id: string) => onChange(id as Shown) };
  if (!data) return <Figures {...said} waiting figures={others.map((id) => ({ id, label: LABELS[id], trend: true }))} />;
  return <Figures {...said} figures={others.map((id): Figure => ({ id, label: nameOf(data, id), ...read(data, id) }))} />;
}
const nameOf = (data: FiguresData | undefined, id: Shown) => (id === "own" ? (data?.totals.own?.name ?? "") : LABELS[id]);

const short = (n: number): Reading => ({ value: count(n, "short") });
const took = (ms: number) => apart(length(ms));
/** None of none is no share. */
const part = (n: number, of: number): Reading => (of ? apart(share(n / of)) : { value: "\u2013" });
const readRoute = ({ totals }: RouteData, id: Shown): Reading => (id === "requests" ? short(totals.requests) : id === "failed" ? part(totals.failed, totals.requests) : totals.took ? took(totals.took[1]) : { value: "\u2013" });
const level = (n: number): Reading => ({ value: figure(n, "", "short") });

function read(data: FiguresData, id: Shown): Reading & Pick<Figure, "note" | "trend" | "at"> {
  const { totals, requests, step, start } = data;
  const at = (values: Values, say: (value: number) => Reading) => (time: number) => {
    const value = values[Math.floor((time - start) / step)];
    return value == null ? null : say(value);
  };
  const each = (per: number, unit: string) => (value: number): Reading => ({ ...short((value * per) / step), unit });
  const MINUTE = 60_000;
  const note = change(data.changes[id]);
  switch (id) {
    case "requests": return { ...short(totals.requests), note, trend: requests.all, at: at(requests.all, each(MINUTE, "/min")) };
    case "failed": return { ...part(totals.failed, totals.requests), note: totals.requests ? `${count(totals.failed, "short")} of ${count(totals.requests, "short")}` : undefined, trend: requests.share, at: at(requests.share, (value) => part(value, 100)) };
    case "took": return { ...(totals.took ? took(totals.took[1]) : { value: "\u2013" }), note, trend: requests.p95, at: at(requests.p95, took) };
    case "jobs": return { ...short(totals.finished), note, trend: data.jobs.finished, at: at(data.jobs.finished, each(MINUTE, "/min")) };
    case "own": return data.reads ? { ...level(totals.own?.n ?? 0), trend: data.own, at: at(data.own, level) } : { ...short(totals.own?.n ?? 0), note, trend: data.own, at: at(data.own, each(60 * MINUTE, "/h")) };
    case "events": return { ...short(totals.events ?? 0), note, trend: data.events, at: at(data.events, each(MINUTE, "/min")) };
    case "customers": return { ...short(totals.customers), note, trend: data.customers, at: at(data.customers, short) };
  }
}

export const DAY_NAMES: Record<Against, string> = { day: "Yesterday", week: "Last week" };

type Drawing = Pick<ChartProps, "kind" | "series" | "format" | "formatTick" | "combine">;
/** Its lines and their names, with nothing in them yet. */
const EMPTY = { requests: {}, jobs: {}, totals: {} } as FiguresData;
function drawing(data: FiguresData, id: Shown, route: RouteData | null): Drawing {
  const of = route ?? data.requests;
  const { totals } = route ?? data;
  switch (id) {
    // The figures go on to now, the drawing to its last whole step.
    case "requests": return { kind: "count", series: [{ id: "all", label: "All", told: true, tone: 1, values: of.all, whole: totals?.requests }, { id: "4xx", label: "4xx", tone: 3, values: of.refused, whole: totals?.refused }, { id: "5xx", label: "5xx", tone: "bad", values: of.failed, whole: totals?.failed }] };
    case "failed": return { series: [{ id: "failed", label: "Failed", told: true, tone: 1, values: of.share, fill: true }], format: (value) => share(value / 100) };
    // The worst of the steps a mark stands for: the average of several p95 is not one.
    case "took": return { combine: "max", series: [{ id: "p50", label: "p50", tone: 2, values: of.p50, whole: totals?.took?.[0] }, { id: "p95", label: "p95", told: true, tone: 1, values: of.p95, fill: true, whole: totals?.took?.[1] }, { id: "p99", label: "p99", tone: 3, aside: true, values: of.p99, whole: totals?.took?.[2] }], format: length };
    // A run that is tried five times fails five times and finishes once: failed tries are no part of what finished.
    case "jobs": return { combine: "sum", series: [{ id: "finished", label: "Finished", told: true, tone: 1, whole: data.totals.finished, values: data.jobs.finished, fill: true }, { id: "failed", label: "Failed tries", tone: "bad", whole: data.totals.failedJobs, values: data.jobs.failed }] };
    case "own": return data.reads ? { series: [{ id: "own", label: data.totals.own?.name ?? "", told: true, tone: 1, values: data.own, fill: true, whole: data.totals.own?.n }], format: (value) => figure(value, "", "short") } : { kind: "count", series: [{ id: "own", label: data.totals.own?.name ?? "", told: true, tone: 1, values: data.own, whole: data.totals.own?.n }] };
    case "events": return { kind: "count", series: [{ id: "events", label: "Events", told: true, tone: 1, values: data.events, whole: data.totals.events ?? 0 }] };
    case "customers": return { combine: "max", series: [{ id: "customers", label: "Customers", told: true, tone: 1, values: data.customers, fill: true }], format: (value) => count(value, "short") };
  }
}

/** As high as five things that need somebody beside it, so that both rows of the page end at the fold of a laptop. */
const HEIGHT = 305;
/** On a phone, where its figure is the card over it. */
const LOW = 180;
/** The figure that is chosen, over time, over the same hours of another day. `of`: what it is drawn from. */
export function HomeChart({ data, shown, route, of, chip, release, against, onAgainst }: { /** What runs now, and since when. */ release: { version: string; at: number } | null | undefined; data: FiguresData | undefined; shown: Shown; route: RouteData | null; of: Asked<unknown>; chip?: ReactNode; against: Against; onAgainst: (day: Against) => void }) {
  const title = nameOf(data, shown);
  const isNarrow = useNarrow();
  const past = (route ? route.past?.[shown as "requests"] : data?.past?.[shown]) ?? undefined;
  const choice = <Menu align="end" trigger={<Button kind="quiet" caret>{past || !of.data || !data ? <Past>{`vs ${DAY_NAMES[against].toLowerCase()}`}</Past> : `Nothing ${DAY_NAMES[against].toLowerCase()}`}</Button>}>{AGAINST.map((day) => <MenuItem key={day} icon={day === against ? "check" : undefined} onSelect={() => onAgainst(day)}>{DAY_NAMES[day]}</MenuItem>)}</Menu>;
  return (
    <Block kind={KINDS[shown]} title={title || <Hole w={120} />} tag={chip || (shown === "requests" && release && <span className={css.release}><PixelIcon kind="release" plain /><Read as="release">{shortRelease(release.version)}</Read><time>{moment(release.at, "short")}</time></span>)} actions={<>{route && <ButtonLink render={<Go {...toOf({ is: "route", method: route.method, route: route.route })} />}>Open route</ButtonLink>}{choice}</>}>
      <Answer of={of} waiting={<>{!isNarrow && <Measure main />}<Chart waiting title={title} height={isNarrow ? LOW : HEIGHT} {...named(shown)} /></>}>
        {() => data && <>{(!isNarrow || route) && <Whole of={route ? readRoute(route, shown) : read(data, shown)} />}<Chart key={shown} title={title} start={(route ?? data).start} step={(route ?? data).step} height={isNarrow ? LOW : HEIGHT} before={past && { name: DAY_NAMES[against], values: past }} {...drawing(data, shown, route)} /></>}
      </Answer>
    </Block>
  );
}
const Whole = ({ of: { value, unit, note } }: { of: Reading & Pick<Figure, "note"> }) => <Measure main value={value} unit={unit} label={note} />;
const named = (id: Shown) => { const { kind, series } = drawing(EMPTY, id, null); return { kind, series }; };

/** Runs, on their own: work goes on or not, whatever the big chart shows. No figure stands over it, so its legend says both. */
export const JobsChart = ({ data }: { data: FiguresData | undefined }) => (data ? <Chart title="Jobs finished" start={data.start} step={data.step} height={200} {...drawing(data, "jobs", null)} series={drawing(data, "jobs", null).series.map((one) => ({ ...one, told: false }))} /> : <Chart waiting title="Jobs finished" height={200} {...named("jobs")} />);

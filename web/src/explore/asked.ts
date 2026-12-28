import { useMemo, useState } from "react";
import type { AskJson } from "../../../sdk/json/index.ts";
import type { Explored } from "@server/api/explore.ts";
import type { Part } from "@server/api/last.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { exploreFn } from "@web/fns/explore-page.ts";
import { lastOfFn } from "@web/fns/last.ts";
import { type Extra, useScoped } from "@web/lib/api.ts";
import { useScope } from "@web/lib/scope.ts";
import { askOf, calledBy, choiceOnAll, firstWay, readOf, wholeNameOf } from "../question/ask.ts";
import { useMetrics } from "../question/use.ts";
import type { ExploreSearch } from "./search.ts";

/** What an empty address asks: how much each route is used, or the first thing there is. That has an answer at any hour, where the slowest of a quiet route is a few points. */
function firstOf(metrics: readonly Metric[]): AskJson | undefined {
  if (metrics.some(({ key }) => key === "all:requests")) return { from: "all:requests", measure: "count", by: ["method", "route"] };
  const [metric] = metrics;
  return metric && askOf({ metric, how: firstWay(metric), by: null, only: [] });
}

const NONE: readonly string[] = [];
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const WEEK = 7 * DAY;
/** So many lines can be followed on one chart, and their rows leave it its room. */
export const SHOWN = 5;
/** Of all that a table can hold. */
export const ALL = 50;
/** The question of the address, its answer, and all that could be asked in its place. */
export function useAsked({ ask: written, show, only, by, vs, as, top = as === "table" ? ALL : SHOWN }: ExploreSearch, options: { refetchInterval?: false } = {}) {
  const { env, from, to } = useScope();
  const around = { env, from, to };
  // One that was found by typing stays, though the list does not have it.
  const [met, setMet] = useState<readonly Metric[]>([]);
  const { metrics: listed, more, isOlder, missing } = useMetrics(around, written ? [written.from] : NONE);
  const metrics = useMemo(() => (listed && met.length ? [...new Map([...listed, ...met].map((one) => [one.key, one])).values()] : listed), [listed, met]);
  const given = useMemo(() => written ?? (show === undefined && metrics ? firstOf(metrics) : undefined), [written, show, metrics]);
  const asks = { ...(given ? { ask: given } : { show: show ?? "", only, by }), against: vs, top };
  const answer = useScoped(exploreFn, asks, { enabled: given !== undefined || show !== undefined, moves: ["ask", "show", "by", "only", "top", "against"], ...options });
  const old = answer.isPlaceholderData;
  // What was drawn for another question is not what a new one that fails has to say.
  const data = answer.error && old ? undefined : answer.data;
  const ask = given ?? (old ? undefined : data?.asked);
  const choice = useMemo(() => (ask && metrics ? choiceOnAll(ask, metrics) : null), [ask, metrics]);
  /** Nothing here has this name: another can be shown in its place. */
  const gone = !ask && answer.error && show ? show.replace(/^[a-z]+:/, "") : undefined;
  const isKnown = gone !== undefined || ask !== undefined && metrics !== undefined && (choice !== null || !isOlder);
  const drawn = useMemo(() => data && metrics && saidOf(data, metrics), [data, metrics]);
  const isEmpty = data?.lines.length === 0 && data.problem === null && !old;
  const back = useBack(asks, data?.asked.from, isEmpty);
  const before = useMemo(() => back.found && metrics && { ...saidOf(back.found.data, metrics), long: back.found.long, period: back.found.period, last: back.found.last }, [back.found, metrics]);
  return { around, metrics, more, meet: (metric: Metric) => setMet((now) => [...now, metric]), ask, choice, gone, isKnown, answer: { ...answer, ...missing, data: drawn }, data: drawn, before, isLooking: back.isLooking };
}

type Asks = Extra<typeof exploreFn>;
/** What one of them is called, and what tells when the last one came. Of all else, the last line does. */
const ONE = new Map<string, readonly [string, Part]>(Object.entries({
  "all:requests": ["request", "request"], "all:jobs": ["run", "run"], "all:queries": ["query", "query"], "all:calls": ["call", "call"], "all:models": ["call", "call"],
  "all:logs": ["log", "event"], "all:pages": ["view", "event"], "all:clicks": ["click", "event"], "all:visits": ["visit", "event"],
}));
/** "No request in this period" */
export const noneOf = (from: string) => `${ONE.has(from) ? `No ${ONE.get(from)![0]}` : "Nothing"} in this period`;
/** Nothing in this period: what the same question drew over the day that ends with it, else its week, else the day of the last one there is. */
function useBack(asks: Asks, from: string | undefined, isEmpty: boolean) {
  const scope = useScope();
  const { to } = scope;
  const length = to - scope.from;
  // A minute less: the last good answer of a page is looked for by its length, and this is never one of a period.
  const over = (end: number, long: number) => ({ ...asks, from: end - long + MINUTE, to: end });
  const once = { refetchInterval: false, staleTime: Infinity } as const;
  const day = useScoped(exploreFn, over(to, DAY), { ...once, enabled: isEmpty && length < DAY });
  const noDay = isEmpty && (length >= DAY || isNone(day.data));
  const week = useScoped(exploreFn, over(to, WEEK), { ...once, enabled: noDay && length < WEEK });
  const noWeek = noDay && (length >= WEEK || isNone(week.data));
  const newest = useScoped(lastOfFn, { part: ONE.get(from ?? "")?.[1] ?? "event" }, { ...once, enabled: isEmpty });
  const end = newest.data?.last ? newest.data.last + 2 * MINUTE : 0;
  const far = useScoped(exploreFn, over(end, DAY), { ...once, enabled: noWeek && end > 0 });
  const [data, until, long] = noWeek ? [far.data, end, DAY] : noDay ? [week.data, to, WEEK] : [day.data, to, DAY];
  const found = useMemo(() => {
    const last = isEmpty && data && lastOf(data);
    if (!last) return undefined;
    // The minute of the last one of all, when it is in that step: a question that keeps some of them may have an older one.
    const at = newest.data && newest.data.last >= last.from && newest.data.last < last.to ? newest.data.last : last.from;
    return { data, last: { ...last, at }, long, period: [until - long, until] as const };
  }, [isEmpty, data, until, long, newest.data]);
  return { found, isLooking: isEmpty && !found && [day, week, newest, far].some(({ isLoading }) => isLoading) };
}
const isNone = (data: Explored | undefined) => data !== undefined && lastOf(data) === undefined;

/** The last step that held something. */
function lastOf({ lines, start, step }: Explored) {
  const at = Math.max(-1, ...lines.map(({ values }) => values.findLastIndex(Boolean)));
  return at < 0 ? undefined : { from: start + at * step, to: start + (at + 1) * step };
}

export type Said = Explored & { /** With what it is narrowed to and split by: what it is called once it is kept. */ name: string };
/** In the words of the catalog. */
function saidOf(data: Explored, metrics: readonly Metric[]): Said {
  const choice = choiceOnAll(data.asked, metrics);
  const title = choice ? calledBy(choice) : (readOf(data.asked, metrics).called ?? data.title);
  return { ...data, title, name: choice ? wholeNameOf(choice) : title, split: data.split && { ...data.split, label: choice?.by?.label ?? data.split.label }, lines: data.split ? data.lines : data.lines.map((line) => ({ ...line, label: title })) };
}

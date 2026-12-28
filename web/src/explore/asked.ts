import { useMemo, useState } from "react";
import type { AskJson } from "../../../sdk/json/index.ts";
import type { Explored } from "@server/api/explore.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { exploreFn } from "@web/fns/explore-page.ts";
import { useScoped } from "@web/lib/api.ts";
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
/** The question of the address, its answer, and all that could be asked in its place. */
export function useAsked({ ask: written, show, only, by, vs, top }: ExploreSearch, options: { refetchInterval?: false } = {}) {
  const { env, from, to } = useScope();
  const around = { env, from, to };
  // One that was found by typing stays, though the list does not have it.
  const [met, setMet] = useState<readonly Metric[]>([]);
  const { metrics: listed, more, isOlder, missing } = useMetrics(around, written ? [written.from] : NONE);
  const metrics = useMemo(() => (listed && met.length ? [...new Map([...listed, ...met].map((one) => [one.key, one])).values()] : listed), [listed, met]);
  const given = useMemo(() => written ?? (show === undefined && metrics ? firstOf(metrics) : undefined), [written, show, metrics]);
  const answer = useScoped(exploreFn, { ...(given ? { ask: given } : { show: show ?? "", only, by }), against: vs, top }, { enabled: given !== undefined || show !== undefined, moves: ["ask", "show", "by", "only", "top", "against"], ...options });
  const old = answer.isPlaceholderData;
  // What was drawn for another question is not what a new one that fails has to say.
  const data = answer.error && old ? undefined : answer.data;
  const ask = given ?? (old ? undefined : data?.asked);
  const choice = useMemo(() => (ask && metrics ? choiceOnAll(ask, metrics) : null), [ask, metrics]);
  /** Nothing here has this name: another can be shown in its place. */
  const gone = !ask && answer.error && show ? show.replace(/^[a-z]+:/, "") : undefined;
  const isKnown = gone !== undefined || ask !== undefined && metrics !== undefined && (choice !== null || !isOlder);
  const drawn = useMemo(() => data && metrics && saidOf(data, metrics), [data, metrics]);
  return { around, metrics, more, meet: (metric: Metric) => setMet((now) => [...now, metric]), ask, choice, gone, isKnown, answer: { ...answer, ...missing, data: drawn }, data: drawn };
}

export type Said = Explored & { /** With what it is narrowed to and split by: what it is called once it is kept. */ name: string };
/** In the words of the catalog. */
function saidOf(data: Explored, metrics: readonly Metric[]): Said {
  const choice = choiceOnAll(data.asked, metrics);
  const title = choice ? calledBy(choice) : (readOf(data.asked, metrics).called ?? data.title);
  return { ...data, title, name: choice ? wholeNameOf(choice) : title, split: data.split && { ...data.split, label: choice?.by?.label ?? data.split.label }, lines: data.split ? data.lines : data.lines.map((line) => ({ ...line, label: title })) };
}

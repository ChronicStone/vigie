import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { AlertRule } from "@sdk";
import type { AlertPage } from "@server/api/alerts.ts";
import type { Around } from "@server/api/alert-times.ts";
import { alertTimesFn, alertTrialFn } from "@web/fns/alerts.ts";
import { errorStatus, errorText } from "@web/lib/api.ts";
import { useResting } from "@web/lib/resting.ts";
import type { Asked } from "../kit/index.ts";
import { isUnder } from "./limit.ts";
import { hostOf, secondsOf, usualLine } from "./rule.ts";
import { asksOf, failedOver, type Firing, type Hourly, type Measured, spoke, wouldFire } from "./would-fire.ts";

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** What is measured, whatever its limit: the same rule with another one has the same thirty days. */
function measuredOf({ when, window, sigma, unit }: AlertRule): AlertRule {
  if (when.source === "budget") return { when: { ...when, keep: 99 }, above: 100, window, unit };
  return { when, window, unit, ...(sigma ? { sigma } : { above: 0 }) };
}
/** It asks for something that nobody has written yet. */
const isUnfinished = ({ when }: AlertRule) => (when.source === "address" && !hostOf(when.url)) || (when.source === "log-count" && !asksOf(when) && !when.level) || (when.source === "absence" && !when.taskKind);

export type Trial = {
  /** What is drawn. Undefined while it waits. */
  curve: Measured | undefined;
  /** Where its limit is on it. */
  line: number | null;
  /** Where the limit that is kept is, while another one is tried on the same thing. */
  was: number | null;
  /** Each time it is past it. */
  fired: readonly Firing[];
  isWaiting: boolean;
  /** Its question cannot be asked, and why. */
  refused: string | null;
  /** Nothing answered: what to ask again. */
  lost: Asked<unknown> | null;
  /** The same rule in the words of today, when an older version wrote it. */
  asks: AlertRule | null;
};
/** What an alert did, or would have done, in thirty days. The browser counts again while its limit moves, and the server is only asked when what is measured changes. */
export function useTrial(rule: AlertRule | undefined, saved?: AlertPage): Trial {
  const isAddress = rule?.when.source === "address";
  const asks = rule && measuredOf(rule);
  // What an address answered stays its past, whatever a good answer becomes.
  const isSaved = saved !== undefined && rule !== undefined && (isAddress || same(asks, measuredOf(saved.asks ?? saved.rule)));
  const unfinished = !rule || isAddress || isUnfinished(rule);
  const asked = useQuery({ queryKey: ["alert-trial", asks], queryFn: () => alertTrialFn({ data: { rule: asks! } }), enabled: !isSaved && !unfinished, placeholderData: keepPreviousData, staleTime: 60_000 });
  const { data, error, isFetching } = asked;
  const read: { weeks: Measured; hourly: Hourly | null; line: number | null } | undefined = isSaved ? saved : unfinished ? undefined : data;
  const curve = useMemo(() => (read?.hourly ? failedOver(read.hourly) : read?.weeks), [read]);
  const usual = useMemo(() => (curve ? usualLine(curve.values) : null), [curve]);
  const lineOf = (one: AlertRule) => (one.when.source === "budget" ? 100 - one.when.keep : one.sigma ? null : (one.below ?? one.above ?? null));
  const keep = rule?.when.source === "budget" ? rule.when.keep : null;
  const line = !rule ? null : keep !== null ? 100 - keep : rule.sigma ? (read?.line ?? null) : (rule.below ?? rule.above ?? usual);
  const kept = isSaved && !isAddress ? lineOf(saved.asks ?? saved.rule) : null;
  const was = kept === line ? null : kept;
  const under = rule !== undefined && isUnder(rule);
  const hold = secondsOf(rule?.for) * 1000;
  const fired = useMemo(() => (keep !== null ? (read?.hourly ? spoke(read.hourly, keep) : []) : curve && line !== null ? wouldFire(curve, { at: line, under, hold }) : []), [keep, read, curve, line, under, hold]);
  const status = !isSaved && error ? errorStatus(error) : 0;
  // Asked again, its error is gone until the next one: it stays lost until something answers.
  const lost = !isSaved && !unfinished && !data && (status >= 500 || (isFetching && asked.errorUpdateCount > 0)) ? asked : null;
  return { curve, line, was, fired, isWaiting: !isSaved && !unfinished && isFetching && !lost, refused: status && status < 500 ? errorText(error) : null, lost, asks: data?.asks ?? null };
}

const NOTHING: Around = { at: null, customers: null };
/** What stood around each time, asked once the hand rests on a limit. By the moment it began. */
export function useTimes(rule: AlertRule | undefined, spans: readonly { from: number; to: number | null }[]) {
  const wanted = useResting(useMemo(() => JSON.stringify({ rule: rule && { ...rule, notify: undefined, quiet: undefined, condition: undefined }, spans: spans.slice(-500).map(({ from, to }) => ({ from, to })) }), [rule, spans]), 350);
  const asked = JSON.parse(wanted) as { rule: AlertRule; spans: { from: number; to: number | null }[] };
  const { data, isError } = useQuery({ queryKey: ["alert-times", wanted], queryFn: async () => { const found = await alertTimesFn({ data: asked }); return new Map(asked.spans.map(({ from }, i) => [from, found[i]!])); }, enabled: rule !== undefined && asked.spans.length > 0, placeholderData: keepPreviousData, staleTime: 60_000 });
  // Nobody says what stood around: it is left out, since what waits is to come.
  return useMemo(() => data ?? (isError ? new Map(spans.map(({ from }) => [from, NOTHING])) : undefined), [data, isError, spans]);
}

/** The step of a limit pulled by hand: two digits that mean something, and three close to a hundred. */
export const pulled = (rule: AlertRule) => (value: number) => (rule.when.source === "budget" ? Math.round(Math.min(99, Math.max(0.01, value)) * 100) / 100 : Number(value.toPrecision(2)));
/** Before the alert itself came. */
export const NOT_YET: Trial = { curve: undefined, line: null, was: null, fired: [], isWaiting: true, refused: null, lost: null, asks: null };

import { useMemo, useState } from "react";
import type { Metric } from "../../../server/boards/catalog.ts";
import { metricsFn } from "@web/fns/boards.ts";
import { exploreValuesFn } from "@web/fns/explore-page.ts";
import { useFn } from "@web/lib/api.ts";
import type { Choices, QuestionProps } from "../kit/index.ts";
import { has } from "../kit/pick.tsx";
import { calledBy, type Choice, FAIL, firstWay, onlyOf, showing, splitsOf, waysOf } from "./ask.ts";

export type Around = { env: string; from: number; to: number };
/** The name it has in the code, or was sent under: what finds it when it is called something else. */
export const sentAs = (key: string) => (/^(?!all:|made:)[a-z]+:/.test(key) ? key.slice(key.indexOf(":") + 1) : undefined);

/** Everything that can be shown, as the catalog has it. `keys`: what is shown already, whatever else there is. */
export function useMetrics(around: Around, keys: readonly string[] = []) {
  const { data, isPlaceholderData, error, refetch } = useFn(metricsFn, { ...around, ...(keys.length && { keys: [...keys] }) }, { staleTime: 60_000, refetchInterval: false, moves: ["keys"] });
  return { metrics: data?.metrics, more: data?.more ?? false, /** Those of what was shown before: one that has just been asked for may not be among them. */ isOlder: isPlaceholderData, /** It did not come, and nothing can be asked without it. */ missing: data === undefined && error ? { error, refetch } : undefined };
}
const NONE: readonly Metric[] = [];
/** One way to measure one metric, in a list of them all. How many is said where the name alone already stands for its money. */
const AS = " as ";
const wayOf = (metric: Metric, how: string) => ({ id: `${metric.key}${AS}${how}`, label: `${calledBy({ metric, how })}${how === "count" && firstWay(metric) !== "count" ? ", count" : ""}` });
/** `ways`: others to measure it, under each. */
const inGroups = (metrics: readonly Metric[], ways: (metric: Metric) => Choices["items"] = () => []): Choices[] => {
  const all = new Map<string, Choices>();
  for (const metric of metrics) {
    const { key, label, group, description, owner } = metric;
    if (!all.has(group.id)) all.set(group.id, { label: group.label, items: [] });
    all.get(group.id)!.items.push({ id: key, label, also: sentAs(key), ...(description && { note: description }), ...(owner && { aside: owner }) }, ...ways(metric));
  }
  return [...all.values()];
};

type Asks = {
  /** Null: nothing here has words for what is asked. Only another thing can be shown in its place. */
  choice: Choice | null;
  /** What it is called then. */
  called: string;
  metrics: readonly Metric[] | undefined;
  more: boolean;
  around: Around;
  /** Show says how it is measured too, and offers the other ways first: "Requests that fail". Left out, that is a choice of its own. */
  whole?: true;
  onChange: (next: Choice) => void;
  /** One that was looked for on the server is taken. */
  onMeet?: (metric: Metric) => void;
};
/** What `<Question>` asks for, but for what it is held against: the lists behind each part, and what a choice in one of them makes of the others. */
export function useQuestion({ choice, called, metrics: listed = NONE, more, around, whole, onChange, onMeet }: Asks): Omit<QuestionProps, "layout" | "against" | "children"> & { only: NonNullable<QuestionProps["only"]>; by: NonNullable<QuestionProps["by"]> } {
  const [text, setText] = useState("");
  const [typed, setTyped] = useState("");
  const found = useFn(metricsFn, { ...around, q: typed.trim() }, { enabled: more && typed.trim() !== "", staleTime: 60_000, refetchInterval: false });
  const metrics = useMemo(() => (more && typed.trim() && found.data ? [...new Map([...listed, ...found.data.metrics].map((one) => [one.key, one])).values()] : listed), [listed, more, typed, found.data]);
  const metric = choice?.metric;
  const values = useFn(exploreValuesFn, { ...around, show: metric?.key ?? "", ...(text.trim() && { q: text.trim() }) }, { enabled: metric !== undefined, staleTime: 60_000, refetchInterval: false });
  const groups = useMemo(() => {
    if (!whole) return inGroups(metrics);
    const ways = metric ? waysOf(metric) : [];
    const looked = typed.trim();
    // What fails is what people watch: it stands under each. The other ways are found by typing.
    const others = (one: Metric) => (one.key === metric?.key ? [] : waysOf(one).filter(({ value }) => (looked ? value !== firstWay(one) : value === FAIL)).map(({ value }) => wayOf(one, value)).filter(({ label }) => !looked || has(label, looked)));
    return [...(ways.length > 1 ? [{ label: "", items: ways.map(({ value }) => wayOf(metric!, value)) }] : []), ...inGroups(metrics, others)];
  }, [whole, metric, metrics, typed]);
  const splits = choice ? splitsOf(choice) : [];
  const fieldOf = (id: string) => splits.find((field) => field.id === id);
  const take = (id: string) => {
    const cut = id.indexOf(AS);
    const [is, how] = cut < 0 ? [id] : [id.slice(0, cut), id.slice(cut + AS.length)];
    if (how && choice?.metric.key === is) return onChange({ ...choice, how });
    const next = metrics.find(({ key }) => key === is)!;
    onMeet?.(next);
    onChange({ ...(choice ? showing(choice, next) : { metric: next, how: firstWay(next), by: null, only: [] }), ...(how && { how }) });
  };
  return {
    show: { id: choice && whole && waysOf(choice.metric).length > 1 ? `${choice.metric.key}${AS}${choice.how}` : (metric?.key ?? ""), label: choice ? (whole ? calledBy({ metric: choice.metric, how: choice.how }) : choice.metric.label) : called, groups, onChange: take, onTyped: setTyped },
    ...(choice && !whole && !choice.metric.measure && { how: { value: choice.how, options: waysOf(choice.metric), onChange: (how: string) => onChange({ ...choice, how }) } }),
    only: {
      chosen: Object.fromEntries(choice?.only.map(({ field, value }) => [field.id, value]) ?? []), found: values.data ?? [], isLooking: values.isFetching, onSearch: setText,
      onChange: (next) => choice && onChange(onlyOf(choice, Object.entries(next).flatMap(([id, value]) => { const was = choice.only.find((one) => one.field.id === id && one.value === value); const field = metric?.fields.find((one) => one.id === id && one.use === "split"); return was ? [was] : field ? [{ field, value }] : []; }))),
    },
    by: { id: choice?.by?.id, parts: splits, onChange: (id) => choice && onChange({ ...choice, by: (id && fieldOf(id)) || null }) },
  };
}

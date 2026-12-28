import type { AskJson, FilterJson } from "../../../sdk/json/index.ts";
import type { Metric, MetricField } from "../../../server/boards/catalog.ts";
import { aboutAsked, capital } from "../../../server/lib/asked.ts";
import { inKeys } from "../../../server/boards/names.ts";
import { otherOf } from "../../../server/lib/two.ts";

/** A question as people choose it: what is shown, how it is measured, only which, split by what. The same in a chart, in Explore and in an alert. */

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const [one, two] = [Object.entries(a), Object.entries(b)].map((entries) => entries.filter(([, value]) => value !== undefined));
  return one!.length === two!.length && one!.every(([key, value]) => same(value, (b as Record<string, unknown>)[key]));
};
type Named = { names: readonly string[] };
const NUMBERS = new Set(["status", "attempt"]);

/** One value of a field, as a filter. "GET /cart" goes back to its two names. */
export function filterOf({ names: [first, second] }: Named, value: string): FilterJson {
  if (second === undefined) return { [first!]: NUMBERS.has(first!) ? Number(value) : value };
  const cut = value.indexOf(" ");
  return { [first!]: value.slice(0, cut), [second]: value.slice(cut + 1) };
}

/** `as`: a condition that code wrote and that is no single value, "tallio.*". It stays as it was written until another value is chosen. */
export type Kept = { field: MetricField; value: string; as?: FilterJson };
/** `how`: "count", "fail", or a way and a field, "p95 duration". `per`: in each of them, and not in all. */
export type Half = { metric: Metric; how: string; only: Kept[] };
export type Choice = Half & { by: MetricField | null; per?: "request" | "task"; /** The second metric, and what is made of the two. */ other?: Other };
export type Other = Half & { as: Two };
/** A / B, the same in percent, A - B. */
export type Two = "divide" | "percent" | "minus";
type Way = "sum" | "avg" | "p50" | "p95" | "p99" | "max" | "min";
const OF_TIME: Record<Way, string> = { sum: "Total", avg: "Average", p50: "Median", p95: "Slowest 5%", p99: "Slowest 1%", max: "Slowest", min: "Fastest" };
const OF_REST: Record<Way, string> = { sum: "Total", avg: "Average", p50: "Median", p95: "Highest 5%", p99: "Highest 1%", max: "Highest", min: "Lowest" };
const WAYS: Record<"sum" | "spread", readonly Way[]> = { sum: ["sum", "avg", "p50", "p95", "max"], spread: ["avg", "p50", "p95", "p99", "max", "min"] };

/** It is read now and then: how many readings there were says nothing. */
export const isLevel = (key: string) => /^(?:metric|gauge):/.test(key);
const REFUSED: FilterJson = { status: { atLeast: 500 } };
const SERVED: FilterJson = { status: { below: 500 } };
/** How many of them went wrong, or well, out of all. For what ends one way or the other. */
const isJudged = ({ key, fields }: Metric) => !key.startsWith("flow:") && fields.some(({ id }) => id === "outcome");
const isRequest = (key: string) => key === "all:requests" || key.startsWith("route:");
export const FAIL = "fail";
export const WELL = "well";

/** The ways to measure it, each said in one or two words. A metric is its value: there is nothing else to count. */
export function waysOf(metric: Metric): { value: string; label: string; field?: MetricField }[] {
  const { key, fields, measure } = metric;
  if (measure) return [{ value: MADE, label: "Made on screen" }];
  const measured = fields.filter((field): field is MetricField & { use: "sum" | "spread" } => field.use !== "split");
  // "Slowest" says it is a time: only a second one has to be named.
  const named = (field: MetricField) => measured.length > 1 && !(field.kind === "ms" && measured.filter(({ kind }) => kind === "ms").length === 1);
  return [
    ...(isLevel(key) ? [] : [{ value: "count", label: "Count" }]),
    ...(isJudged(metric) ? [{ value: FAIL, label: "That fail" }, { value: WELL, label: "That go well" }] : []),
    ...measured.flatMap((field) => WAYS[field.use].map((way) => { const says = (field.kind === "ms" ? OF_TIME : OF_REST)[way]; return { value: `${way} ${field.id}`, label: named(field) ? `${field.label}, ${lower(says)}` : says, field }; })),
  ];
}
const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
/** A metric that is one number has one way. */
const MADE = "made";
function measureOf(how: string, { key, measure }: Metric): AskJson["measure"] {
  if (measure) return measure;
  if (how === "count") return "count";
  if (how === FAIL) return { share: isRequest(key) ? REFUSED : { outcome: "failed" } };
  if (how === WELL) return { share: isRequest(key) ? SERVED : { outcome: "succeeded" } };
  const cut = how.indexOf(" ");
  return { [how.slice(0, cut)]: how.slice(cut + 1) } as AskJson["measure"];
}
function howOf(measure: AskJson["measure"]): string {
  if (measure === "count") return "count";
  if ("share" in measure) return [REFUSED, { status: { above: 499 } }, { outcome: "failed" }].some((one) => same(one, measure.share)) ? FAIL : [SERVED, { status: { atMost: 499 } }, { outcome: "succeeded" }].some((one) => same(one, measure.share)) ? WELL : "";
  const [way, field] = Object.entries(measure)[0]!;
  return typeof field === "string" ? `${way} ${field}` : "";
}

/** What one looks at first: money when there is some, how slow for a time, otherwise how many. */
export function firstWay({ key, fields, measure }: Metric): string {
  if (measure) return MADE;
  const money = fields.find(({ kind, use }) => kind === "money" && use === "sum");
  if (money) return `sum ${money.id}`;
  if (!isLevel(key)) return "count";
  const [value] = fields;
  return `${value!.use === "sum" ? "sum" : value!.kind === "ms" ? "p95" : "avg"} ${value!.id}`;
}

/** By its key, or by the name it had before. */
export const metricOf = (ask: AskJson, metrics: readonly Metric[]) => metrics.find(({ key }) => key === ask.from) ?? metrics.find(({ key }) => key === inKeys(ask).from);

/** null: whoever wrote it asked something that nothing here has words for. It is still drawn, and kept as it is. */
export function choiceOf(asked: AskJson, metrics: readonly Metric[]): Choice | null {
  const metric = metricOf(asked, metrics);
  const ask = metric && metric.key !== asked.from ? inKeys(asked) : asked;
  const how = metric?.measure ? MADE : howOf(ask.measure);
  if (!metric || !waysOf(metric).some(({ value }) => value === how) || ask.last) return null;
  const splits = metric.fields.filter(({ use }) => use === "split");
  const by = ask.by?.length ? splits.find(({ names }) => same(names, ask.by)) : null;
  const only = keptOf(ask.where ?? [], splits);
  if (by === undefined || !only) return null;
  const second = otherOf(asked);
  if (!second) return { metric, how, by, only, ...(ask.per && { per: ask.per }) };
  const other = choiceOf(second, metrics);
  return other && { metric, how, by, only, other: { metric: other.metric, how: other.how, only: other.only, as: asked.minus ? "minus" : asked.percent ? "percent" : "divide" } };
}
const WHOLE: Readonly<Record<string, readonly [from: string, field: string]>> = { route: ["all:requests", "route"], job: ["all:jobs", "job"], call: ["all:calls", "host"], page: ["all:pages", "page"] };
/** The same, from what it is one of: the failures of one route are "Requests that fail", only that route. What only that one can say stays its own. */
export function choiceOnAll(asked: AskJson, metrics: readonly Metric[]): Choice | null {
  const cut = asked.from.indexOf(":");
  const [is, id] = [asked.from.slice(0, cut), asked.from.slice(cut + 1)];
  const whole = cut > 0 && Object.hasOwn(WHOLE, is) ? WHOLE[is]! : null;
  const own = whole && (is === "route" ? { method: id.slice(0, id.indexOf(" ")), route: id.slice(id.indexOf(" ") + 1) } : { [whole[1]]: id });
  return (whole && choiceOf({ ...asked, from: whole[0], where: [own!, ...(asked.where ?? [])] }, metrics)) ?? choiceOf(asked, metrics);
}

type Condition = NonNullable<AskJson["where"]>[number];
/** Each condition on the field it is about. Null: one of them is about nothing this can be cut by. */
function keptOf(where: readonly Condition[], splits: readonly MetricField[]): Kept[] | null {
  const kept: Kept[] = [];
  for (const each of where) {
    if ("$sql" in each) return null;
    const left = { ...(each as FilterJson) };
    for (const field of splits.toSorted((a, b) => b.names.length - a.names.length)) {
      const [names, last] = [field.names, field.names.at(-1)!];
      const isWhole = names.every((name) => typeof left[name] === "string" || typeof left[name] === "number");
      if (isWhole) kept.push({ field, value: names.map((name) => left[name]).join(" ") });
      else if (Object.hasOwn(left, last)) kept.push({ field, value: saidOf(left[last]), as: Object.fromEntries(names.filter((name) => Object.hasOwn(left, name)).map((name) => [name, left[name]])) as FilterJson });
      else continue;
      for (const name of names) delete left[name];
    }
    if (Object.keys(left).length) return null;
  }
  return kept;
}
const SIGNS: Record<string, (value: string) => string> = { startsWith: (value) => `${value}*`, endsWith: (value) => `*${value}`, contains: (value) => `*${value}*`, not: (value) => `not ${value}`, above: (value) => `over ${value}`, atLeast: (value) => `${value} or more`, below: (value) => `under ${value}`, atMost: (value) => `${value} or less` };
/** "tallio.*", "GET, POST", "not failed": a condition in as few letters as it has. */
function saidOf(value: unknown): string {
  if (Array.isArray(value)) return value.map(saidOf).join(", ");
  if (typeof value !== "object" || value === null) return String(value);
  return Object.entries(value).map(([sign, of]) => SIGNS[sign]?.(saidOf(of)) ?? saidOf(of)).join(", ");
}

/** What is said of a question that no choice here can hold, two fields to split by or SQL for a condition: it is read as it is, never called "All". */
export function readOf(asked: AskJson, metrics: readonly Metric[]): { called?: string; only?: string; by?: string } {
  const [metric, ask] = [metricOf(asked, metrics), inKeys(asked)];
  const only = (ask.where ?? []).map((each) => ("$sql" in each ? "SQL" : saidOf(Object.values(each)))).join(", ");
  const nameOf = (field: string) => metric?.fields.find(({ names }) => names.includes(field))?.label ?? capital(field);
  return { ...(otherOf(asked) ? { called: aboutAsked(asked).watches } : metric && { called: calledBy({ metric, how: howOf(ask.measure) }) }), ...(only && { only }), ...(ask.by?.length && { by: [...new Set(ask.by.map(nameOf))].join(", ") }) };
}

const halfOf = ({ metric, how, only }: Half) => ({ from: metric.key, ...(only.length && { where: only.map(({ field, value, as }) => as ?? filterOf(field, value)) }), measure: measureOf(how, metric) });
export function askOf(choice: Choice, kept: Pick<AskJson, "over" | "top"> = {}): AskJson {
  const { by, per, other } = choice;
  return {
    ...halfOf(choice),
    ...(other && (other.as === "minus" ? { minus: halfOf(other) } : { dividedBy: halfOf(other), ...(other.as === "percent" && { percent: true as const }) })),
    ...(by && { by: by.names, ...(kept.top && { top: kept.top }) }),
    ...(kept.over && { over: kept.over }),
    ...(per && !other && { per }),
  };
}
/** What it can be cut by. Two metrics are only cut by what both have. */
export const splitsOf = ({ metric, other }: Pick<Choice, "metric" | "other">) => metric.fields.filter((field) => field.use === "split" && (!other || other.metric.fields.some(({ id, use }) => id === field.id && use === "split")));
/** Only some of them. What it is narrowed to on screen narrows both, or a part would be divided by the whole. */
export function onlyOf(choice: Choice, only: Kept[]): Choice {
  const { other } = choice;
  if (!other) return { ...choice, only };
  const has = (list: readonly Kept[], { field, value }: Kept) => list.some((one) => one.field.id === field.id && one.value === value);
  const [added, gone] = [only.filter((one) => !has(choice.only, one)), choice.only.filter((one) => !has(only, one))];
  const left = other.only.filter((one) => !has(gone, one) && !added.some(({ field }) => field.id === one.field.id));
  return { ...choice, only, other: { ...other, only: [...left, ...added.filter(({ field }) => other.metric.fields.some(({ id }) => id === field.id))] } };
}
/** With another second metric, or with none again. */
export function withSecond(choice: Choice, other: Other | undefined): Choice {
  const { other: _, per: __, ...rest } = choice;
  if (!other) return rest;
  const next = { ...rest, other };
  return { ...next, by: rest.by && splitsOf(next).some(({ id }) => id === rest.by!.id) ? rest.by : null };
}
/** Another metric in the same place: what it cannot be cut by is let go. A route of requests has its verb: what only knows its path keeps the path. */
export function showing({ how, by, only, other }: Choice, metric: Metric): Choice {
  const has = (field: MetricField) => metric.fields.find(({ id, use }) => id === field.id && use === "split");
  const kept = only.flatMap(({ field, value, as }): Kept[] => {
    const own = has(field);
    if (!own || own.names.length > field.names.length) return [];
    const isShort = own.names.length < field.names.length;
    return [{ field: own, value: isShort ? value.slice(value.indexOf(" ") + 1) : value, ...(as && !isShort && { as }) }];
  });
  const next = { metric, how: waysOf(metric).some(({ value }) => value === how) ? how : firstWay(metric), by: (by && has(by)) ?? null, only: kept };
  return other && !metric.isTwo ? withSecond(next, other) : next;
}
/** The unit its number is said in: "ms", "%", "EUR". */
export function unitOf({ metric, how, other }: Pick<Choice, "metric" | "how" | "other">): string | undefined {
  if (other?.as === "percent") return "%";
  // So much for each of them keeps its unit. Of the same unit, or of two, a ratio has none.
  if (other?.as === "divide" && unitOf(other) !== undefined) return undefined;
  if (how === FAIL || how === WELL) return "%";
  if (metric.measure) return metric.unit;
  const field = waysOf(metric).find(({ value }) => value === how)?.field;
  return field?.kind === "ms" ? "ms" : field?.kind === "percent" ? "%" : (field?.unit ?? undefined);
}

/** "Requests that fail", "Requests, slowest 5%", "Requests": what is shown and how it is measured, in one name. */
export function calledBy({ metric, how, other }: Pick<Choice, "metric" | "how" | "other">): string {
  if (other) return [calledBy({ metric, how }), calledBy(other)].join(other.as === "minus" ? " − " : " / ");
  const way = waysOf(metric).find(({ value }) => value === how);
  if (!way || how === MADE || how === "count") return metric.label;
  return how === FAIL || how === WELL ? `${metric.label} ${lower(way.label)}` : `${metric.label}, ${lower(way.label)}`;
}
/** The same with what it is narrowed to, and split by: "Requests, slowest 5% of GET /cart by route". What it is called once it stands by itself. */
export const wholeNameOf = (choice: Choice): string => `${calledBy(choice)}${choice.only.length ? ` of ${choice.only.map(({ value }) => value).join(", ")}` : ""}${choice.by ? ` by ${choice.by.label.toLowerCase()}` : ""}`;

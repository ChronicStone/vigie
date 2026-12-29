import type { AskJson, FieldJson, Thing, ThingField } from "../../sdk/json/index.ts";
import { metricWords } from "../answers/metric-words.ts";
import type { Part } from "../answers/measures.ts";
import { catalog } from "../api/catalog.ts";
import { heardLately, looking } from "../api/explore.ts";
import type { Actor, ScopeInput } from "../api/http.ts";
import { type MadeMetric, madeMetrics } from "../api/made-metrics.ts";
import { halvesOf, otherOf } from "../lib/two.ts";
import { unitOf } from "../query/unit.ts";
import { isKnown, named } from "../query/vocabulary.ts";
import { asBefore } from "./names.ts";
import { spoken } from "./table.ts";

/** What a chart can show: the catalog, with the questions that people named. */
export type Metric = {
  /** What a question is asked on: its `from`. */
  key: string;
  label: string;
  /** The name of a pixel icon. */
  icon: string;
  description: string | null;
  owner: string | null;
  group: { id: string; label: string };
  fields: MetricField[];
  /** It is one number already: how it is measured is a part of it. */
  measure?: AskJson["measure"];
  /** What that number is in: "ms", "%", "EUR". */
  unit?: string;
  /** Made from two others already: it is not half of a third. */
  isTwo?: true;
};
export type MetricField = Pick<ThingField, "id" | "label" | "kind" | "unit" | "use"> & { /** What a question calls it. "GET /cart" is two names read as one. */ names: string[] };

const YOURS = { id: "yours", label: "From your code" };
const MADE = { id: "made", label: "Made on screen" };
const METRICS = { id: "metrics", label: "Metrics" };
/** The verb is a part of the name of a route. */
const ROUTE = ["method", "route"];

type Here = Awaited<ReturnType<typeof looking>>;
const splitOf = ({ id, label, fields }: Part): MetricField => ({ id, label, kind: "text", use: "split", unit: null, names: [...fields] });
const splitsOf = (here: Here, from: string) => here.parts(from).map(splitOf);
const splitsOfAsk = (here: Here, ask: Pick<AskJson, "from" | "measure">) => here.partsOfAsk(ask).map(splitOf);

/** The number of one made on screen. One for each of another keeps its unit; what is divided by a unit has none. */
function unitOfMade({ bounds: { vocabulary } }: Here, ask: MadeMetric["ask"]): string {
  if (ask.percent) return "%";
  const [one, two] = halvesOf(ask).map((half) => unitOf(half, fieldsOf(vocabulary, half.from)));
  return ask.dividedBy && two ? "" : one!;
}
/** What it was made from may be gone since. */
const fieldsOf = (vocabulary: Here["bounds"]["vocabulary"], from: string) => { try { return named(vocabulary, from, "from").fields; } catch { return {}; } };

/** A metric that was only received: what it was sent with is known by who receives it. */
function received(here: Here, { key, id, label, said, ...thing }: Thing, words: ReturnType<typeof metricWords>): Metric {
  const from = `metric:${id}`;
  const called = said.label === "name" ? (words(id) ?? spoken(id.replaceAll(".", " "))) : label;
  const icon = /^(db|postgres|mysql|redis)/.test(id) ? "database" : /queue|waiting/.test(id) ? "queue" : thing.icon;
  const [value] = thing.fields;
  return { key: from, label: called, icon, description: thing.description, owner: thing.owner, group: METRICS, fields: [...(value ? [{ ...fieldOf(value), label: "", names: ["value"] }] : []), ...(isKnown(here.bounds.vocabulary, from) ? splitsOf(here, from) : [])] };
}
const fieldOf = ({ id, label, kind, unit, use }: ThingField): MetricField => ({ id, label, kind, unit, use, names: [id] });

/** What the definitions of V1 name, until they are applied again. */
function before(here: Here, keys: readonly string[]): Metric[] {
  const { journeys = {}, old, ...now } = here.bounds.vocabulary;
  // One that was moved to the app is only there for the charts that still name it.
  const held = <T>(all: Readonly<Record<string, T>> = {}) => Object.fromEntries(Object.entries(all).filter(([id]) => keys.includes(id)));
  const [signals, flows] = [{ ...held(old?.signals), ...now.signals }, { ...held(old?.flows), ...now.flows }];
  const measured = (from: string) => Object.entries(named(here.bounds.vocabulary, from, "from").fields).flatMap(([id, field]: [string, FieldJson]): MetricField[] => {
    const one = (kind: MetricField["kind"], use: MetricField["use"], unit: string | null = null) => [{ id, label: spoken(id), kind, use, unit, names: [id] }];
    return field.kind === "money" ? one("money", "sum", field.currency ?? null) : field.kind === "duration" ? one("ms", "spread") : field.kind === "number" ? one("count", "sum", field.unit ?? null) : [];
  });
  return [...Object.entries(signals).map(([id, { title }]) => [id, title, "file"] as const), ...Object.entries(flows).map(([id, { title }]) => [id, title, "steps"] as const)]
    .filter(([id]) => !id.includes(":") && !Object.hasOwn(journeys, `flow:${id}`))
    .map(([id, title, icon]) => { const splits = splitsOf(here, id); const taken = new Set(splits.flatMap(({ names }) => names)); return { key: id, label: title ?? spoken(id.replaceAll(".", " ")), icon, description: null, owner: null, group: YOURS, fields: [...measured(id).filter((field) => !taken.has(field.id)), ...splits] }; });
}

const MOST = 200;
export type Metrics = { metrics: Metric[]; /** There are others: what is typed is looked for on the server. */ more: boolean };
/** `keys`: those that are on a board already, whatever else is given. */
export async function metricsHere({ q = "", keys = [], ...input }: ScopeInput & { q?: string; keys?: readonly string[] }, by: Actor): Promise<Metrics> {
  const [here, every, told, held] = await Promise.all([looking(input, by), catalog(input.env, { limit: 1 }), catalog(input.env, { q, limit: MOST }), keys.length ? catalog(input.env, { keys: keys.flatMap((key) => (key.startsWith("metric:") ? ["gauge:", "counter:", "histogram:"].map((is) => key.replace("metric:", is)) : key)) }) : null]);
  const heard = await heardLately(here, input);
  const kinds = new Set(every.groups.map(({ id }) => id));
  // Of what Vigie collects by itself, only what it has something of.
  const isHere = ({ is, id, key }: Thing) => is !== "all" || (id === "pages" || id === "visits" ? kinds.has("page") : id === "clicks" ? kinds.has("click") : heard.has(asBefore({ from: key }).from));
  const old = before(here, keys);
  const oldNames = new Set(old.map(({ key }) => `event:${key}`));
  const words = metricWords(here.metrics);
  const sees = here.bounds.sees.people === "shown";
  const shown = (thing: Thing): Metric[] => {
    if (!isHere(thing) || oldNames.has(thing.key) || thing.is === "address") return [];
    // The catalog remembers those that sent nothing in this period: they are here for the charts that show them already.
    if (thing.from === "vigie" && (thing.is === "gauge" || thing.is === "counter" || thing.is === "histogram")) return isKnown(here.bounds.vocabulary, `metric:${thing.id}`) || keys.includes(`metric:${thing.id}`) ? [received(here, thing, words)] : [];
    const { key, label, icon, description, owner } = thing;
    // What the app defined stands together, unless it said under what: among all that was heard of its kind, nobody would see it.
    const group = thing.from === "yours" && thing.group.id === thing.is ? YOURS : thing.group;
    return [{ key, label, icon, description, owner, group, fields: thing.fields.filter(({ personal }) => sees || !personal).map((field) => (key === "all:requests" && field.id === "route" ? { ...fieldOf(field), names: ROUTE } : fieldOf(field))) }];
  };
  const typed = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (one: Metric) => typed.every((word) => [one.key, one.label, one.description, one.owner, one.group.label].join("\n").toLowerCase().includes(word));
  const made = madeMetrics().map(({ id, label, description, by: owner, ask }): Metric => ({ key: id, label, icon: "chart", description, owner, group: MADE, fields: splitsOfAsk(here, ask), measure: ask.measure, ...((unit) => unit && { unit })(unitOfMade(here, ask)), ...(otherOf(ask) && { isTwo: true as const }) }));
  const all = [...[...made, ...old].filter((one) => found(one) || keys.includes(one.key)), ...told.things.flatMap(shown), ...(held?.things ?? []).flatMap(shown)];
  return { metrics: [...new Map(all.map((one) => [one.key, one])).values()], more: told.more };
}

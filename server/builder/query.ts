import { type Field, type Fields, type KindOf, type Named, type RowOf, type ValueOf, type Visible } from "./field.ts";
import { type Data, type Duration, type FilterJson, type Groups, type Listing, type MeasureJson, type One, type Series } from "../../sdk/json/index.ts";
import { type Ref } from "../../sdk/ref.ts";
import { node, type QuestionNode, type SelectionNode } from "./node.ts";
import { type FieldRef, type Sql } from "./sql.ts";

declare const answers: unique symbol;
/** Something Vigie can answer. `D` is what a measured answer holds. */
export interface Question<D extends Data = Data> {
  readonly [node]: QuestionNode;
  /** Exists for the compiler only. */
  readonly [answers]?: D;
}
export type DataOf<Q extends Question> = Q extends Question<infer D> ? D : never;

// ── Filters ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** On the screen of one thing, a value can come from it: `requests.where({ user: run.user })`. */
type Or<V> = V | Ref<V> | Ref<V | null> | Ref<V | undefined>;
type Range<T> = { above?: Or<T>; below?: Or<T>; atLeast?: Or<T>; atMost?: Or<T> };
/** `true`: not sent. `false`: sent, whatever it says. */
type Missing = { missing: boolean };
type Match<T extends Field, V = NonNullable<ValueOf<T>>> =
  KindOf<T> extends "secret" ? never
  : KindOf<T> extends "duration" ? Range<number | Duration> | Missing
  : KindOf<T> extends "number" | "money" | "reading" | "time" ? Or<V> | readonly V[] | { not: V | readonly V[] } | Range<V> | Missing
  : KindOf<T> extends "flag" ? Or<V> | Missing
  : Or<V> | readonly V[] | { not: V | readonly V[] } | { startsWith: string } | { contains: string } | Missing;
export type Filter<F extends Fields> = { readonly [P in keyof F]?: Match<F[P]> };
/** A plain object, or a condition in SQL with your field names. */
type Condition<F extends Fields> = Filter<F> | ((fields: { readonly [P in Visible<F>]: FieldRef }) => Sql);

// ── Questions ────────────────────────────────────────────────────────────────────────────────────────────────────────

type Measurable = "number" | "money" | "duration" | "reading";
type Groupable = "text" | "id" | "choice" | "flag" | "number";
type Shape = "one" | "groups" | "time";
type Labels<G extends string> = { readonly [K in G]: string | null };
type Shaped<S extends Shape, G extends string> = S extends "one" ? One : S extends "groups" ? Groups<Labels<G>> : Series<Labels<G>>;

export interface Measure<F extends Fields, S extends Shape = "one", G extends string = never> extends Question<Shaped<S, G>> {
  /** One number per value of these fields. */
  by<K extends Named<F, Groupable>>(...names: [K, ...K[]]): Measure<F, S extends "time" ? "time" : "groups", G | K>;
  /** One number per moment. "auto" follows the time on screen. */
  over(step?: "auto" | Duration): Measure<F, "time", G>;
  /** Measures inside each request or task, then keeps the worst: "at most 20 queries per checkout". */
  per(unit: "request" | "task"): Measure<F, S, G>;
  /** Its own period, whatever the screen shows: `.last("28d")`. */
  last(period: Duration): Measure<F, S, G>;
  /** Keeps the largest groups. */
  top(count: number): Measure<F, S, G>;
}

/** Anything made of events: what Vigie records, your signals, and the instances of a flow. */
export interface Queryable<F extends Fields = Fields> {
  readonly [node]: SelectionNode;
  readonly fields: F;
  where(...conditions: Condition<F>[]): Queryable<F>;
  count(): Measure<F>;
  uniq(name: Named<F, Groupable>): Measure<F>;
  sum(name: Named<F, Exclude<Measurable, "reading">>): Measure<F>;
  avg(name: Named<F, Measurable>): Measure<F>;
  min(name: Named<F, Measurable>): Measure<F>;
  max(name: Named<F, Measurable>): Measure<F>;
  p50(name: Named<F, Measurable>): Measure<F>;
  p95(name: Named<F, Measurable>): Measure<F>;
  p99(name: Named<F, Measurable>): Measure<F>;
  /** The percentage of events that match. */
  share(filter: Filter<F>): Measure<F>;
  /** The events themselves, newest first, with these fields. */
  rows<K extends Visible<F>>(...names: [K, ...K[]]): Rows<Pick<RowOf<F>, K | "at" | "trace">>;
}
export interface Rows<Row extends Record<string, unknown>> extends Question<Listing<Row>> {
  /** How many, at most. */
  limit(count: number): Rows<Row>;
  /** Its own period, whatever the screen shows. */
  last(period: Duration): Rows<Row>;
}

type AnyMeasure = Extract<QuestionNode, { measure: unknown }>;
const measured = <F extends Fields, S extends Shape, G extends string>(ask: AnyMeasure): Measure<F, S, G> => ({
  [node]: ask,
  by: (...names) => measured({ ...ask, by: [...(ask.by ?? []), ...names] }),
  over: (over = "auto") => measured({ ...ask, over }),
  per: (per) => measured({ ...ask, per }),
  last: (last) => measured({ ...ask, last }),
  top: (top) => measured({ ...ask, top }),
});

const listed = <Row extends Record<string, unknown>>(ask: Extract<QuestionNode, { rows: unknown }>): Rows<Row> => ({ [node]: ask, limit: (limit) => listed({ ...ask, limit }), last: (last) => listed({ ...ask, last }) });

/** The methods every source of events has. `Self` lets a signal stay a signal once filtered. */
export function queryable<F extends Fields, Self extends Queryable<F>>(selection: SelectionNode, fields: F, again: (selection: SelectionNode) => Self): Omit<Queryable<F>, "where"> & { where(...conditions: Condition<F>[]): Self } {
  const refs = Object.fromEntries(Object.keys(fields).map((name) => [name, { field: name }])) as { [P in Visible<F>]: FieldRef };
  const ask = (measure: MeasureJson) => measured<F, "one", never>({ ...selection, measure });
  return {
    [node]: selection,
    fields,
    where: (...conditions) => again({ ...selection, where: [...selection.where, ...conditions.map((condition) => (typeof condition === "function" ? condition(refs)[node] : (condition as FilterJson)))] }),
    count: () => ask("count"),
    uniq: (uniq) => ask({ uniq }),
    sum: (sum) => ask({ sum }),
    avg: (avg) => ask({ avg }),
    min: (min) => ask({ min }),
    max: (max) => ask({ max }),
    p50: (p50) => ask({ p50 }),
    p95: (p95) => ask({ p95 }),
    p99: (p99) => ask({ p99 }),
    share: (share) => ask({ share: share as FilterJson }),
    rows: (...rows) => listed({ ...selection, rows }),
  };
}

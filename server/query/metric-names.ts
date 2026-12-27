import { type AskJson, type SelectionJson, type SignalJson } from "../../sdk/json/index.ts";
import { otherOf } from "../lib/two.ts";
import { type Bounds } from "./bounds.ts";

type Vocabulary = Bounds["vocabulary"];
/** A metric that was received, or that a question names, and what it was sent with. */
type Metric = { name: string; unit?: string; attributes: readonly string[] };

/**
 * A metric needs no definition to be asked about: its name is `metric:orders.paid`, and what it was sent with is `@region`.
 * What a definition says of it is kept, and adds to that.
 */
export function withMetrics(vocabulary: Vocabulary, metrics: readonly Metric[]): Vocabulary {
  const named = metrics.map(({ name, unit, attributes }): [string, SignalJson] => {
    const id = `metric:${name}`;
    const own = vocabulary.signals[id] ?? vocabulary.old?.signals[id];
    const known = {
      // Whether it adds up is for whoever asks to say: a level and a counter have the same name here.
      value: { kind: "number" as const, attribute: "metric.value", ...(unit && { unit }) },
      ...Object.fromEntries(attributes.map((attribute) => [`@${attribute}`, { kind: "text" as const, attribute }])),
    };
    return [id, { from: "metrics", where: [{ name }], ...own, fields: { ...known, ...own?.fields } }];
  });
  return named.length ? { ...vocabulary, signals: { ...vocabulary.signals, ...Object.fromEntries(named) } } : vocabulary;
}

/** The same, from the question alone: an alert is checked without looking up what is received. */
export function withItsMetric(vocabulary: Vocabulary, asked: SelectionJson & Pick<AskJson, "by" | "dividedBy" | "minus">): Vocabulary {
  const other = otherOf(asked);
  return ofHalf(other ? ofHalf(vocabulary, { ...other, by: asked.by }) : vocabulary, asked);
}
function ofHalf(vocabulary: Vocabulary, { from, where = [], by = [] }: SelectionJson & Pick<AskJson, "by">): Vocabulary {
  if (!from.startsWith("metric:")) return vocabulary;
  const names = [...by, ...where.flatMap((one) => Object.keys(one))].filter((name) => name.startsWith("@"));
  return withMetrics(vocabulary, [{ name: from.slice("metric:".length), attributes: [...new Set(names)].map((name) => name.slice(1)) }]);
}

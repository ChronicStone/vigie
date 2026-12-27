import { type ConditionJson, type Duration, type Groups, type MonitorJson, type One } from "../../sdk/json/index.ts";
import { made } from "./made.ts";
import { node } from "./node.ts";
import { type Question } from "./query.ts";

type Telling = Omit<MonitorJson, "watch" | "when" | "notify"> & { notify?: string | readonly string[] };
/** The last five minutes, unless `within` says otherwise. */
type Recent = { within?: Duration; /** Stays quiet until this many events were measured. */ atLeast?: number };
export type Condition =
  /** A number, or how long: "2s". */
  | ({ above: number | Duration } & Recent)
  | ({ below: number | Duration } & Recent)
  /** Far above its own last seven days. */
  | { unusual: "a little" | "clearly" | "very"; within?: Duration }
  /** A percentage to keep over a period. It has a budget, and warns when the budget goes too fast. */
  | { keep: number; over: Duration };

export interface MonitorDefinition {
  readonly vigie: "monitor";
  readonly id: string;
  readonly watch: Question;
  readonly when: ConditionJson;
  readonly options: Telling;
}
const CONDITION = new Set(["above", "below", "unusual", "keep", "within", "over", "atLeast"]);

const UNITS = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** What takes time is measured in milliseconds. */
function limit(id: string, value: number | Duration, watch: Question): number {
  if (typeof value === "number") return value;
  const { measure } = watch[node] as { measure?: unknown };
  if (measure === "count" || (typeof measure === "object" && measure !== null && ("share" in measure || "uniq" in measure))) throw new Error(`The monitor "${id}" counts, and "${value}" is a time. Write a number.`);
  return Number.parseFloat(value) * UNITS[value.replace(/^[\d.]+/, "") as keyof typeof UNITS];
}

/** Tells people when a number is not what it should be. With `.by()`, each group is watched on its own. */
export function monitor(id: string, watch: Question<One | Groups>, options: Condition & Telling): MonitorDefinition {
  const pick = (condition: boolean) => Object.fromEntries(Object.entries(options).filter(([key]) => CONDITION.has(key) === condition));
  const when = { ...("keep" in options ? {} : { within: "5m" }), ...pick(true), ...("above" in options && { above: limit(id, options.above, watch) }), ...("below" in options && { below: limit(id, options.below, watch) }) } as ConditionJson;
  return made({ vigie: "monitor", id, watch, when, options: pick(false) as Telling });
}

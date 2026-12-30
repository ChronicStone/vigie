import type { AskJson } from "../../sdk/json/index.ts";
import { halvesOf } from "../lib/two.ts";

/** Whether the parts of its answer make the whole. A share of each does not. */
export const addsUp = (ask: Pick<AskJson, "from" | "measure" | "dividedBy" | "minus">) => !ask.dividedBy && halvesOf(ask).every(({ measure }) => measure === "count" || (typeof measure === "object" && "sum" in measure));

/** Whether it counts, so that it only grows until its step is over: different ones too, though they do not add up. */
export const grows = (ask: Pick<AskJson, "from" | "measure" | "dividedBy" | "minus">) => addsUp(ask) || (!ask.dividedBy && !ask.minus && typeof ask.measure === "object" && "uniq" in ask.measure);

/**
 * Whether several steps, read as one, say the highest of them. The same customer comes back an hour later, so two counts of different ones make neither a sum nor a mean,
 * and the average of a p95 is not a p95. The highest is one that was measured.
 */
export const readByHighest = ({ measure, dividedBy }: Pick<AskJson, "measure" | "dividedBy">) => !dividedBy && typeof measure === "object" && /^(?:uniq|max|p\d\d)$/.test(Object.keys(measure)[0]!);

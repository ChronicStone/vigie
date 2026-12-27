import { type Answer, type QueryJson } from "../../sdk/json/index.ts";
import { type Bounds } from "./bounds.ts";
import { Meter } from "./meter.ts";
import { prepare } from "./prepare.ts";
import { Refused } from "./refused.ts";

/**
 * Answers any question, within its bounds.
 * It never throws for a question that is wrong or a store that is away: that is the "failed" state, which holds no number.
 */
export async function answer(query: QueryJson, bounds: Bounds): Promise<Answer> {
  try {
    const prepared = prepare(query, bounds);
    const meter = new Meter(bounds);
    const data = await prepared(meter);
    return typeof data === "string" ? { state: "no data", because: data, cost: meter.cost } : { state: "measured", data, cost: meter.cost };
  } catch (error) {
    if (error instanceof Refused) return { state: "failed", problem: error.problem };
    throw error;
  }
}

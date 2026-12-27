import type { AskJson } from "../../sdk/json/index.ts";
import { halvesOf } from "../lib/two.ts";

/** Whether the parts of its answer make the whole. A share of each does not. */
export const addsUp = (ask: Pick<AskJson, "from" | "measure" | "dividedBy" | "minus">) => !ask.dividedBy && halvesOf(ask).every(({ measure }) => measure === "count" || (typeof measure === "object" && "sum" in measure));

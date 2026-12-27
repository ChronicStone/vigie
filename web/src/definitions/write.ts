import { money } from "@web/lib/say.ts";
import { type Meaning, written } from "@web/lib/write.ts";
import { compactTick } from "../kit/chart/format.ts";

export { NUMBERS, written } from "@web/lib/write.ts";

/** These change with the size: 2000 MB is 2 GB, and not "2K". */
const SIZES = new Set(["%", "By", "MB"]);
/** On an axis, as short as it goes: "$4", "100K". The title says of what. */
export const tickOf = (meaning: Meaning) => (value: number) => {
  if (meaning.kind === "money" && meaning.currency) return money(value, meaning.currency, "short");
  return meaning.kind === "duration" || SIZES.has(meaning.unit ?? "") ? written(value, meaning) : compactTick(value);
};

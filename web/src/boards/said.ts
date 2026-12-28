import type { Meaning } from "../../../server/boards/draw.ts";
import * as say from "@web/lib/say.ts";
import type { AskJson } from "../../../sdk/json/index.ts";
import type { Look, Tile } from "../../../server/boards/board.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { inKeys } from "../../../server/boards/names.ts";
import { metricOf } from "../question/ask.ts";
import type { Op } from "../../../server/boards/steps.ts";

const DRAWN: Record<Look, string> = { lines: "Line", bars: "Bars", area: "Area", number: "Figure", top: "Top list", table: "Table", spread: "Spread" };
const partOf = (ask: AskJson, metrics: readonly Metric[]) => metricOf(ask, metrics)?.fields.find(({ names }) => names.join() === ask.by?.join() || names.join() === inKeys(ask).by?.join())?.label ?? ask.by?.join(" ") ?? "";

/** What was done to one chart, in one to three words: "Added", "Split by engine". */
export function saidOf(op: Op, was: Tile | undefined, metrics: readonly Metric[]): string {
  switch (op.do) {
    case "add": return "Added";
    case "move": return "Moved";
    case "size": return "Resized";
    case "remove": return "Removed";
    case "set": {
      const { ask, as, title, limit, against } = op.to;
      if (ask) return ask.by?.length && !(was && "ask" in was && was.ask.by?.join() === ask.by.join()) ? `Split by ${partOf(ask, metrics).toLowerCase()}` : "Changed";
      if (as) return DRAWN[as];
      if (title) return "Renamed";
      return limit !== undefined ? "Limit" : against !== undefined ? "Against" : "Changed";
    }
    default: return "Changed";
  }
}

/** The name of a figure when it comes after it: "12 errors", "1 receipt made", "34.4K queries". A short name in capitals stays one: "CPU now". */
export function afterOf(name: string, value: number | null, { kind, unit }: Meaning): string {
  const [first = "", ...rest] = name.split(" ");
  const said = /^\p{Lu}(?!\p{Lu})/u.test(first) ? first[0]!.toLowerCase() + first.slice(1) : first;
  const isCount = value !== null && !unit && kind !== "duration" && kind !== "money";
  const word = isCount ? say.noun(value, said.replace(/ies$/, "y").replace(/(?<![su])s$/, ""), said === "error" ? "errors" : said) : said;
  return [word, ...rest].join(" ");
}

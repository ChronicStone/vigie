import type { AskJson } from "../../../sdk/json/index.ts";
import type { AskTile, Look, Tile } from "../../../server/boards/board.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { addsUp } from "../../../server/answers/adds-up.ts";
import { otherOf } from "../../../server/lib/two.ts";
import { askOf, calledBy, type Choice, firstWay, isLevel } from "../question/ask.ts";

/** Which drawings say something about this question. */
export function looksFor(tile: Tile): Look[] {
  if ("sql" in tile) return ["lines", "bars", "area", "top", "table"];
  const { by, measure, from } = tile.ask;
  const isTwo = otherOf(tile.ask) !== undefined;
  const sized = typeof measure === "object" && ["p50", "p95", "p99", "avg"].some((how) => how in measure) && !isLevel(from) && !isTwo;
  return ["lines", ...(addsUp(tile.ask) ? (["bars", "area"] as const) : []), ...(by?.length ? (["top", "table"] as const) : sized ? (["spread"] as const) : [])];
}
/** The same chart with another question. It is drawn as lines when the old way no longer says anything. */
export function asking(tile: AskTile, ask: AskJson): AskTile {
  const next = { ...tile, ask };
  return tile.as === "number" || looksFor(next).includes(tile.as) ? next : { ...next, as: "lines" };
}

/** What a chart is called until someone gives it a name: "First byte, slowest 5%", "Requests by route". */
export function namedAfter(choice: Choice, as: Look): string {
  const { metric, how, by } = choice;
  if (choice.other) return calledBy(choice);
  if (as === "top" || as === "table") return `${metric.label}${by ? ` by ${by.label.toLowerCase()}` : ""}`;
  return how.startsWith("sum ") || how.startsWith("avg ") ? metric.label : calledBy(choice);
}
/** The chart a metric makes when it is taken from the rail. */
export function tileFor(metric: Metric, id: string): AskTile {
  const choice: Choice = { metric, how: firstWay(metric), by: null, only: [] };
  return { id, title: namedAfter(choice, "lines"), as: "lines", ask: askOf(choice) };
}

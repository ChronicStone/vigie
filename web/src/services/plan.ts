import { at } from "@web/lib/say.ts";
export { toCome } from "../kit/index.ts";

const AMOUNT = /^([<>]?[\d.,]+[KMBT]?)(%|[ \u00a0]\D+)$/;
/** What it was, without the unit it still has. */
function bare(before: string, after: string) {
  const [, amount, unit] = AMOUNT.exec(before) ?? [];
  return unit !== undefined && unit === AMOUNT.exec(after)?.[2] ? amount! : before;
}
/** What a change was, and what it is: "12 → 40 ms". */
export const arrow = (before: string, after: string) => (before === after ? after : `${bare(before, after)} → ${after}`);
/** Beside the figure: "393 ms was 369". */
export const was = (before: string, after: string) => `was ${bare(before, after)}`;

/** "new at 14:02" today, "new on 25 Dec" before. */
export function newAt(time: number) {
  const said = at(time);
  return `new ${said.includes(":") ? "at" : "on"} ${said}`;
}

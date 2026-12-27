import { at } from "@web/lib/say.ts";
export { toCome } from "../kit/index.ts";

/** What a change was, and what it is: "12 ms → 40 ms". */
export const arrow = (before: string, after: string) => `${before} → ${after}`;

/** "new at 14:02" today, "new on 25 Dec" before. */
export function newAt(time: number) {
  const said = at(time);
  return `new ${said.includes(":") ? "at" : "on"} ${said}`;
}

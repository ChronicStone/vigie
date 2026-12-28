import type { Meaning } from "../../../server/boards/draw.ts";
import { noun } from "@web/lib/say.ts";

/** The name of a figure when it comes after it: "12 errors", "1 receipt made", "34.4K queries". A short name in capitals stays one: "CPU now". */
export function afterOf(name: string, value: number | null, { kind, unit }: Meaning): string {
  const [first = "", ...rest] = name.split(" ");
  const said = /^\p{Lu}(?!\p{Lu})/u.test(first) ? first[0]!.toLowerCase() + first.slice(1) : first;
  const isCount = value !== null && !unit && kind !== "duration" && kind !== "money";
  const word = isCount ? noun(value, said.replace(/ies$/, "y").replace(/(?<![su])s$/, ""), said === "error" ? "errors" : said) : said;
  return [word, ...rest].join(" ");
}

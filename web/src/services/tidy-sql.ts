import { sqlLines } from "../kit/index.ts";

/** A statement as people write it: quotes only where they matter, keywords in small letters. Copying it always gives the original. */
const KEYWORDS = /\b(select|distinct|from|where|and|or|not|in|any|all|is|null|as|on|join|left|right|inner|outer|full|cross|lateral|group|order|by|having|limit|offset|insert|into|values|update|set|delete|returning|with|recursive|union|except|intersect|for|share|skip|locked|nowait|conflict|do|nothing|exists|between|like|ilike|case|when|then|else|end|asc|desc|nulls|first|last|over|partition|filter|using|true|false)\b/gi;
export const tidySql = (statement: string) =>
  statement
    .trim()
    .split(/('(?:''|[^'])*')/)
    .map((part, index) => (index % 2 ? part : part.replace(/(["`])([a-z_][a-z0-9_]*)\1/g, "$2").replace(KEYWORDS, (word) => word.toLowerCase())))
    .join("");

/** So many letters stand on one line of the block: a longer line goes on under itself, and counts for two. */
const WIDE = 50;
/** The first lines of a statement, as many as there is room for. `most` left out: all of it. */
export function cutOf(statement: string, most = Infinity) {
  const all = sqlLines(tidySql(statement)).split("\n");
  const kept: string[] = [];
  let lines = 0;
  for (const line of all) {
    const takes = Math.max(1, Math.ceil(line.length / WIDE));
    if (kept.length && lines + takes > most) break;
    kept.push(line);
    lines += takes;
  }
  const isCut = kept.length < all.length;
  return { lines: Math.min(lines, most), isCut, text: `${kept.join("\n")}${isCut ? " \u2026" : ""}` };
}

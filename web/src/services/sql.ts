import { doesOf, shortInsert } from "../../../server/lib/said-calls.ts";

/** A statement as people write it: quotes only where they matter, keywords in small letters. Copying it always gives the original. */
const KEYWORDS = /\b(select|distinct|from|where|and|or|not|in|any|all|is|null|as|on|join|left|right|inner|outer|full|cross|lateral|group|order|by|having|limit|offset|insert|into|values|update|set|delete|returning|with|recursive|union|except|intersect|for|share|skip|locked|nowait|conflict|do|nothing|exists|between|like|ilike|case|when|then|else|end|asc|desc|nulls|first|last|over|partition|filter|using|true|false)\b/gi;
export const tidySql = (statement: string) =>
  statement
    .trim()
    .split(/('(?:''|[^'])*')/)
    .map((part, index) => (index % 2 ? part : part.replace(/(["`])([a-z_][a-z0-9_]*)\1/g, "$2").replace(KEYWORDS, (word) => word.toLowerCase())))
    .join("");

/** On one line of a list: what it reads and how it finds it. Its columns say little, and push the rest out of sight. */
export const shortSql = (statement: string) => shortInsert(tidySql(statement).replace(/\s+/g, " ").replace(/^(select) .*? (?=from )/, "$1 "));

/** A statement goes on with one of these words, and what stands before the first of them is what it does, and where. */
const PART = / (?=(?:where|from|(?:left |right |inner |full |cross )?join|and|or|group by|order by|having|limit|offset|for|returning|union)\b)/;
/** They say how the answer comes, not which one it is. */
const SAYS_LITTLE = /^(?:order by|limit|offset|returning|group by|for)\b/;
/** A cut never leaves half a condition: `state =`, or `and`. */
const UNENDED = / (?:[=<>!@]+|\S+,|and|or|in|as|set|by|where|left|right|inner|full|cross)$/;
/**
 * The same, in so many letters: `select from price … list_id = $2`. It gives way in its middle: two of one table begin
 * the same way, and the last thing they ask says which is which.
 */
export function sqlWithin(statement: string, letters: number): string {
  const whole = shortSql(statement);
  if (whole.length <= letters) return whole;
  const named = /^with (?:recursive )?\S+/.exec(whole)?.[0];
  if (named) return `${named} … from ${doesOf(statement).table}`;
  const [first = "", ...parts] = whole.split(PART);
  const from = /^(?:select|delete)$/.test(first) ? parts.shift() : undefined;
  const start = from ? `${first} ${from.replace(/ (?:as )?\w+$/, (alias) => (/^from \S+$/.test(from) ? alias : ""))}` : first.split(" ").slice(0, first.startsWith("update ") ? 2 : 3).join(" ");
  while (parts.length > 1 && SAYS_LITTLE.test(parts.at(-1)!)) parts.pop();
  const last = parts.at(-1)?.replace(/^(?:and|or|left|right|inner|full|cross) /, "").replace(/^(join \S+) .*$/, "$1") ?? "";
  // After the three dots its first word says nothing that is not seen.
  const end = [last, last.replace(/^where /, "")].find((one) => one && start.length + 3 + one.length <= letters);
  const middle = whole.slice(start.length, end ? whole.lastIndexOf(end) : undefined).trim();
  let begin = start;
  for (const word of middle.split(" ").filter(Boolean)) {
    if (begin.length + word.length + 1 + (end ? end.length + 3 : 2) > letters) break;
    begin += ` ${word}`;
  }
  while (begin.length > start.length && UNENDED.test(begin)) begin = begin.replace(UNENDED, "");
  if (!end) return `${begin} …`;
  return begin.length === start.length + middle.length + 1 || !middle ? `${begin} ${end}` : `${begin} … ${end}`;
}

/** "SELECT price": its verb and its table, for a title. */
export const titleOfStatement = ({ statement, table }: { statement: string; table: string }) => {
  const does = doesOf(statement);
  return `${does.verb || "Query"} ${does.table || table}`.trim();
};

const FROM: Partial<Record<string, string>> = { SELECT: "select from", INSERT: "insert into", DELETE: "delete from" };
/** The same as code, for the page of one: "select from price". */
export function codeOfStatement(one: { statement: string; table: string }) {
  const does = doesOf(one.statement);
  const table = does.table || one.table;
  return does.verb && table ? `${FROM[does.verb] ?? does.verb.toLowerCase()} ${table}` : titleOfStatement(one);
}

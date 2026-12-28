import type { Filter } from "@server/api/logs.ts";

/** What the search bar reads as `field, sign, value`: the same signs as `parseSearch` on the server. */
export const TERM = /^([\w.-]+)(>=|<=|!=|!~|=|:|>|<|\^|~)(.*)$/;
export const wordsOf = (text: string): string[] => text.match(/(?:[^\s"]+|"[^"]*"?)+/g) ?? [];

/** The words looked for in the text itself, to mark them where they are. */
export const plainWords = (text: string) => { const plain = wordsOf(text).filter((word) => !TERM.test(word)).map((word) => word.replaceAll('"', "")).join(" ").trim(); return plain ? [plain] : []; };

const worded = (value: string) => (/[\s"]/.test(value) || value === "*" ? `"${value.replaceAll('"', "")}"` : value);
export const termOf = (field: string, value: string) => `${field}:${worded(value)}`;
export const hasTerm = (text: string, term: string) => wordsOf(text).includes(term);
/** Adds a filter, or takes it off when it is there. A field has one value at a time: another one takes its place. */
export function toggled(text: string, field: string, value: string) {
  const term = termOf(field, value);
  const others = wordsOf(text).filter((word) => !word.startsWith(`${field}:`));
  return (hasTerm(text, term) ? others : [...others, term]).join(" ");
}
/** Leaves out what has it. */
export const without = (text: string, field: string, value: string) => { const term = `${field}!=${worded(value)}`; return [...wordsOf(text).filter((word) => word !== term && word !== termOf(field, value)), term].join(" "); };

/** Adds a word looked for in the text, or takes it off. */
export const withWord = (text: string, value: string) => { const word = worded(value); const words = wordsOf(text); return (words.includes(word) ? words.filter((one) => one !== word) : [...words, word]).join(" "); };

const SIGNS: Partial<Record<Filter["op"], string>> = { is: ":", not: "!=", contains: "~", not_contains: "!~", starts: "^", gt: ">", gte: ">=", lt: "<", lte: "<=" };
/** The filters of V1, still in links people kept, as they are typed today. */
export const asText = (filters: readonly Filter[]) => filters.map(({ field, op, values }) => (op === "exists" ? `${field}:*` : op === "missing" ? `${field}!=*` : `${field}${SIGNS[op]}${worded(values[0] ?? "")}`)).join(" ");

import type { Filter } from "@server/api/logs.ts";

/** What the search bar reads as `field, sign, value`: the same signs as `parseSearch` on the server. */
export const TERM = /^([\w.-]+|"(?:\\"|[^"])+")(>=|<=|!=|!~|=|:|>|<|\^|~)(.*)$/s;
export const wordsOf = (text: string): string[] => text.match(/(?:[^\s"]+|"(?:\\"|[^"])*"?)+/g) ?? [];

/** The words looked for in the text itself, to mark them where they are. */
export const plainWords = (text: string) => { const plain = wordsOf(text).filter((word) => !TERM.test(word)).map((word) => word.replaceAll('"', "")).join(" ").trim(); return plain ? [plain] : []; };

const quoted = (text: string) => `"${text.replaceAll('"', '\\"')}"`;
const worded = (value: string) => (/[\s"]/.test(value) || value === "*" ? quoted(value) : value);
const named = (field: string) => (/^[\w.-]+$/.test(field) ? field : quoted(field));
export const termOf = (field: string, value: string) => `${named(field)}:${worded(value)}`;
/** An address has no room for a stack or a long statement: how such a value begins is enough to find it again. */
const LONG = 300;
/** What keeps the lines whose field has this very value. */
export function exactly(field: string, value: string) {
  if (value.length <= LONG && !/[\r\n]/.test(value)) return termOf(field, value);
  const begins = value.split(/[\r\n]+/).find((line) => line.trim())!.slice(0, LONG);
  return `${named(field)}${value.startsWith(begins) ? "^" : "~"}${worded(begins)}`;
}
export const hasTerm = (text: string, term: string) => wordsOf(text).includes(term);
/** Adds a filter, or takes it off when it is there. A field has one value at a time: another one takes its place. */
export function toggled(text: string, field: string, value: string) {
  const term = termOf(field, value);
  const others = wordsOf(text).filter((word) => !word.startsWith(`${named(field)}:`));
  return (hasTerm(text, term) ? others : [...others, term]).join(" ");
}
/** The filters of a search, apart from the words that are looked for in the text. */
export function split(text: string) {
  const words = wordsOf(text);
  return { filters: words.filter((word) => TERM.test(word)), words: words.filter((word) => !TERM.test(word)).join(" ") };
}
/** A filter as it is read: `"user name"!="Ada L"` is "user name !=" and "Ada L". */
export function saidOf(term: string) {
  const [, field = "", sign = "", value = ""] = TERM.exec(term) ?? [];
  const plain = (text: string) => (/^".*"$/s.test(text) ? text.slice(1, -1).replaceAll('\\"', '"') : text);
  return { of: sign === ":" || sign === "=" ? plain(field) : `${plain(field)} ${sign}`, value: plain(value) };
}
/** The same for the value of a line that is read: a long one is known by how it begins. */
export function narrowed(text: string, field: string, value: string) {
  const [term, words] = [exactly(field, value), wordsOf(text)];
  if (words.includes(term)) return words.filter((word) => word !== term).join(" ");
  return [...words.filter((word) => !word.startsWith(`${named(field)}:`)), term].join(" ");
}
/** Leaves out what has it. */
export function without(text: string, field: string, value: string) {
  const [is, name] = [exactly(field, value), named(field)];
  const sign = is.charAt(name.length);
  const term = `${name}${sign === ":" ? "!=" : "!~"}${is.slice(name.length + 1)}`;
  return [...wordsOf(text).filter((word) => word !== term && word !== is), term].join(" ");
}

/** The one kind of event a search keeps, when it keeps one: `kind:request`. A line of text is no kind. */
export function kindIn(text: string) {
  const [term, ...others] = wordsOf(text).filter((word) => /^kind[:=]/.test(word));
  const kind = term && !others.length ? saidOf(term).value : "";
  return ["", "log", "operation", "*"].includes(kind) ? undefined : kind;
}
/** The rest of what is asked of that kind. */
export const besideKind = (text: string) => wordsOf(text).filter((word) => !/^kind[:=]/.test(word)).join(" ");

/** Adds a word looked for in the text, or takes it off. */
export const withWord = (text: string, value: string) => { const word = worded(value); const words = wordsOf(text); return (words.includes(word) ? words.filter((one) => one !== word) : [...words, word]).join(" "); };

const SIGNS: Partial<Record<Filter["op"], string>> = { is: ":", not: "!=", contains: "~", not_contains: "!~", starts: "^", gt: ">", gte: ">=", lt: "<", lte: "<=" };
/** The filters of V1, still in links people kept, as they are typed today. */
export const asText = (filters: readonly Filter[]) => filters.map(({ field, op, values }) => (op === "exists" ? `${field}:*` : op === "missing" ? `${field}!=*` : `${field}${SIGNS[op]}${worded(values[0] ?? "")}`)).join(" ");

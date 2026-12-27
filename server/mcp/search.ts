import { asName, asNames } from "../lib/as-name.ts";
import { ownNames } from "../lib/own-names.ts";
import { cuts } from "../api/log-search.ts";
import { filterSql, HOT, logFacet, logFields, saysSql, type Filter, type LogOp } from "../api/logs.ts";
import { closest, suggest } from "../contract/suggest.ts";
import { refuse } from "./refuse.ts";
import { type Call } from "./tool.ts";

/** Short names for what people filter on most. Any other field is written as it was recorded. */
const FIELDS: Record<string, string> = ownNames({ ms: "durationMs", job: "task.kind", run: "task.id", worker: "workerId", user: "user.id", account: "workspace.accountId", release: "version", error: "error.name" });
const OPERATORS: Record<string, LogOp> = ownNames({ ">=": "gte", "<=": "lte", ">": "gt", "<": "lt", "!=": "not", "=": "is", ":": "is", "^": "starts", "~": "contains", "!~": "not_contains" });
export const HOW = 'Words that must all be there, "exact words", and fields: status>=500, job=parcels.book, worker=worker-2, ms>1000, release=2.8.1, error~Timeout.';

export type Search = { words: string[]; filters: Filter[] };

/** Each word is one more condition on every row. */
const MOST_WORDS = 100;
const LONGEST = 10_000;
/** `status:5xx "did not answer" worker=worker-2`. Every word counts, so a second one narrows and never widens. */
export function searchOf(text: string): Search {
  if (text.length > LONGEST) refuse(`A search is ${LONGEST} characters at most.`, "Give the few words that matter.");
  const search: Search = { words: [], filters: [] };
  for (const token of text.match(/(?:[^\s"]+|"[^"]*")+/g) ?? []) {
    const match = token.match(/^([\p{L}\p{N}_.\-@$]+)(>=|<=|!=|!~|=|:|>|<|\^|~)(.+)$/u);
    if (!match || /^https?$/.test(match[1]!)) {
      const word = token.replaceAll('"', "");
      if (word && !["and", "AND"].includes(word)) search.words.push(word);
      continue;
    }
    const [, name, operator, value] = match as unknown as [string, string, string, string];
    const field = Object.hasOwn(FIELDS, name) ? FIELDS[name]! : name;
    const said = value.replaceAll('"', "");
    const family = field === "status" && /^([1-5])xx$/i.exec(said);
    if (family) search.filters.push({ field, op: "gte", values: [`${family[1]}00`] }, { field, op: "lt", values: [`${Number(family[1]) + 1}00`] });
    else if (operator === "!=" && said === "*") search.filters.push({ field, op: "missing", values: [] });
    else search.filters.push({ field, op: OPERATORS[operator]!, values: OPERATORS[operator] === "is" ? said.split(",") : [said] });
  }
  if (search.words.length + search.filters.length > MOST_WORDS) refuse(`A search is ${MOST_WORDS} words at most.`, "Give the few that matter.");
  return search;
}

/** Refuses a field that no event has, before it quietly matches nothing. */
export async function checkFields({ filters }: Search, call: Call) {
  const asked = filters.map(({ field }) => field).filter((field) => !Object.hasOwn(HOT, field));
  if (!asked.length) return;
  const recorded = (await logFields(scopeIn(call))).map(({ field }) => field);
  // `cart.lines.sku` is inside the field `cart.lines`.
  for (const field of asked) if (!cuts(field).some(({ list }) => recorded.includes(list))) refuse(`No event here has a field "${field}".`, suggest(field, [...Object.keys(FIELDS), ...Object.keys(HOT), ...recorded]));
}

export const scopeIn = (call: Call) => ({ env: call.environment, from: call.from, to: call.to });

/** The conditions on `logs`. */
export function searchSql({ words, filters }: Search, params: Record<string, any>) {
  const conditions = words.map((word, i) => saysSql(word, params, `word${i}`));
  return [...filterSql(filters, params), ...conditions];
}

/** When nothing matched because a name is wrong: which one, and the one that was probably meant. */
export async function wrongValue({ filters }: Search, call: Call): Promise<string | undefined> {
  for (const { field, op, values } of filters) {
    if (op !== "is" || ["status", "durationMs", "duration", "db.queries"].includes(field)) continue;
    const seen = (await logFacet({ ...scopeIn(call), field })).map(({ value }) => value);
    const unknown = values.find((value) => !seen.includes(value));
    if (unknown === undefined || !seen.length) continue;
    const near = closest(unknown, seen);
    return `No event in this period has ${field} "${unknown}". ${near ? `Did you mean ${asName(near)}?` : `Seen: ${asNames(seen.slice(0, 8))}.`}`;
  }
  return undefined;
}

export const spoken = ({ words, filters }: Search) => [...words.map((word) => `"${word}"`), ...filters.map(({ field, op, values }) => `${field} ${SPOKEN[op]} ${values.join(" or ")}`)].join(" and ");
const SPOKEN: Record<LogOp, string> = { is: "is", not: "is not", contains: "contains", not_contains: "does not contain", starts: "starts with", gt: "over", gte: "at least", lt: "under", lte: "at most", exists: "is there", missing: "is not there" };

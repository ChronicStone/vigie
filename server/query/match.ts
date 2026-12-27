import { type Duration, type FilterJson, type MatchJson, type RefJson, type SelectionJson, type SqlJson } from "../../sdk/json/index.ts";
import { suggest } from "../contract/suggest.ts";
import { wantedOfJob } from "../lib/job-word.ts";
import { type Column } from "./column.ts";
import { refuse } from "./refused.ts";
import { every, join, raw, sql, typed, type Sql, type Value } from "./sql.ts";
import { milliseconds } from "./time.ts";

/** How a condition finds what its names mean. */
export type Meaning = { column(name: string, at: string): Column; table(selection: SelectionJson, at: string): Sql };

export const isSqlJson = (value: object): value is SqlJson => "$sql" in value;

export function condition(item: FilterJson | SqlJson, at: string, meaning: Meaning): Sql {
  if (isSqlJson(item)) return sql`(${written(item, at, meaning)})`;
  return every(Object.entries(item).map(([name, match]) => matches(meaning.column(name, `${at}.${name}`), match, `${at}.${name}`)));
}

/** SQL a person wrote, with its gaps filled. */
export function written({ $sql: { texts, holes } }: SqlJson, at: string, meaning: Meaning): Sql {
  const fill = (hole: SqlJson["$sql"]["holes"][number], i: number) => {
    const place = `${at}.$sql.holes[${i}]`;
    if ("field" in hole) return meaning.column(hole.field, place).value;
    if ("value" in hole) return sql`${filled(hole.value, place)}`;
    return NAMED.test(texts[i + 1]!) ? meaning.table(hole, place) : sql`${meaning.table(hole, place)} AS ${raw(`_${i}`)}`;
  };
  return holes.reduce((before, hole, i) => sql`${before}${fill(hole, i)}${typed(texts[i + 1]!)}`, typed(texts[0]!));
}

/** The text after a table already names it. ClickHouse wants a name on every side of a join, and nobody thinks of it. */
const NAMED = /^\s*(?:AS\s|(?!(?:where|prewhere|group|order|having|limit|offset|inner|left|right|full|cross|join|any|all|asof|semi|anti|array|global|paste|on|using|union|except|intersect|window|qualify|final|sample|format)\b)[a-z_`"])/i;

/** Whether an event is kept. Something that was not sent is different from every value, and neither above nor below any. */
export function matches(column: Column, given: MatchJson, at: string): Sql {
  const match = filled(given, at);
  if (isRange(match)) return sql`ifNull(${compare(column, match, at)}, false)`;
  if (typeof match === "object" && "missing" in match) return column.text ? sql`${column.text} ${raw(match.missing ? "=" : "!=")} ''` : sql`${raw(match.missing ? "isNull" : "isNotNull")}(${column.value})`;
  const test = equals(column, match, at);
  if (column.text) return test;
  return sql`ifNull(${test}, ${typeof match === "object" && "not" in match})`;
}

/** The same, for a percentage: null when the event does not say, so that it counts on neither side. */
export function known(column: Column, given: MatchJson, at: string): Sql {
  const match = filled(given, at);
  if (isRange(match)) return compare(column, match, at);
  if (typeof match === "object" && "missing" in match) return matches(column, match, at);
  return column.text ? sql`if(${column.text} = '', NULL, ${equals(column, match, at)})` : equals(column, match, at);
}

/** What the thing on the screen says was put in before, by `fill`. Left empty, it would match nothing without a word. */
export function filled<T>(value: T, at: string): Exclude<T, RefJson> {
  if (typeof value === "object" && value !== null && "ref" in value) refuse(at, `"${(value as RefJson).ref}" is only known on the page of one of them.`, "Use it in what an entity, a job, a route or an error shows.");
  return value as Exclude<T, RefJson>;
}

type Range = Extract<MatchJson, { above?: unknown }>;
const COMPARE = { above: raw(">"), atLeast: raw(">="), below: raw("<"), atMost: raw("<=") };
const isRange = (match: MatchJson): match is Range => typeof match === "object" && Object.keys(match).some((key) => key in COMPARE);

function compare({ kind, value, soFar }: Column, range: Range, at: string): Sql {
  if (!["number", "money", "duration", "reading", "time"].includes(kind)) return refuse(at, `This is a ${kind}: it is not above or below anything.`);
  const bounds = Object.entries(range) as [keyof typeof COMPARE, number | Duration | RefJson][];
  const tests = bounds.map(([side, given]) => {
    const bound = filled(given, at);
    if (typeof bound === "string" && kind !== "duration") return refuse(at, `"${bound}" is a duration, and this is a ${kind}.`, "Write a number.");
    const limit = typeof bound === "string" ? milliseconds(bound) : bound;
    const test = sql`${value} ${COMPARE[side]} ${limit}`;
    if (!soFar) return test;
    // What is still growing has already passed the limit, or we do not know.
    const passed = side === "above" || side === "atMost" ? raw(">") : raw(">=");
    return sql`if(isNull(${value}), if(${soFar} ${passed} ${limit}, ${side === "above" || side === "atLeast"}, NULL), ${test})`;
  });
  return tests.length === 1 ? tests[0]! : sql`(${every(tests)})`;
}

type Same = Exclude<MatchJson, Range | RefJson | { missing: boolean }>;
/** A line of a job may say "task" or "job", whichever was written here. */
function equals(column: Column, match: Same, at: string): Sql {
  const test = same(column, match, at);
  const given = typeof match !== "object" ? [match] : Array.isArray(match) ? match : [Object.values(match)[0] as string | string[]].flat();
  if (!column.ofJob || !given.some((value) => wantedOfJob(String(value)))) return test;
  const today = <T>(value: T) => (typeof value === "string" ? (wantedOfJob(value) ?? value) : value);
  const ofJob = typeof match !== "object" ? today(match) : Array.isArray(match) ? match.map(today) : Object.fromEntries(Object.entries(match).map(([how, value]) => [how, Array.isArray(value) ? value.map(today) : today(value)]));
  const other = same({ ...column, text: column.ofJob }, ofJob as Same, at);
  return typeof match === "object" && "not" in match ? sql`(${test} AND ${other})` : sql`(${test} OR ${other})`;
}

function same(column: Column, match: Same, at: string): Sql {
  const read = column.text ?? column.value;
  if (typeof match !== "object") return sql`${read} = ${accepted(column, match, at)}`;
  if ("startsWith" in match) return sql`startsWith(${textOnly(column, at)}, ${match.startsWith})`;
  if ("contains" in match) return sql`position(${textOnly(column, at)}, ${match.contains}) > 0`;
  const not = "not" in match;
  const listed = [not ? match.not : match].flat();
  if (!listed.length) return raw(not ? "true" : "false");
  return sql`${read} ${raw(not ? "NOT IN" : "IN")} (${join(listed.map((value) => sql`${accepted(column, value, at)}`))})`;
}

const textOnly = ({ text, kind }: Column, at: string) => text ?? refuse(at, `This is a ${kind}, not a text.`);

/** A value of the wrong kind would match nothing, and nothing looks like a zero. So it is refused. */
function accepted({ kind, values }: Column, value: Value, at: string): Value {
  if (values && !values.includes(String(value))) refuse(at, `"${value}" is not one of its values.`, suggest(String(value), values));
  switch (kind) {
    case "text":
    case "id":
    case "choice":
      return String(value);
    case "duration":
      return refuse(at, "A duration is compared, never equal.", 'Write { above: "2h" } or { below: "2h" }.');
    case "flag":
      return typeof value === "boolean" ? value : refuse(at, `This is true or false, not "${value}".`);
    default:
      // A page's address and a menu hold texts: "500" is the status 500.
      if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) return Number(value);
      return typeof value === "number" ? value : refuse(at, `This is a ${kind}, and "${value}" is not a number.`);
  }
}

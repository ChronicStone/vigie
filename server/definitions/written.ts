import { type AppJson, type SelectionJson, type SqlJson } from "../../sdk/json/index.ts";
import { type Bounds } from "../query/bounds.ts";
import { sayWho } from "../query/column.ts";
import { withItsMetric } from "../query/metric-names.ts";
import { isSqlJson } from "../query/match.ts";
import { resolve, type Scope } from "../query/vocabulary.ts";

type Vocabulary = Bounds["vocabulary"];
type Fields = Scope["fields"];
/** SQL can read anything, and "is it Ada?" says something of Ada. Each takes a right of its own, whoever writes it. */
export type Right = "sql:run" | "personal-data:read";
/** `text`: the condition, with what its names mean. The same one that is in use already was allowed before. */
type Asked = { right: Right; text: string };

const fieldsOf = (vocabulary: Vocabulary, from: string, where: SelectionJson["where"] = []): Fields => {
  try {
    return resolve(withItsMetric(vocabulary, { from, where }), { from }, "").fields;
  } catch {
    return {};
  }
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function askedBy(condition: object, fields: Fields): Asked[] {
  const text = (names: readonly string[]) => JSON.stringify([condition, names.map((name) => (Object.hasOwn(fields, name) ? fields[name] : null))]);
  if (isSqlJson(condition)) return [{ right: "sql:run", text: text((condition as SqlJson).$sql.holes.flatMap((hole) => ("field" in hole ? [hole.field] : []))) }];
  const about = Object.keys(condition).filter((name) => Object.hasOwn(fields, name) && sayWho(fields[name]!));
  return about.length ? [{ right: "personal-data:read", text: text(about) }] : [];
}

/** Every condition written in one definition that takes a right, however deep: in a step, a chart or a list on a page. */
export function askedIn(value: unknown, vocabulary: Vocabulary, fields: Fields = {}): Asked[] {
  if (Array.isArray(value)) return value.flatMap((each) => askedIn(each, vocabulary, fields));
  if (!isObject(value)) return [];
  if ("$sql" in value) return [...askedBy(value, fields), ...askedIn((value as SqlJson).$sql.holes, vocabulary, fields)];
  // What an alert watches and what a step waits for are named by a key, and its conditions are beside it.
  const { on } = value;
  if (isObject(on) && typeof on.key === "string") {
    const conditions = [on.only, value.where, isObject(value.measure) ? value.measure.share : undefined, isObject(value.when) && isObject(value.when.than) ? value.when.than.others : undefined].filter(isObject);
    const fields = fieldsOf(vocabulary, on.key, conditions as SelectionJson["where"]);
    // The second of two metrics says what it is on by itself, and so does each other way to do a step.
    return [...conditions.flatMap((each) => askedBy(each, fields)), ...askedIn([value.dividedBy, value.minus, value.or], vocabulary)];
  }
  const here = typeof value.from === "string" ? fieldsOf(vocabulary, value.from) : isObject(value.start) && typeof value.start.from === "string" ? fieldsOf(vocabulary, value.start.from) : fields;
  const conditions = [...(Array.isArray(value.where) ? value.where : []), value.when, isObject(value.measure) ? value.measure.share : undefined].filter((each) => isObject(each) && !("$sql" in each));
  return [...conditions.flatMap((each) => askedBy(each as object, here)), ...Object.values(value).flatMap((each) => askedIn(each, vocabulary, here))];
}
export const askedOf = (vocabulary: Vocabulary, { format: _, ...app }: AppJson) => askedIn(app, vocabulary);

/** Every condition behind a selection: its own, and those of the signals it is made of. */
export function behind(vocabulary: Vocabulary, selection: SelectionJson): Scope[] {
  const source = resolve(withItsMetric(vocabulary, selection), selection, "");
  if (source.is === "events") return [...source.scopes];
  if (source.is === "journey") return [...source.steps.flatMap(({ on }) => on.scopes), ...source.scopes];
  const whens = source.steps.flatMap(({ when, at }) => (when ? [{ fields: source.start.fields, where: [when], at }] : []));
  return [...source.start.scopes, ...source.steps.flatMap(({ on }) => on.scopes), ...whens, ...source.scopes];
}
export const rightsBehind = (scopes: readonly Scope[]) => new Set(scopes.flatMap(({ fields, where }) => where.flatMap((condition) => askedBy(condition, fields))).map(({ right }) => right));

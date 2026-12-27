import { type Problem, type QueryJson } from "../../sdk/json/index.ts";
import { prepareAsk, type Prepared } from "./ask.ts";
import { otherOf } from "../lib/two.ts";
import { type Bounds } from "./bounds.ts";
import { prepareList, prepareSql } from "./list.ts";
import { sayWho } from "./column.ts";
import { isSqlJson } from "./match.ts";
import { refuse, Refused } from "./refused.ts";
import { milliseconds } from "./time.ts";
import { resolve } from "./vocabulary.ts";

/** Finds what is wrong with a question without reading anything. */
export function prepare(query: QueryJson, bounds: Bounds): Prepared {
  // Read anyway, it would find nothing, and nothing looks like a zero.
  if (!mayRead(bounds)) refuse("the question", "You may not read this environment.", "Ask an administrator of the project.");
  if (isSqlJson(query)) return prepareSql(query, bounds);
  respectPeople(query, bounds);
  if ("measure" in query) { const other = otherOf(query); if (other) respectPeople(other, bounds, query.dividedBy ? "dividedBy." : "minus."); }
  const { last } = query;
  const within = last ? { ...bounds, time: { ...bounds.time, from: bounds.time.to - milliseconds(last) } } : bounds;
  return "rows" in query ? prepareList(query, within) : prepareAsk(query, within);
}

/** What is wrong with a question that is kept to be asked later, for whoever writes it now. */
export function problemOf(query: QueryJson, bounds: Bounds): Problem | null {
  try {
    prepare(query, bounds);
    return null;
  } catch (error) {
    if (error instanceof Refused) return error.problem;
    throw error;
  }
}

const mayRead = ({ reads, environment }: Bounds) => (typeof reads === "string" ? reads === "everything" : (reads.environments?.has(environment) ?? true));

/**
 * Someone who sees aliases could still find a person by asking "is it this one?", or "what is the highest one?".
 * So a hidden field cannot be compared or measured either. It can be counted.
 */
function respectPeople(query: Exclude<QueryJson, { $sql: unknown }>, { sees, vocabulary }: Bounds, half = "") {
  const filters = [...(query.where ?? []).map((item, i) => ({ item, at: `where[${i}]` })), ...("measure" in query && typeof query.measure === "object" && "share" in query.measure ? [{ item: query.measure.share, at: "measure.share" }] : [])];
  const { fields } = resolve(vocabulary, { from: query.from }, "");
  const respect = (name: string, place: string) => {
    const at = `${half}${place}`;
    const field = Object.hasOwn(fields, name) ? fields[name]! : undefined;
    if (sees.people !== "shown" && field && sayWho(field)) refuse(at, `"${name}" says who someone is, and you see aliases here.`, "Ask for the right to see personal data.");
  };
  if ("measure" in query && typeof query.measure === "object") {
    for (const [name, field] of Object.entries(query.measure)) if (name !== "uniq" && typeof field === "string") respect(field, `measure.${name}`);
  }
  for (const { item, at } of filters) {
    if (isSqlJson(item)) {
      if (!sees.sql) refuse(`${half}${at}`, "This condition is SQL, and SQL can read who people are.", "Use a plain filter.");
      continue;
    }
    for (const name of Object.keys(item)) respect(name, `${at}.${name}`);
  }
}

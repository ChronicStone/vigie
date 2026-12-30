import { type FilterJson } from "../../sdk/json/index.ts";
import { type Bounds } from "./bounds.ts";
import { JourneyRows } from "./journey.ts";
import { refuse } from "./refused.ts";
import { rowsOf } from "./rows.ts";
import { join, sql, type Sql } from "./sql.ts";

const flowOf = (key: string, bounds: Bounds, where: readonly FilterJson[] = []) => {
  const rows = rowsOf({ from: key, ...(where.length && { where: [...where] }) }, bounds);
  return rows instanceof JourneyRows ? rows : refuse("from", `"${key}" is not a flow.`);
};
/** Something ends these, and there are too many in the period to say which ones began again. */
export const areTooMany = (key: string, bounds: Bounds) => { const rows = rowsOf({ from: key }, bounds); return rows instanceof JourneyRows && rows.isTooLong; };
const text = (rows: JourneyRows, field: string) => rows.column(field, field).text!;

/** SQL: the visits that came to the last step of a flow, as `visit`, the `cityHash64` of their name, and when, in ms. */
export function cameToTheEnd(key: string, bounds: Bounds): Sql {
  const rows = flowOf(key, bounds);
  if (rows.source.is !== "journey") return refuse("from", `"${key}" has no last step.`);
  const last = rows.source.steps.at(-1)!.json.name;
  const select = join([sql`${rows.visit} AS visit`, sql`${rows.column(`at.${last}`, "").value} AS at`]);
  return sql`SELECT ${select} ${rows.from([sql`${text(rows, "reached")} = ${last}`])}`;
}
/** SQL: how many visits went as far as each step and no further, by the moment they began: `at`, `reached`, `n`. In one reading, where a question over time takes three. */
export function howMany(key: string, where: readonly FilterJson[], step: number, bounds: Bounds): Sql {
  const rows = flowOf(key, bounds, where);
  const reached = text(rows, "reached");
  return sql`SELECT intDiv(${rows.at}, ${step}) * ${step} AS at, ${reached} AS reached, count() AS n ${rows.from()} GROUP BY at, reached`;
}
/** SQL: how far one visit went, and the key of what failed for it after that. */
export function howFar(key: string, visit: string, bounds: Bounds): Sql {
  const rows = flowOf(key, bounds);
  return sql`SELECT ${text(rows, "reached")} AS reached, ${text(rows, "next")} AS next ${rows.from([sql`${rows.visit} = cityHash64(${visit})`])} LIMIT 1`;
}

import { type ListJson, type SelectionJson, type SqlJson } from "../../sdk/json/index.ts";
import { shown, type Prepared } from "./ask.ts";
import { type Bounds } from "./bounds.ts";
import { written } from "./match.ts";
import { type Meter } from "./meter.ts";
import { refuse } from "./refused.ts";
import { rowsOf, tablesIn } from "./rows.ts";
import { join, raw, sql } from "./sql.ts";

const isHeard = async (selection: SelectionJson, bounds: Bounds, meter: Meter, at?: string) => (await meter.read(sql`SELECT 1 ${rowsOf(selection, bounds, at).heard().from} LIMIT 1`, 1)).length > 0;

/** The events themselves, newest first. */
export function prepareList(list: ListJson, bounds: Bounds): Prepared {
  const limit = list.limit ?? 100;
  const rows = rowsOf(list, bounds);
  const columns = list.rows.map((field, i) => ({ field, ...rows.column(field, `rows[${i}]`) }));
  const select = join([...columns.map(({ value }, i) => sql`${value} AS ${raw(`_${i}`)}`), sql`${rows.at} AS _at`, sql`${rows.trace} AS _in`]);
  const statement = sql`SELECT ${select} ${rows.from()} ORDER BY _at DESC LIMIT ${raw(String(limit + 1))}`;
  return async (meter) => {
    const found = await meter.read(statement, limit + 1);
    if (!found.length && !(await isHeard(list, bounds, meter))) return "silent";
    const event = (row: Record<string, unknown>) => ({ ...Object.fromEntries(columns.map((column, i) => [column.field, shown(column, row[`_${i}`], bounds)])), at: Number(row._at), trace: row._in || null });
    return { shape: "rows", rows: found.slice(0, limit).map(event), more: found.length > limit };
  };
}

const MOST_ROWS = 1_000;

/** SQL written by hand. Its columns are its own, so nothing in them can be hidden: only someone who may see everything asks it. */
export function prepareSql(query: SqlJson, bounds: Bounds): Prepared {
  if (!bounds.sees.sql) refuse("$sql", "This is SQL, and SQL can read who people are.", "Ask for the right to write SQL, or ask without SQL.");
  const statement = written(query, "", { column: (_, at) => refuse(at, "A field has no meaning alone in SQL.", "Put the event in a gap, and write the field's name."), table: tablesIn(bounds) });
  const sources = query.$sql.holes.flatMap((hole, i) => ("from" in hole ? [{ hole, at: `$sql.holes[${i}]` }] : []));
  return async (meter) => {
    const rows = await meter.read(statement, MOST_ROWS + 1);
    const heard = await Promise.all(sources.map(({ hole, at }) => isHeard(hole, bounds, meter, at)));
    if (sources.length && !heard.some(Boolean)) return "silent";
    return { shape: "rows", rows: rows.slice(0, MOST_ROWS), more: rows.length > MOST_ROWS };
  };
}

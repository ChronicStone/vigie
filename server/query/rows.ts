import { type SelectionJson } from "../../sdk/json/index.ts";
import { type Bounds } from "./bounds.ts";
import { EventRows, type Rows, type Tables } from "./events.ts";
import { FlowRows } from "./flow.ts";
import { JourneyRows } from "./journey.ts";
import { join, name, sql } from "./sql.ts";
import { resolve, visible } from "./vocabulary.ts";

export function rowsOf(selection: SelectionJson, bounds: Bounds, at = ""): Rows {
  const source = resolve(bounds.vocabulary, selection, at);
  if (source.is === "events") return new EventRows(source, bounds, tablesIn(bounds));
  return source.is === "journey" ? new JourneyRows(source, bounds, tablesIn(bounds)) : new FlowRows(source, bounds, tablesIn(bounds));
}

/** For SQL written by hand: the fields of a signal or a flow are the columns of its table, under the names people gave them. */
export const tablesIn = (bounds: Bounds): Tables => (selection, at) => {
  const rows = rowsOf(selection, bounds, at);
  // `at` and `trace` are always these two, whatever a field is called.
  const columns = visible(rows.source.fields).filter((field) => field !== "at" && field !== "trace").map((field) => sql`${rows.column(field, at).value} AS ${name(field)}`);
  return sql`(SELECT ${join([...columns, sql`fromUnixTimestamp64Milli(${rows.at}) AS at`, sql`${rows.trace} AS trace`])} ${rows.from()})`;
};

import { LISTS, LISTS_ARE } from "../lib/field-kinds.ts";
import { OWN_COLUMNS, ownColumn, ownColumnOf } from "../lib/own-columns.ts";

/** Columns made from others, and the indexes that say which stretches of a table hold nothing for a question. */
type Made = { columns: Record<string, string>; indexes: Record<string, string> };
const fields = (map: string, names: readonly string[]) => Object.fromEntries(names.map((name) => [ownColumn(name), ownColumnOf(map, name)]));

const MADE: Record<"spans" | "logs", Made> = {
  spans: {
    columns: {
      Begins: "UInt8 MATERIALIZED ParentSpanId = '' OR SpanKind IN ('Server', 'Consumer')",
      HasStatement: "UInt8 MATERIALIZED DbStatement != ''",
      RecordedTasks: "Array(String) MATERIALIZED arrayMap(fields -> fields['task.id'], arrayFilter((fields, name) -> name = 'task.recorded', EventsAttributes, EventsName))",
      ...fields("SpanAttributes", OWN_COLUMNS.spans),
    },
    // Spans are sorted by service and name, so spans that do the same thing stand together.
    indexes: {
      idx_begins: "Begins TYPE set(2)",
      idx_asks: `(HasStatement, PeerHost, ${ownColumn("db.system")}, ${ownColumn("db.system.name")}) TYPE set(32)`,
      idx_route: "HttpRoute TYPE set(16)",
      idx_kind: "TaskKind TYPE set(16)",
      idx_statement: "DbStatementHash TYPE bloom_filter(0.01)",
      idx_error: `${ownColumn("vigie.fingerprint")} TYPE set(32)`,
      idx_records: "notEmpty(RecordedTasks) TYPE set(2)",
      idx_recorded: "RecordedTasks TYPE bloom_filter(0.01)",
    },
  },
  logs: {
    columns: { ...fields("LogAttributes", OWN_COLUMNS.logs), [LISTS]: LISTS_ARE },
    // One run, one person: a few lines among millions. So is one order or one cart, whatever its field is called.
    indexes: { idx_task: "TaskId TYPE bloom_filter(0.01)", idx_user: "UserId TYPE bloom_filter(0.01)", idx_values: "mapValues(LogAttributes) TYPE bloom_filter(0.01)" },
  },
};

/**
 * While it writes a file, ClickHouse holds memory for each column. Up to this size it writes them together instead: with
 * twice the columns, a full batch then takes less memory than it did before (65 MB for 20,000 lines, from 152).
 */
const TOGETHER = "min_bytes_for_wide_part = 33554432";

export type Known = { table: string; name: string }[];
/**
 * What a table lacks. Asked at each start, so a field added to the list has its column on the next one. New rows have it
 * at once. ClickHouse writes it for the rows from before on its own time, and works it out from the map until then.
 */
export const lacking = (columns: Known, indexes: Known) =>
  Object.entries(MADE).flatMap(([table, made]) => {
    const not = (known: Known) => ([name]: [string, string]) => !known.some((one) => one.table === table && one.name === name);
    const [newColumns, newIndexes] = [Object.entries(made.columns).filter(not(columns)), Object.entries(made.indexes).filter(not(indexes))];
    if (!newColumns.length && !newIndexes.length) return [];
    const add = [...newColumns.map(([name, how]) => `ADD COLUMN IF NOT EXISTS ${name} ${how}`), ...newIndexes.map(([name, how]) => `ADD INDEX IF NOT EXISTS ${name} ${how} GRANULARITY 1`)];
    const write = [...newColumns.map(([name]) => `MATERIALIZE COLUMN ${name}`), ...newIndexes.map(([name]) => `MATERIALIZE INDEX ${name}`)];
    return [...(newColumns.length ? [`ALTER TABLE ${table} MODIFY SETTING ${TOGETHER}`] : []), `ALTER TABLE ${table} ${add.join(", ")}`, `ALTER TABLE ${table} ${write.join(", ")}`];
  });

import { describe, expect, test } from "bun:test";
import { kindOfField } from "../../server/access/personal.ts";
import { onOwnColumns, OWN_COLUMNS, ownColumn } from "../../server/lib/own-columns.ts";
import { lacking } from "../../server/state/own-columns.ts";

describe("fields with a column of their own", () => {
  test("a query on the map becomes one on the column, whatever the table is called", () => {
    expect(onOwnColumns("SELECT any(LogAttributes['task.key']) AS key FROM logs WHERE LogAttributes['taskOutcome.type'] != 'WAIT'")).toBe("SELECT any(Field_task_key) AS key FROM logs WHERE Field_taskOutcome_type != 'WAIT'");
    expect(onOwnColumns("SELECT count() AS n FROM spans AS s WHERE s.SpanAttributes['db.system'] = 'redis'")).toBe("SELECT count() AS n FROM spans AS s WHERE s.Field_db_system = 'redis'");
    expect(onOwnColumns("SELECT count() FROM spans WHERE PeerHost != '' AND DbStatement = ''")).toBe("SELECT count() FROM spans WHERE PeerHost != '' AND HasStatement = 0");
  });

  test("a field that has none stays in the map", () => {
    const sql = "SELECT any(LogAttributes['flag.new_cart']) AS flag FROM logs";
    expect(onOwnColumns(sql)).toBe(sql);
  });

  test("the name of a column in the answer never changes", () => {
    const sql = "SELECT LogAttributes['task.key'], count() FROM logs GROUP BY 1";
    expect(onOwnColumns(sql)).toBe(sql);
    // An argument of a function names nothing.
    expect(onOwnColumns("SELECT if(Kind = 'task', LogAttributes['task.key'], LogAttributes['path']) AS x FROM logs")).toBe("SELECT if(Kind = 'task', Field_task_key, Field_path) AS x FROM logs");
  });

  test("a map handed to an outer query is read there as it was handed over", () => {
    for (const sql of [
      "SELECT LogAttributes['task.key'] AS key FROM (SELECT LogAttributes FROM logs)",
      "SELECT LogAttributes['task.key'] AS key FROM (SELECT * FROM logs WHERE Kind = 'task')",
      "SELECT LogAttributes['task.key'] AS key FROM (SELECT mapFilter((k, v) -> v != '', LogAttributes) AS LogAttributes FROM logs)",
      "SELECT DISTINCT if(SpanAttributes['redis.command'] != '', 1, 0) AS x FROM (SELECT DISTINCT SpanAttributes FROM spans)",
      "SELECT if(SpanAttributes['redis.command'] != '', 1, 0) AS x FROM (SELECT any(SpanAttributes) SpanAttributes FROM spans GROUP BY TraceId)",
      "WITH calls AS (SELECT TraceId, SpanAttributes FROM spans) SELECT if(SpanAttributes['redis.command'] != '', 1, 0) AS x FROM calls",
      "SELECT TraceId, DbStatement = '' AS none FROM (SELECT DISTINCT TraceId, DbStatement FROM spans)",
    ]) expect(onOwnColumns(sql)).toBe(sql);
    expect(onOwnColumns("SELECT key FROM (SELECT LogAttributes['task.key'] AS key, LogAttributes AS all FROM logs)")).toBe("SELECT key FROM (SELECT Field_task_key AS key, LogAttributes AS all FROM logs)");
  });

  test("none says who someone is: whoever sees aliases reads these columns as they are", () => {
    for (const field of [...OWN_COLUMNS.logs, ...OWN_COLUMNS.spans]) expect([field, kindOfField(field)]).toEqual([field, null]);
  });

  test("two fields never share a column", () => {
    for (const fields of [OWN_COLUMNS.logs, OWN_COLUMNS.spans]) expect(new Set(fields.map(ownColumn)).size).toBe(fields.length);
  });

  test("a start makes only what is missing", () => {
    const all = lacking([], []).join(" ");
    const known = (kind: string) => [...all.matchAll(new RegExp(`ADD ${kind} IF NOT EXISTS (\\w+)`, "g"))].map(([, name]) => name!);
    const both = (names: string[]) => names.flatMap((name) => ["spans", "logs"].map((table) => ({ table, name })));
    expect(lacking(both(known("COLUMN")), both(known("INDEX")))).toEqual([]);
    const without = both(known("COLUMN").filter((name) => name !== "Field_why"));
    expect(lacking(without, both(known("INDEX")))).toEqual(["ALTER TABLE logs MODIFY SETTING min_bytes_for_wide_part = 33554432", "ALTER TABLE logs ADD COLUMN IF NOT EXISTS Field_why String MATERIALIZED LogAttributes['why'] CODEC(ZSTD(1))", "ALTER TABLE logs MATERIALIZE COLUMN Field_why"]);
  });
});

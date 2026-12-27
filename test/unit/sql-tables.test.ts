import { describe, expect, test } from "bun:test";
import { readTables } from "../../server/lib/sql-tables.ts";

const named = (sql: string) => readTables(sql).tables.map(({ before, name }) => [...before, name].join("."));

describe("the tables a query names", () => {
  test.each([
    ["SELECT 1 FROM logs", ["logs"]],
    ["SELECT 1 FROM `logs`", ["logs"]],
    ['SELECT 1 FROM "vigie" . "logs" AS "l"', ["vigie.logs"]],
    ["SELECT 1 FROM/* the */logs -- , spans\n, spans s", ["logs", "spans"]],
    ["SELECT a, b FROM (SELECT x, y FROM logs) AS o, spans, (SELECT 1 FROM events) WHERE a IN (1, 2)", ["logs", "spans", "events"]],
    ["SELECT 1 FROM logs l LEFT JOIN spans AS s ON l.a = s.b AND limit = 1, events", ["logs", "spans", "events"]],
    ["SELECT 1 FROM logs AS l FINAL SAMPLE 1 OFFSET 0, spans", ["logs", "spans"]],
    ["FROM logs, spans SELECT 1", ["logs", "spans"]],
    ["WITH each AS (SELECT * FROM logs) SELECT 1 FROM each", ["logs", "each"]],
    ["SELECT 1 FROM logs UNION ALL SELECT a, b FROM spans", ["logs", "spans"]],
    // Words that look like it, in a text, a comment or a name.
    ["SELECT ' FROM spans', $$ FROM spans $$, l.from, x AS from FROM logs", ["logs"]],
    ["SELECT 1 FROM logs ARRAY JOIN requests AS r, events", ["logs"]],
    ["SELECT count() AS requests, events FROM logs GROUP BY a, queries ORDER BY requests, events", ["logs"]],
    ["SELECT extract(hour FROM Timestamp), trim(BOTH ' ' FROM Body) FROM logs WHERE a IS NOT DISTINCT FROM b", ["logs"]],
    ["SELECT t FROM logs GROUP BY t ORDER BY t WITH FILL FROM toDateTime(1) TO now() STEP 60", ["logs"]],
    // The store lets a column have the name of a word of SQL.
    ["SELECT a AS from, b AS to FROM logs GROUP BY from, to", ["logs"]],
    ["SELECT from FROM logs, spans", ["logs", "spans"]],
    ["SELECT join FROM logs, spans", ["logs", "spans"]],
    ["WITH left AS (SELECT 1) SELECT 1 FROM left, logs", ["logs"]],
    ["WITH limit AS (SELECT 1) SELECT 1 FROM limit, logs", ["logs"]],
    ["SELECT with fill FROM logs", ["logs"]],
  ])("%s", (sql, tables) => {
    expect(named(sql)).toEqual(tables);
    expect(readTables(sql).unclear).toEqual([]);
  });

  test.each([
    ["SELECT 1 FROM merge('vigie', 'logs')", "merge()"],
    ["SELECT 1 FROM logs, vigie.merge('logs')", "vigie.merge()"],
    ["SELECT with fill FROM merge('vigie', 'logs')", "merge()"],
    ["SELECT 1 FROM {table:Identifier}", "{table:Identifier}"],
    ["SELECT trim(FROM logs SELECT UserId)", "trim()"],
  ])("cannot be told: %s", (sql, why) => expect(readTables(sql).unclear).toContain(why));

  test("a star stands for all columns, a multiplication and a count do not", () => {
    const stars = (sql: string) => readTables(sql).stars.length;
    for (const sql of ["SELECT * FROM logs", "SELECT a, l.* FROM logs AS l", "SELECT * EXCEPT (a) FROM logs", "SELECT tuple(*) FROM logs", "FROM logs SELECT *", "SELECT COLUMNS('a') FROM logs"]) expect(stars(sql), sql).toBe(1);
    for (const sql of ["SELECT count(*) FROM logs", "SELECT a * 1000, (a) * (b), a * -1, count() * b FROM logs"]) expect(stars(sql), sql).toBe(0);
  });

  test("what a value is compared with can be a table", () => {
    const compared = (sql: string) => readTables(sql).compared.map(({ name, isAlone }) => [name, isAlone]);
    expect(compared("SELECT 1 IN logs")).toEqual([["logs", true]]);
    expect(compared("SELECT 1 IN (logs)")).toEqual([["logs", true]]);
    expect(compared("SELECT in(a, logs)")).toEqual([["a", false], ["logs", false]]);
    expect(compared("SELECT a IN (1, 'x', {p:String}, lower('Y'))")).toEqual([]);
    expect(compared("SELECT a IN (SELECT b FROM logs)")).toEqual([]);
  });

  test("long hostile text stays fast", () => {
    const started = performance.now();
    for (const text of ["/*".repeat(50_000), "$a".repeat(50_000), "'\\".repeat(50_000), "(".repeat(50_000), "`".repeat(50_001), "from ".repeat(50_000), "in(".repeat(5_000), "in(a,".repeat(20_000)]) readTables(text);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

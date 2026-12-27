import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { covers, forVigie, type Reading, reading, readingOf, stillReading } from "../../server/access/reading.ts";
import { localAccess, personAccess } from "../../server/access/can.ts";
import { type Permission } from "../../server/access/permissions.ts";
import { dbTables } from "../../server/api/database.ts";
import { runConsole } from "../../server/api/metrics.ts";
import { config } from "../../server/config.ts";
import { exec, query, queryWithStats } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { TELEMETRY_TABLES } from "../../server/state/telemetry-tables.ts";

/** What someone may read, held against a real ClickHouse: every table and view, two projects, two environments. */
const CH = process.env.CLICKHOUSE_URL;
const { database } = config.clickhouse;

const shop = { id: "default", dataKey: "" };
const warehouse = { id: "warehouse", dataKey: "ware'house" };
const VIEWS = ["events", "requests", "task_attempts", "queries", "provider_calls"];

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  for (const table of TELEMETRY_TABLES) {
    // Old rows are deleted as they arrive, so every row happened today.
    const times = await query<{ name: string }>("SELECT name FROM system.columns WHERE database = currentDatabase() AND table = {table:String} AND match(type, '^(SimpleAggregateFunction\\\\(\\\\w+, )?DateTime') AND default_kind = ''", { params: { table } });
    const names = times.map(({ name }) => name);
    const rows = [shop, warehouse].flatMap(({ dataKey }) => ["PRD", "STG"].map((environment) => `('${[dataKey.replace("'", "\\'"), environment].join("', '")}'${", now()".repeat(names.length)})`));
    await exec(`INSERT INTO ${table} (${["Project", "Environment", ...names].join(", ")}) VALUES ${rows.join(", ")}`);
  }
  await exec(`INSERT INTO logs (Project, Environment, Timestamp, LogAttributes) SELECT Project, Environment, now(), map('method', 'GET', 'route.pattern', '/x', 'task.kind', 'send') FROM task_mirror`);
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${database} SYNC`, { withDatabase: false });
});

const all = (project: typeof shop, environments: string[] | null = null): Reading => ({ project, environments: environments && new Set(environments) });
const seen = async (source: string) => (await query<{ row: string }>(`SELECT DISTINCT concat(Project, '|', Environment) AS row FROM ${source} ORDER BY row`)).map(({ row }) => row);

describe.skipIf(!CH)("a reading", () => {
  test("limits every table, and a table that holds telemetry cannot be forgotten", async () => {
    const holding = await query<{ table: string }>("SELECT DISTINCT table FROM system.columns WHERE database = currentDatabase() AND name = 'Project' ORDER BY table");
    expect(holding.map(({ table }) => table).filter((table) => !VIEWS.includes(table) && !table.endsWith("_mv"))).toEqual([...TELEMETRY_TABLES].sort());
    for (const table of TELEMETRY_TABLES) {
      expect(await reading(all(shop), () => seen(table)), table).toEqual(["|PRD", "|STG"]);
      expect(await reading(all(warehouse, ["STG"]), () => seen(table)), table).toEqual(["ware'house|STG"]);
      expect(await reading("nothing", () => seen(table)), table).toEqual([]);
      expect((await forVigie(() => seen(table))).length, table).toBe(4);
    }
  });

  test("holds through views, joins, aliases and subqueries", async () => {
    for (const view of VIEWS) for (const row of await reading(all(shop, ["PRD"]), () => seen(view))) expect(row, view).toBe("|PRD");
    const joined = "(SELECT l.Project AS Project, r.Environment AS Environment FROM logs AS l CROSS JOIN req_1m AS r)";
    expect(await reading(all(shop, ["PRD"]), () => seen(joined))).toEqual(["|PRD"]);
    expect(await reading(all(shop, ["PRD"]), () => seen(`(WITH every AS (SELECT * FROM ${database}.logs) SELECT * FROM every)`))).toEqual(["|PRD"]);
  });

  test("the list of tables counts only what this person may read, and sizes are for who runs the server", async () => {
    const person = personAccess({ userId: "u" }, [{ project: "warehouse", environments: new Set(["STG"]), permissions: new Set<Permission>(["telemetry:read"]) }]);
    const theirs = await reading(all(warehouse, ["STG"]), () => dbTables({ source: "ch" }, { name: "Ana", access: person }));
    expect(theirs.find(({ name }) => name === "spans")).toEqual({ name: "spans", rows: 1, bytes: 0 });
    const owner = await reading(all(warehouse), () => dbTables({ source: "ch" }, { name: "Olu", access: localAccess() }));
    expect(owner.find(({ name }) => name === "spans")?.rows).toBe(2);
    expect(owner.find(({ name }) => name === "spans")?.bytes).toBeGreaterThan(0);
  });

  test("SQL someone typed cannot take the limit off", async () => {
    const typed = "SELECT count() AS n FROM task_mirror SETTINGS additional_table_filters = {}";
    await reading(all(shop), async () => {
      await expect(query(typed, { readonly: true })).rejects.toMatchObject({ raw: expect.stringContaining("READONLY") });
      await expect(queryWithStats(typed, { readonly: true })).rejects.toMatchObject({ raw: expect.stringContaining("READONLY") });
      const { rows } = await runConsole({ env: "PRD", from: 0, to: Date.now(), sql: "SELECT count() AS n FROM task_mirror" });
      expect(rows).toEqual([{ n: 2 }]);
    });
  });

  test("goes along with what runs later", async () => {
    const later = reading(all(warehouse), () => stillReading(() => seen("spans")));
    expect(await later()).toEqual(["ware'house|PRD", "ware'house|STG"]);
    const inTurn = await reading(all(shop), async () => {
      await Bun.sleep(1);
      return Promise.all([seen("spans"), reading(all(warehouse), () => seen("spans"))]);
    });
    expect(inTurn).toEqual([["|PRD", "|STG"], ["ware'house|PRD", "ware'house|STG"]]);
  });
});

test("what someone may read comes from their grants", () => {
  const permissions = new Set<Permission>(["telemetry:read"]);
  const person = personAccess({ userId: "u" }, [
    { project: "default", environments: new Set(["STG"]), permissions },
    { project: "default", environments: new Set(["DEV"]), permissions },
    { project: "warehouse", environments: null, permissions: new Set<Permission>(["releases:write"]) },
  ]);
  expect(readingOf(person, shop)).toEqual({ project: shop, environments: new Set(["STG", "DEV"]), people: new Set() });
  expect(readingOf(person, warehouse)).toBe("nothing");
  expect(covers(readingOf(person, shop), { Project: "", Environment: "STG" })).toBe(true);
  expect(covers(readingOf(person, shop), { Project: "", Environment: "PRD" })).toBe(false);
  expect(covers(all(shop), { Project: "ware'house", Environment: "PRD" })).toBe(false);
});

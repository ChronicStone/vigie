import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CH = process.env.CLICKHOUSE_URL;
const PG = process.env.VIGIE_TEST_APP_DB;

/** Against a real Postgres: what a table's page says of it, to whom, and in which order its rows come. */
test.skipIf(!CH || !PG)("a table says its size, its indexes and its rows to whoever may read them, and to nobody else", async () => {
  const database = `vigie_tables_${process.pid}`;
  const script = `
    const { SQL } = await import("bun");
    const pg = new SQL(process.env.VIGIE_APP_DATABASE_URL);
    await pg\`DROP TABLE IF EXISTS basket_line, basket\`;
    await pg\`CREATE TABLE basket (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, api_key text, paid_at timestamptz, note text)\`;
    await pg\`CREATE TABLE basket_line (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, basket_id bigint NOT NULL REFERENCES basket)\`;
    await pg\`INSERT INTO basket (name, api_key, paid_at) SELECT 'b' || n, 'SECRET', CASE WHEN n < 3 THEN now() - n * interval '1 day' END FROM generate_series(1, 5) n\`;
    await pg\`CREATE INDEX basket_note ON basket (note)\`;
    await pg\`ANALYZE basket\`;
    const { migrate } = await import("./server/schema.ts");
    await migrate();
    const { tablePage, tableSizes } = await import("./server/api/tables.ts");
    const { dbRows } = await import("./server/api/database.ts");
    const { localAccess, personAccess } = await import("./server/access/can.ts");
    const { config } = await import("./server/config.ts");
    const owner = { name: "Olu", through: "app", access: localAccess() };
    const reader = { name: "Ana", through: "app", access: personAccess({ id: "ana", name: "Ana" }, [{ project: null, environments: null, permissions: new Set(["telemetry:read"]) }]) };
    const env = config.mainEnvironment;
    const asked = { env, from: Date.now() - 3600000, to: Date.now(), table: "basket" };
    const page = await tablePage(asked, owner);
    const refused = await tablePage(asked, reader).then(() => "shown", (error) => error.message);
    const elsewhere = await tablePage({ ...asked, env: "OTHER" }, owner).then(() => "shown", (error) => error.message);
    const rows = async (sort) => (await dbRows({ source: "pg", table: "basket", ...sort }, owner)).rows.map((row) => row.name);
    console.log(JSON.stringify({
      may: page.may, rows: page.about.rows, columns: page.about.columns.map(({ name }) => name), idle: page.about.indexes.filter(({ idle }) => idle).map(({ name }) => name), links: page.about.links,
      refused, elsewhere, sizes: [(await tableSizes({ env }, owner)).some(({ name }) => name === "basket"), await tableSizes({ env }, reader)],
      newest: await rows({}), paid: await rows({ sort: "paid_at", desc: true }),
    }));
    await pg\`DROP TABLE basket_line, basket\`;
    process.exit(0);
  `;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, CLICKHOUSE_DATABASE: database, VIGIE_APP_DATABASE_URL: PG!, VIGIE_DATA_DIR: mkdtempSync(join(tmpdir(), "vigie-tables-")) }, stdout: "pipe", stderr: "inherit" });
  const out = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").at(-1)!);
  await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  expect(out.may).toEqual({ rows: true, sql: true });
  expect(out.rows).toBe(5);
  expect(out.columns).toEqual(["id", "name", "paid_at", "note"]);
  expect(out.idle).toEqual(["basket_note"]);
  expect(out.links).toEqual([{ table: "basket_line", column: "basket_id", to: "id" }]);
  expect(out.refused).toStartWith("404|");
  expect(out.elsewhere).toStartWith("404|");
  expect(out.sizes).toEqual([true, null]);
  expect(out.newest).toEqual(["b5", "b4", "b3", "b2", "b1"]);
  // What has no date comes after what has one.
  expect(out.paid.slice(0, 2)).toEqual(["b1", "b2"]);
}, 60_000);

/** The queries on a table come from telemetry: they stay readable while the database they run on is away. */
test.skipIf(!CH)("a table whose database does not answer still shows the queries on it", async () => {
  const database = `vigie_tables_away_${process.pid}`;
  const script = `
    const { migrate } = await import("./server/schema.ts");
    await migrate();
    const { accept, flushAll } = await import("./server/ingest/pipeline.ts");
    const { tablePage } = await import("./server/api/tables.ts");
    const { localAccess } = await import("./server/access/can.ts");
    const { config } = await import("./server/config.ts");
    const owner = { name: "Olu", through: "app", access: localAccess() };
    const env = config.mainEnvironment;
    const text = (key, stringValue) => ({ key, value: { stringValue } });
    const start = BigInt(Date.now() - 120_000) * 1000000n;
    accept("traces", { resourceSpans: [{ resource: { attributes: [text("service.name", "shop"), text("deployment.environment.name", env)] }, scopeSpans: [{ spans: [{ traceId: "a".repeat(32), spanId: "b".repeat(16), name: "SELECT basket", kind: 3, startTimeUnixNano: String(start), endTimeUnixNano: String(start + 5000000n), attributes: [text("db.system.name", "postgresql"), text("db.query.text", "SELECT * FROM basket WHERE id = $1")] }] }] }] });
    await flushAll();
    const asked = { env, from: Date.now() - 3600000, to: Date.now() + 1000 };
    const page = await tablePage({ ...asked, table: "basket" }, owner);
    const unknown = await tablePage({ ...asked, table: "nowhere" }, owner).then(() => "shown", (error) => error.status);
    console.log(JSON.stringify({ queries: page.queries.length, about: page.about, away: page.away, may: page.may, unknown }));
    process.exit(0);
  `;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, CLICKHOUSE_DATABASE: database, VIGIE_APP_DATABASE_URL: "postgres://nobody@127.0.0.1:1/none", VIGIE_DATA_DIR: mkdtempSync(join(tmpdir(), "vigie-away-")) }, stdout: "pipe", stderr: "inherit" });
  const out = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").at(-1)!);
  await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  expect(out).toEqual({ queries: 1, about: null, away: true, may: { rows: true, sql: true }, unknown: 503 });
}, 60_000);

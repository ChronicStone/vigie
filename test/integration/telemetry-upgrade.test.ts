import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TELEMETRY_MIGRATIONS } from "../../server/state/migrations/telemetry.ts";

/** Fills V1's ClickHouse tables, upgrades them, then sends rows from a second project. */
const CH = process.env.CLICKHOUSE_URL;
const database = `vigie_telemetry_${process.pid}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-telemetry-"));

const script = `
  const { exec, insert, query } = await import("./server/lib/clickhouse.ts");
  const { TELEMETRY_MIGRATIONS } = await import("./server/state/migrations/telemetry.ts");
  const { migrate, environmentsSeen } = await import("./server/schema.ts");
  const { TELEMETRY_TABLES } = await import("./server/state/telemetry-tables.ts");
  const now = new Date().toISOString();
  const send = async (project) => {
    await insert("logs", JSON.stringify({ Timestamp: now, ServiceName: "api", Environment: "PRD", Body: "order 42 shipped", LogAttributes: { method: "GET", "route.pattern": "/orders", status: "200", durationMs: "12" }, ...project }));
    await insert("spans", JSON.stringify({ Timestamp: now, TraceId: "t" + (project.Project ?? ""), SpanId: "s", SpanName: "SELECT", ServiceName: "api", Environment: "PRD", Duration: 1000, SpanAttributes: { "db.query.text": "SELECT 1", "db.system": "postgresql" }, ...project }));
  };

  await exec("CREATE DATABASE IF NOT EXISTS " + process.env.CLICKHOUSE_DATABASE, { withDatabase: false });
  for (const statement of TELEMETRY_MIGRATIONS[0].statements({})) await exec(statement);
  await send({});
  const task = { Id: "1", Kind: "orders.ship", State: "QUEUED", RunAt: now, CreatedAt: now, UpdatedAt: now };
  await insert("task_mirror", JSON.stringify(task));
  await insert("switch_changes", JSON.stringify({ Id: "1", Key: "shipping", Enabled: 1, CreatedAt: now }));

  // An owner who keeps them longer than Vigie does by itself.
  await exec("ALTER TABLE task_mirror MODIFY TTL toDateTime(CreatedAt) + INTERVAL 800 DAY");
  await exec("ALTER TABLE switch_changes REMOVE TTL");
  const old = new Date(Date.now() - 500 * 86_400_000).toISOString();
  await insert("task_mirror", JSON.stringify({ ...task, Id: "old", State: "OLD", CreatedAt: old, UpdatedAt: old, RunAt: old }));
  await insert("switch_changes", JSON.stringify({ Id: "old", Key: "old", Enabled: 1, CreatedAt: old }));

  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = (to, init) => { asked.push(String(init?.body ?? "")); return real(to, init); };
  await migrate();
  globalThis.fetch = real;
  // As if the first upgrade had stopped just before it was written down.
  await exec("TRUNCATE TABLE migration");
  await migrate();
  await migrate();

  await send({ Project: "billing", BodyTemplate: "order {number} shipped" });
  await insert("task_mirror", JSON.stringify({ ...task, State: "DONE", Environment: "PRD", UpdatedAt: new Date(Date.now() + 1000).toISOString() }));

  const perProject = {};
  for (const table of ["logs", "spans", "trace_index", "req_1m", "query_1m", "edges_5m", "events", "requests", "queries"]) perProject[table] = await query("SELECT Project, count() AS n FROM " + table + " GROUP BY Project ORDER BY Project");
  const columns = await query("SELECT table, countIf(name IN ('Project', 'Environment')) AS both FROM system.columns WHERE database = currentDatabase() GROUP BY table");
  const views = await query("SELECT name FROM system.tables WHERE database = currentDatabase() AND engine LIKE '%View' ORDER BY name");
  console.log(JSON.stringify({
    beforeDone: asked.flatMap((sql, i) => (sql.startsWith("INSERT INTO migration") ? [asked[i - 1]] : [])),
    perProject, columns, tables: TELEMETRY_TABLES, views: views.map((v) => v.name),
    requests: await query("SELECT Project, sum(Requests) AS n FROM req_1m GROUP BY Project ORDER BY Project"),
    templates: await query("SELECT BodyTemplate AS template, BodyTemplateHash = 0 AS none FROM logs ORDER BY template"),
    tasks: await query("SELECT State AS state, Environment AS environment FROM task_mirror FINAL ORDER BY state"),
    switches: await query("SELECT Key AS key, Environment AS environment FROM switch_changes FINAL ORDER BY key"),
    steps: await query("SELECT Id AS id FROM migration ORDER BY Id"),
    environments: await environmentsSeen(),
  }));
  process.exit(0);
`;

type Answer = { beforeDone: string[]; perProject: Record<string, { Project: string; n: number }[]>; columns: { table: string; both: number }[]; tables: string[]; views: string[]; requests: unknown[]; templates: unknown[]; tasks: unknown[]; switches: unknown[]; steps: unknown[]; environments: string[] };
let answer: Answer;

beforeAll(async () => {
  if (!CH) return;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, CLICKHOUSE_DATABASE: database, VIGIE_MODE: "server", VIGIE_ENVS: "PRD,STG", VIGIE_DATA_DIR: dataDir }, stdout: "pipe", stderr: "inherit" });
  answer = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").at(-1)!) as Answer;
}, 60_000);

afterAll(async () => {
  rmSync(dataDir, { recursive: true, force: true });
  if (CH) await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
});

test.skipIf(!CH)("V1's rows stay, in the default project, and a new project's rows never mix with them", () => {
  for (const [table, rows] of Object.entries(answer.perProject)) expect({ table, rows }).toEqual({ table, rows: [{ Project: "", n: 1 }, { Project: "billing", n: 1 }] });
  expect(answer.requests).toEqual([{ Project: "", n: 1 }, { Project: "billing", n: 1 }]);
});

test.skipIf(!CH)("every telemetry table can be limited by project and environment", () => {
  const expected = Object.fromEntries(answer.tables.map((table) => [table, 2]));
  const stored = answer.columns.filter(({ table }) => table !== "migration" && !answer.views.includes(table));
  expect(Object.fromEntries(stored.map(({ table, both }) => [table, both]))).toEqual(expected);
  const read = answer.columns.filter(({ table }) => answer.views.includes(table) && !table.endsWith("_mv"));
  expect(read.map(({ both }) => both)).toEqual([2, 2, 2, 2, 2]);
});

test.skipIf(!CH)("a task copied before the upgrade is the same row after it, for as long as its owner chose", () => {
  expect(answer.tasks).toEqual([{ state: "DONE", environment: "PRD" }, { state: "OLD", environment: "PRD" }]);
  expect(answer.switches).toEqual([{ key: "old", environment: "PRD" }, { key: "shipping", environment: "PRD" }]);
});

test.skipIf(!CH)("a line without a template says so", () => {
  expect(answer.templates).toEqual([{ template: "", none: 1 }, { template: "order {number} shipped", none: 0 }]);
});

test.skipIf(!CH)("an upgrade that stopped halfway can run again", () => {
  expect(answer.steps).toEqual(TELEMETRY_MIGRATIONS.map((_, index) => ({ id: index + 1 })));
  expect(answer.environments).toEqual(["PRD"]);
});

test.skipIf(!CH)("what a step wrote is on the disk before the step is called done: a power cut takes neither, or both", () => {
  expect(answer.beforeDone).toEqual(TELEMETRY_MIGRATIONS.map(() => "SYSTEM SYNC FILE CACHE"));
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editRetention, retentionOf } from "../../server/api/retention.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { type Doer } from "../../server/access/types.ts";
import { type Actor } from "../../server/api/http.ts";
import { config } from "../../server/config.ts";
import { exec, insert, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { projectToRun } from "../../server/access/projects.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { letGo } from "../../server/state/retention.ts";
import { addProject, owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const DAY = 86_400_000;
const NOW = Date.now();
const WAREHOUSE = "warehouse";
const ada: Actor = { ...(owner as Doer), id: "ada", through: "app" };

const row = (project: string, days: number) => ({ Timestamp: new Date(NOW - days * DAY).toISOString(), Project: project, Environment: "PRD", ServiceName: "api" });
const write = (table: string, rows: object[]) => insert(table, rows.map((each) => JSON.stringify(each)).join("\n"));
/** How old the rows are, in days, for the first project and for the second. */
async function ages(table: string, by = "Timestamp") {
  const rows = await query<{ project: string; age: number }>(`SELECT Project AS project, dateDiff('day', toDate(${by}), today()) AS age FROM ${table} ORDER BY age`);
  return [rows.filter(({ project }) => !project).map(({ age }) => age), rows.filter(({ project }) => project).map(({ age }) => age)];
}
const engine = async (table: string) => (await query<{ engine: string }>(`SELECT engine_full AS engine FROM system.tables WHERE database = currentDatabase() AND name = '${table}'`))[0]!.engine;
const keeps = (project: string) => projectToRun(authDb, project).retention;
/** ClickHouse deletes in its own time. */
async function until<T>(read: () => Promise<T>, wanted: T) {
  const end = Date.now() + 20_000;
  while (Date.now() < end && !Bun.deepEquals(await read(), wanted)) await Bun.sleep(100);
  expect<unknown>(await read()).toEqual(wanted);
}

describe.skipIf(!CH)("how long telemetry is kept", () => {
  beforeAll(async () => {
    await migrate();
    await startAccounts();
    addProject(WAREHOUSE);
    // What an owner of Vigie 1 could do: longer on one table, and a rule of their own on another.
    await exec("ALTER TABLE logs MODIFY TTL toDateTime(Timestamp) + INTERVAL 200 DAY");
    await exec("ALTER TABLE spans MODIFY TTL toDateTime(Timestamp) + INTERVAL 10 DAY DELETE WHERE ServiceName = 'noisy'");
    await write("logs", [row("", 1), row("", 150), row(WAREHOUSE, 1), row(WAREHOUSE, 15), row(WAREHOUSE, 150)]);
    await write("spans", [row("", 1), row("", 90), row(WAREHOUSE, 90)]);
    await letGo();
  }, 60_000);
  afterAll(async () => {
    await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
  });

  test("starts from what the tables say, so an upgrade deletes nothing an owner chose to keep", async () => {
    expect(keeps(DEFAULT_PROJECT)).toEqual({ traces: 30, metrics: 30, logs: 200, summaries: 400 });
    expect(keeps(WAREHOUSE)).toEqual(keeps(DEFAULT_PROJECT));
    expect(await engine("logs")).toContain("toIntervalDay(200)");
    expect(await ages("logs")).toEqual([[1, 150], [1, 15, 150]]);
    // Pipes were kept 90 days, all other summaries 400.
    expect(await engine("edges_5m")).toContain("toIntervalDay(400)");
  });

  test("a project that keeps less loses its own old rows, and only those", async () => {
    await editRetention({ project: WAREHOUSE, logs: 10 }, ada);
    await letGo();
    await until(() => ages("logs"), [[1, 150], [1]]);
    expect(await engine("logs")).toContain("toIntervalDay(200)");
  });

  test("a project that keeps more makes the table wait for it, and the other still loses its own", async () => {
    await editRetention({ project: WAREHOUSE, traces: 60 }, ada);
    // Before the rows are written, or ClickHouse may let go of them by the old rule.
    await letGo();
    expect(await engine("trace_index")).toContain("toIntervalDay(60)");
    await exec(`INSERT INTO trace_index (Day, TraceId, Environment, Project) SELECT today() - age, toString(age), 'PRD', project FROM (SELECT arrayJoin([2, 45]) AS age, arrayJoin(['', '${WAREHOUSE}']) AS project)`);
    await letGo();
    await until(async () => (await query<{ project: string; age: number }>("SELECT Project AS project, dateDiff('day', Day, today()) AS age FROM trace_index WHERE TraceId IN ('2', '45') ORDER BY project, age")).map(({ project, age }): [string, number] => [project, age]), [["", 2], [WAREHOUSE, 2], [WAREHOUSE, 45]]);
  });

  test("a rule someone wrote on a table by hand stays as it is, and nothing is deleted from it", async () => {
    expect(await engine("spans")).toContain("WHERE ServiceName = 'noisy'");
    expect(await ages("spans")).toEqual([[1, 90], [90]]);
  });

  test("shorter for everyone, and the table lets go by itself", async () => {
    await editRetention({ project: DEFAULT_PROJECT, logs: 30 }, ada);
    await letGo();
    expect(await engine("logs")).toContain("toIntervalDay(30)");
    await exec("OPTIMIZE TABLE logs FINAL");
    await until(() => ages("logs"), [[1], [1]]);
  });

  test("says what each kind takes, for one project", async () => {
    const kinds = await retentionOf(DEFAULT_PROJECT, ada);
    const logs = kinds.find(({ kind }) => kind === "logs")!;
    expect(kinds.map(({ kind, days, byHand }) => [kind, days, byHand])).toEqual([["traces", 30, true], ["metrics", 30, false], ["logs", 30, false], ["summaries", 400, false]]);
    expect(logs.bytes).toBeGreaterThan(0);
    expect(logs.bytesPerDay).toBeCloseTo(logs.bytes / 7, 5);
    expect(logs.first).toBe(new Date(NOW - DAY).toISOString().slice(0, 10));
  });
});

/** One start of Vigie 2 in a process of its own: its first gives the tables of Vigie 1, with the days their owner chose, and rows of several ages. */
const START = `
  const { exec, insert, query } = await import("./server/lib/clickhouse.ts");
  const { TELEMETRY_MIGRATIONS } = await import("./server/state/migrations/telemetry.ts");
  const { migrate } = await import("./server/schema.ts");
  const chosen = JSON.parse(process.env.CHOSEN);
  if (chosen) {
    await exec("CREATE DATABASE " + process.env.CLICKHOUSE_DATABASE, { withDatabase: false });
    for (const statement of TELEMETRY_MIGRATIONS[0].statements({})) await exec(statement);
    for (const [table, days] of Object.entries(chosen)) await exec("ALTER TABLE " + table + " MODIFY TTL " + (table === "spans" ? "toDateTime(Timestamp)" : "Day") + " + INTERVAL " + days + " DAY");
    await insert("spans", [2, 45].map((age) => JSON.stringify({ Timestamp: new Date(Date.now() - age * 86_400_000).toISOString(), TraceId: "t" + age, SpanId: "s", ServiceName: "api", Environment: "PRD" })).join("\\n"));
  }
  await migrate();
  const { startAccounts } = await import("./test/support/new-server.ts");
  await startAccounts();
  const { letGo } = await import("./server/state/retention.ts");
  if (process.env.STOPS !== "before the days are read") await letGo();
  const { authDb } = await import("./server/state/auth-db.ts");
  const tables = await query("SELECT name, toUInt32OrZero(extract(engine_full, 'toIntervalDay\\\\((\\\\d+)\\\\)')) AS days FROM system.tables WHERE database = currentDatabase() AND name IN ('spans', 'trace_index', 'run_events')");
  const ages = await query("SELECT dateDiff('day', toDate(Timestamp), today()) AS age FROM spans ORDER BY age");
  console.log(JSON.stringify({ traces: JSON.parse(authDb.query("SELECT retention FROM project").get().retention).traces, ...Object.fromEntries(tables.map(({ name, days }) => [name, days])), ages: ages.map(({ age }) => age) }));
  process.exit(0);
`;

describe.skipIf(!CH)("the days that an owner of Vigie 1 chose for traces", () => {
  const places: { database: string; dir: string }[] = [];
  const upgraded = () => {
    const place = { database: `vigie_kept_${process.pid}_${places.length}`, dir: mkdtempSync(join(tmpdir(), "vigie-kept-")) };
    places.push(place);
    return async (chosen: Record<string, number> | null, stops = "") => {
      const child = Bun.spawn(["bun", "-e", START], { env: { ...process.env, CLICKHOUSE_DATABASE: place.database, VIGIE_DATA_DIR: place.dir, VIGIE_MODE: "server", CHOSEN: JSON.stringify(chosen), STOPS: stops }, stdout: "pipe", stderr: "inherit" });
      return JSON.parse((await new Response(child.stdout).text()).trim().split("\n").at(-1)!) as unknown;
    };
  };
  const all = (days: number) => ({ traces: days, spans: days, trace_index: days, run_events: days });
  afterAll(async () => {
    for (const { database, dir } of places) {
      await exec(`DROP DATABASE IF EXISTS ${database} SYNC`, { withDatabase: false });
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fewer than ours: they stay, for the tables of Vigie 2 too, and at the second start", async () => {
    const start = upgraded();
    expect(await start({ spans: 7, trace_index: 7 })).toMatchObject(all(7));
    expect(await start(null)).toMatchObject(all(7));
  }, 60_000);

  test("more than ours: nothing they kept is deleted, at the first start or the second", async () => {
    const start = upgraded();
    expect(await start({ spans: 60, trace_index: 60 })).toEqual({ ...all(60), ages: [2, 45] });
    expect(await start(null)).toEqual({ ...all(60), ages: [2, 45] });
  }, 60_000);

  test("on the spans only: the index of traces follows them, it is of no use without them", async () => {
    expect(await upgraded()({ spans: 7 })).toMatchObject(all(7));
  }, 60_000);

  test("a first start that stops before the days are read: the second one reads them", async () => {
    const start = upgraded();
    await start({ spans: 7, trace_index: 7 }, "before the days are read");
    expect(await start(null)).toMatchObject(all(7));
  }, 60_000);
});

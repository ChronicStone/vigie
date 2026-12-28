/** Reading what many pages read, on a store that had rows before the columns and indexes that make it fast, and on many rows. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { config } from "../../server/config.ts";
import { reading, type Reading } from "../../server/access/reading.ts";
import { openRuns } from "../../server/api/open-runs.ts";
import { providerPage } from "../../server/api/providers.ts";
import { scopeOf } from "../../server/api/http.ts";
import { traceApart, traceField, traceLines } from "../../server/api/trace-list.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { onOwnColumns, OWN_COLUMNS, ownColumn } from "../../server/lib/own-columns.ts";
import { migrate } from "../../server/schema.ts";

const CH = process.env.CLICKHOUSE_URL;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const day = { env: "PRD", from: NOW - 86_400_000, to: NOW };
const seconds = Math.floor(NOW / 1000);
const written = async () => {
  while ((await query<{ n: number }>("SELECT count() AS n FROM system.mutations WHERE database = currentDatabase() AND NOT is_done"))[0]!.n) await Bun.sleep(50);
};

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  // The store of a version that knew none of them.
  for (const [table, map, names] of [["logs", "LogAttributes", OWN_COLUMNS.logs], ["spans", "SpanAttributes", OWN_COLUMNS.spans]] as const) {
    const indexes = await query<{ name: string }>("SELECT name FROM system.data_skipping_indices WHERE database = currentDatabase() AND table = {table:String} AND name NOT IN ('idx_trace', 'idx_event', 'idx_body', 'idx_fp', 'idx_ai')", { params: { table } });
    // `idx_task` of the spans is as old as the table.
    await exec(`ALTER TABLE ${table} ${indexes.filter(({ name }) => table === "logs" || name !== "idx_task").map(({ name }) => `DROP INDEX ${name}`).join(", ")}`);
    await exec("DROP VIEW IF EXISTS task_attempts, provider_calls, queries");
    await exec(`ALTER TABLE ${table} ${[...names.map(ownColumn), ...(table === "spans" ? ["Begins", "HasStatement", "RecordedTasks"] : [])].map((name) => `DROP COLUMN ${name}`).join(", ")}`);
    // Every field with a value in some rows, and missing in others.
    const fields = names.map((name, i) => `'${name}', if(number % ${2 + (i % 5)} = 0, '', concat('${i}', toString(number % 7)))`).join(", ");
    await exec(`INSERT INTO ${table} (Environment, Timestamp, TraceId, ServiceName, ${map}) SELECT 'OLD', toDateTime64(${seconds} - number, 9), toString(number), 'shop', map(${fields}) FROM numbers(500)`);
  }
  await exec("INSERT INTO spans (Environment, Timestamp, TraceId, ServiceName, Duration, SpanAttributes) SELECT 'OLD', now(), 'sql', 'shop', 1, map('db.query.text', 'SELECT 1') FROM numbers(3)");
}, 120_000);
afterAll(async () => { if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false }); });

describe.skipIf(!CH)("columns made from fields", () => {
  const every = (table: "logs" | "spans", map: string) => `SELECT ${[...OWN_COLUMNS[table].map((name, i) => `sum(cityHash64(TraceId, ${map}['${name}'])) AS f${i}`), ...(table === "spans" ? ["countIf(DbStatement != '') AS said, countIf(DbStatement = '') AS silent"] : [])].join(", ")} FROM ${table} WHERE Environment = 'OLD'`;
  /** The query as it was written, which only opens the map. */
  const raw = async (sql: string) => JSON.parse(await (await fetch(`${CH}/?database=${config.clickhouse.database}&default_format=JSON&output_format_json_quote_64bit_integers=0`, { method: "POST", body: sql, headers: { "x-clickhouse-user": config.clickhouse.user, "x-clickhouse-key": config.clickhouse.password } })).text()).data[0];

  test("say the same as the map, before and after ClickHouse wrote them for the rows from before", async () => {
    const before = { logs: await raw(every("logs", "LogAttributes")), spans: await raw(every("spans", "SpanAttributes")) };
    expect(before.spans).toMatchObject({ said: 3, silent: 500 });
    await exec("SYSTEM STOP MERGES logs");
    await exec("SYSTEM STOP MERGES spans");
    await migrate();
    for (const [table, map] of [["logs", "LogAttributes"], ["spans", "SpanAttributes"]] as const) {
      expect(onOwnColumns(every(table, map))).not.toContain(`${map}[`);
      expect((await query(every(table, map)))[0]).toEqual(before[table]);
    }
    await exec("SYSTEM START MERGES logs");
    await exec("SYSTEM START MERGES spans");
    await written();
    for (const [table, map] of [["logs", "LogAttributes"], ["spans", "SpanAttributes"]] as const) expect((await query(every(table, map)))[0]).toEqual(before[table]);
  }, 60_000);

  test("say the same to someone who sees people as aliases", async () => {
    const what: Reading = { project: { id: "shop", dataKey: "" } as never, environments: new Set(["OLD"]) };
    const sql = "SELECT LogAttributes['task.key'] AS key, count() AS n FROM logs WHERE LogAttributes['taskOutcome.type'] != '' GROUP BY key ORDER BY key";
    expect(await reading(what, () => query(sql))).toEqual(await query(sql));
  });

  test("a second start has nothing left to do", async () => {
    const steps = () => query<{ n: number }>("SELECT count() AS n FROM system.mutations WHERE database = currentDatabase()");
    const before = await steps();
    await migrate();
    expect(await steps()).toEqual(before);
  });
});

describe.skipIf(!CH)("many rows", () => {
  const TRACES = 210_000;
  /** A server of 900 MB, with all the counts made from each row, takes them a few at a time. */
  const FEW = "SETTINGS max_threads = 1, max_insert_threads = 1, max_block_size = 20000, min_insert_block_size_rows = 20000";
  beforeAll(async () => {
    if (!CH) return;
    const insert = `INSERT INTO spans (Environment, Timestamp, TraceId, SpanId, ParentSpanId, SpanName, SpanKind, ServiceName, Duration, StatusCode, SpanAttributes) ${FEW} SELECT 'PRD'`;
    const at = (later = 0) => `addMilliseconds(toDateTime64(${seconds} - 80000, 9), number * 300 + ${later})`;
    // One in ten failed. Every trace is called by another service of ours once more, and 500 are called by someone else.
    await exec(`${insert}, ${at()}, leftPad(toString(number), 32, '0'), 'a', '', 'GET /v1/cart', 'Server', 'api', 1000000 * (1 + number % 500), if(number % 10 = 0, 'Error', 'Ok'), map() FROM numbers(${TRACES})`);
    await exec(`${insert}, ${at(10)}, leftPad(toString(number), 32, '0'), 'b', 'a', 'GET /stock', 'Server', 'stock', 900000, 'Ok', map() FROM numbers(${TRACES})`);
    await exec(`${insert}, ${at()}, concat('out', leftPad(toString(number), 29, '0')), 'c', 'unseen', 'GET /v1/feed', 'Server', 'api', 700000000, 'Ok', map() FROM numbers(500)`);
    await exec(`${insert}, ${at(20)}, leftPad(toString(number), 32, '0'), 'd', 'a', 'POST pay', 'Client', 'api', 5000000, 'Ok', map('server.address', 'api.pay.example', 'http.request.method', 'POST') FROM numbers(60000)`);
    await exec(`INSERT INTO logs (Environment, Timestamp, TraceId, ServiceName, LogAttributes) ${FEW} SELECT 'PRD', ${at(1000)}, leftPad(toString(number), 32, '0'), 'api', map('method', 'GET', 'route.pattern', if(number % 3 = 0, '/v1/cart', '/v1/pay'), 'status', '200') FROM numbers(60000)`);
  }, 120_000);

  test("the picture still holds every trace once", async () => {
    const { cells, sums } = await traceField(day);
    expect(sums.all).toMatchObject({ traces: TRACES + 500, failed: TRACES / 10 });
    const drawn = Object.values(cells).flat();
    expect([2, 3].map((nth) => drawn.reduce((sum, cell) => sum + cell[nth]!, 0))).toEqual([TRACES + 500, TRACES / 10]);
  }, 30_000);

  test("the newest and the longest come first, a page after the other, each trace once", async () => {
    const pages = [await traceLines({ ...day, limit: 100 }), await traceLines({ ...day, limit: 100, offset: 100 })];
    const ids = pages.flatMap(({ rows }) => rows.map(({ id }) => Number(id)));
    expect(ids).toEqual(Array.from({ length: 200 }, (_, i) => TRACES - 1 - i));
    expect(pages[0]!.rows.every(({ name, service }) => name === "GET /v1/cart" && service === "api")).toBe(true);
    // The 500 whose caller is not ours to see took longer than all others.
    const longest = await traceLines({ ...day, slowest: true, limit: 200, offset: 400 });
    expect(longest.rows.map(({ duration }) => duration)).toEqual([...Array(100).fill(700), ...Array(100).fill(500)]);
  }, 30_000);

  test("what sets a box apart is read from a sample, and counted whole", async () => {
    const box = { from: day.from, to: day.to, least: 600, most: 800 };
    const { traces, apart } = await traceApart({ ...day, box });
    expect(traces).toBe(500);
    expect(apart).toBeArray();
  }, 30_000);

  test("who calls a provider adds up to what it was asked, within a few in a hundred", async () => {
    const { calls, callers } = await providerPage({ ...day, host: "api.pay.example" });
    expect(calls).toBe(60_000);
    const share = (entry: string) => callers.find((one) => one.entry === entry)!.calls / calls;
    expect(share("GET /v1/pay")).toBeWithin(0.63, 0.7);
    expect(share("GET /v1/cart")).toBeWithin(0.3, 0.37);
  }, 30_000);

  test("a list of thousands of ids is asked for like a short one", async () => {
    const ids = Array.from({ length: 8000 }, (_, i) => String(i).padStart(32, "0"));
    expect(await query("SELECT count() AS n FROM spans WHERE Environment = 'PRD' AND SpanId = 'a' AND TraceId IN {ids:Array(String)} AND SpanName = {name:String}", { params: { ids, name: "GET /v1/cart" } })).toEqual([{ n: 8000 }]);
  });
});

describe.skipIf(!CH)("runs that are not over", () => {
  const at = (minutes: number) => `'${new Date(NOW - minutes * 60_000).toISOString().slice(0, 23).replace("T", " ")}'`;
  const line = (run: string, minutes: number, fields: Record<string, string>) => `('RUN', ${at(minutes)}, 'worker', map(${Object.entries({ "task.id": run, "task.key": `order:${run}`, ...fields }).flat().map((one) => `'${one}'`).join(", ")}))`;
  test("over is over, unless it was taken again after", async () => {
    const [ended, started] = [{ "task.kind": "ship", outcome: "succeeded", "taskOutcome.type": "DONE" }, { action: "task.started", operation: "task.ship", workerId: "w1" }];
    await exec(`INSERT INTO logs (Environment, Timestamp, ServiceName, LogAttributes) VALUES ${[
      line("done", 9, started), line("done", 8, ended),
      line("again", 9, ended), line("again", 5, started),
      line("later", 9, started), line("later", 8, { ...ended, outcome: "failed", "taskOutcome.type": "RETRY", "taskOutcome.code": "BUSY" }),
    ].join(", ")}`);
    await exec(`INSERT INTO spans (Environment, Timestamp, TraceId, ServiceName, SpanName, EventsName, EventsTimestamp, EventsAttributes) VALUES ('RUN', ${at(20)}, 't', 'api', 'POST /v1/orders', ['task.recorded', 'other', 'task.recorded'], [${at(20)}, ${at(20)}, ${at(3)}], [map('task.id', 'done', 'task.kind', 'ship', 'task.key', 'order:done'), map(), map('task.id', 'new', 'task.kind', 'ship', 'task.key', 'order:new')])`);
    const runs = await openRuns(scopeOf({ env: "RUN", from: day.from, to: NOW }));
    expect(runs.map(({ id, tries, code, key }) => ({ id, tries, code, key })).toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "again", tries: 1, code: "", key: "order:again" },
      { id: "later", tries: 1, code: "BUSY", key: "order:later" },
      { id: "new", tries: 0, code: "", key: "order:new" },
    ]);
    expect(await openRuns(scopeOf({ env: "RUN", from: day.from, to: NOW }), { kind: "none" })).toEqual([]);
  });
});

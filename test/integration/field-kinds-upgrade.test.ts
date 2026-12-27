import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TELEMETRY_MIGRATIONS } from "../../server/state/migrations/telemetry.ts";

/** Upgrades a store that V1 wrote, and one from before `Kinds`, while an app goes on sending to it. */
const CH = process.env.CLICKHOUSE_URL;
const STEP = TELEMETRY_MIGRATIONS.findIndex(({ name }) => name === "what each field is");
const dataDir = mkdtempSync(join(tmpdir(), "vigie-kinds-"));
const databases: string[] = [];

const script = (steps: number) => `
  const { exec, insert, query } = await import("./server/lib/clickhouse.ts");
  const { TELEMETRY_MIGRATIONS } = await import("./server/state/migrations/telemetry.ts");
  const { migrate, columnsToMake } = await import("./server/schema.ts");
  const { logRows, logFacet } = await import("./server/api/logs.ts");
  const now = Date.now();
  const line = (id, more = {}) => JSON.stringify({ Timestamp: new Date(now - 60_000).toISOString(), EventId: id, ServiceName: "shop", Environment: "PRD", Body: "sold", LogAttributes: { operation: "order.paid", zip: "75011", "cart.lines": '[{"sku":"LUN-' + id + '"}]', ...more } });
  await exec("CREATE DATABASE IF NOT EXISTS " + process.env.CLICKHOUSE_DATABASE, { withDatabase: false });
  await exec("CREATE TABLE migration (Id UInt32, Name String, At DateTime DEFAULT now()) ENGINE = MergeTree ORDER BY Id");
  for (const [i, { name, statements }] of TELEMETRY_MIGRATIONS.slice(0, ${steps}).entries()) {
    for (const statement of statements({ mainEnvironment: "PRD" })) await exec(statement);
    await exec("INSERT INTO migration (Id, Name) VALUES (" + (i + 1) + ", '" + name + "')");
  }
  // From there on, each start made the columns that were missing. These two did not exist.
  if (${steps} > 1) {
    for (const statement of await columnsToMake()) await exec(statement);
    await exec("ALTER TABLE logs DROP INDEX idx_values, DROP COLUMN Lists", { settings: { mutations_sync: 1 } });
  }
  await insert("logs", Array.from({ length: 5000 }, (_, i) => line("old" + i, { rank: String(i) })).join("\\n"));
  const all = "SELECT count() AS rows, toString(groupBitXor(cityHash64(EventId, Timestamp, Body, Kind, Operation, LogAttributes))) AS hash FROM logs WHERE startsWith(EventId, 'old')";
  const [before] = await query(all);
  let sent = 0;
  let upgrading = true;
  const sending = (async () => { while (upgrading) { await insert("logs", line("during" + sent)); sent++; } })();
  await migrate();
  await migrate();
  upgrading = false;
  await sending;
  await insert("logs", JSON.stringify({ ...JSON.parse(line("new", { rank: "1" })), Kinds: { zip: "text", coupon: "null" } }));
  const [after] = await query(all);
  const [during] = await query("SELECT count() AS rows FROM logs WHERE startsWith(EventId, 'during')");
  const window = { env: "PRD", from: now - 3_600_000, to: now + 1000 };
  const ids = async (q) => (await logRows({ ...window, q })).rows.map((row) => row.id).toSorted();
  const answer = { before, after, sent, during: during.rows, list: await ids("cart.lines.sku:LUN-old42"), number: await ids("rank>=4990"), zip: (await ids("zip>75000 rank<3")), left: await columnsToMake(), steps: await query("SELECT Id AS id FROM migration ORDER BY Id") };
  while ((await query("SELECT count() AS n FROM system.mutations WHERE database = currentDatabase() AND NOT is_done"))[0].n) await Bun.sleep(100);
  answer.written = await query("SELECT DISTINCT Lists AS lists FROM logs");
  answer.settled = (await query(all))[0];
  console.log(JSON.stringify(answer));
  process.exit(0);
`;
type Answer = { before: { rows: number; hash: string }; after: object; settled: object; sent: number; during: number; list: string[]; number: string[]; zip: string[]; left: string[]; steps: { id: number }[]; written: { lists: string[] }[] };
const answers: Record<string, Answer> = {};
const FROM = { "V1": 1, "the version before": STEP };

beforeAll(async () => {
  if (!CH) return;
  for (const [name, steps] of Object.entries(FROM)) {
    const database = `vigie_kinds_${process.pid}_${steps}`;
    databases.push(database);
    const child = Bun.spawn(["bun", "-e", script(steps)], { env: { ...process.env, CLICKHOUSE_DATABASE: database, VIGIE_MODE: "server", VIGIE_ENVS: "PRD,STG", VIGIE_DATA_DIR: dataDir }, stdout: "pipe", stderr: "inherit" });
    answers[name] = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").at(-1)!) as Answer;
  }
}, 120_000);
afterAll(async () => {
  rmSync(dataDir, { recursive: true, force: true });
  const headers = { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" };
  for (const database of databases) await fetch(`${CH}/`, { method: "POST", headers, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
});

describe.skipIf(!CH).each(Object.keys(FROM))("from %s", (name) => {
  test("no row is lost or changed, and those that arrive meanwhile are stored", () => {
    const { before, after, settled, sent, during } = answers[name]!;
    expect(before.rows).toBe(5000);
    expect([after, settled]).toEqual([before, before]);
    expect(sent).toBeGreaterThan(0);
    expect(during).toBe(sent);
  });

  test("rows from before answer the same questions: a list is looked into, a number is compared", () => {
    const { list, number, zip } = answers[name]!;
    expect(list).toEqual(["old42"]);
    expect(number).toEqual(Array.from({ length: 10 }, (_, i) => `old${4990 + i}`));
    // Nobody wrote down then that it was a text, so it is what it looks like. The new row says so.
    expect(zip).toEqual(["old0", "old1", "old2"]);
  });

  test("it is one step, and nothing is left to do at the next start", () => {
    const { left, steps, written } = answers[name]!;
    expect(left).toEqual([]);
    expect(steps).toHaveLength(TELEMETRY_MIGRATIONS.length);
    expect(written).toEqual([{ lists: ["cart.lines"] }]);
  });
});

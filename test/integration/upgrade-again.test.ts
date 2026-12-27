import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { config } from "../../server/config.ts";
import { exec, insert, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { TELEMETRY_MIGRATIONS } from "../../server/state/migrations/telemetry.ts";
import { workOutPast } from "../../server/state/totals.ts";

/** A store of version 1 that was cut in the middle of its upgrade, or that went back and comes again. */
const CH = process.env.CLICKHOUSE_URL;
const V1 = TELEMETRY_MIGRATIONS[0]!;
const forget = () => db.query("DELETE FROM settings WHERE key LIKE 'metrics worked out until%'").run();
const drop = () => exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });

describe.skipIf(!CH)("an upgrade that does not go in one go", () => {
  beforeEach(async () => {
    forget();
    await drop();
    await exec(`CREATE DATABASE ${config.clickhouse.database}`, { withDatabase: false });
    for (const statement of V1.statements({} as never)) await exec(statement);
    await exec("INSERT INTO task_mirror (Id, CreatedAt, UpdatedAt) SELECT toString(number), now(), now() FROM numbers(500)");
    await exec("CREATE TABLE migration (Id UInt32, Name String, At DateTime DEFAULT now()) ENGINE = MergeTree ORDER BY Id");
    await exec("INSERT INTO migration (Id, Name) VALUES (1, 'V1')");
  });
  afterEach(drop);
  const jobs = async () => (await query<{ n: number }>("SELECT count() AS n FROM task_mirror"))[0]!.n;
  const beside = async () => (await query<{ name: string }>("SELECT name FROM system.tables WHERE database = currentDatabase() AND (name LIKE '%\\_before' OR name LIKE '%\\_next')")).length;

  test("cut between the two halves of a rename: the table is put back", async () => {
    await exec("CREATE TABLE task_mirror_next AS task_mirror");
    await exec("INSERT INTO task_mirror_next SELECT * FROM task_mirror LIMIT 200");
    await exec("RENAME TABLE task_mirror TO task_mirror_before");
    await migrate();
    expect([await jobs(), await beside()]).toEqual([500, 0]);
    await migrate();
    expect(await jobs()).toBe(500);
  }, 60_000);

  test("a store whose table was dropped by such a start starts again", async () => {
    await exec("DROP TABLE task_mirror SYNC");
    await migrate();
    expect([await jobs(), await beside()]).toEqual([0, 0]);
  }, 60_000);

  test("cut after any statement of that step, the next start ends it with all of its rows", async () => {
    const steps = TELEMETRY_MIGRATIONS[1]!.statements({ mainEnvironment: "PRD" });
    const from = steps.findIndex((statement) => statement.includes("task_mirror"));
    const until = steps.findLastIndex((statement) => statement.includes("task_mirror"));
    for (let cut = from; cut <= until; cut++) {
      for (const statement of steps.slice(0, cut + 1)) await exec(statement);
      expect([steps[cut]!.slice(0, 60), steps[cut]!.startsWith("DROP TABLE IF") ? 500 : await jobs()]).toEqual([steps[cut]!.slice(0, 60), 500]);
    }
    await migrate();
    expect([await jobs(), await beside()]).toEqual([500, 0]);
  }, 60_000);

  test("back to version 1 for some hours, and upgraded again: what its counters counted is counted", async () => {
    // As version 1 writes them: no Added, no StartUnix, no Project.
    const day = Math.floor(Date.now() / 86_400_000) * 86_400_000;
    const sendings = (from: number, start: number) => insert("metrics_sum", Array.from({ length: 30 }, (_, i) => JSON.stringify({ TimeUnix: new Date(start + i * 1000).toISOString(), MetricName: "orders", ServiceName: "shop", Environment: "PRD", Attributes: { "service.instance.id": "a" }, Value: from + (i + 1) * 10, IsMonotonic: true, AggregationTemporality: 2 })).join("\n"));
    const counted = async (table = "metrics_sum") => (await query<{ n: number }>(`SELECT sum(Added) AS n FROM ${table}`))[0]!.n;
    await sendings(0, day + 1_000);
    await migrate();
    await workOutPast(0);
    const first = await counted();
    expect(first).toBeGreaterThanOrEqual(290);
    // Its files are the copies of before the upgrade: they know of no such work.
    forget();
    await sendings(300, day + 60_000);
    expect(await counted()).toBe(first);
    await migrate();
    await workOutPast(0);
    expect([await counted(), await counted("metrics_sum_1h")]).toEqual([first + 300, first + 300]);
  }, 60_000);
});

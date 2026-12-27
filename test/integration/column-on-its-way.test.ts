import { afterAll, beforeAll, expect, test } from "bun:test";
import { config } from "../../server/config.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";

const CH = process.env.CLICKHOUSE_URL;
beforeAll(async () => {
  if (!CH) return;
  await exec(`CREATE DATABASE IF NOT EXISTS ${config.clickhouse.database}`, { withDatabase: false });
  await exec("CREATE TABLE lately (At DateTime, Id String, Fields Map(LowCardinality(String), String)) ENGINE = MergeTree ORDER BY At SETTINGS min_bytes_for_wide_part = 1");
  await exec("INSERT INTO lately SELECT now() - number, toString(number % 100), map('key', toString(number)) FROM numbers(50000)");
  // The column is there, and not yet in the parts.
  await exec("SYSTEM STOP MERGES lately");
  await exec("ALTER TABLE lately ADD COLUMN Key String MATERIALIZED Fields['key']");
  await exec("ALTER TABLE lately MATERIALIZE COLUMN Key", { settings: { mutations_sync: 0 } });
});
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

test.skipIf(!CH)("the latest events are read while a new column is written into the old ones", async () => {
  expect(await query("SELECT At, Fields, Key FROM lately WHERE Key = '5' ORDER BY At DESC LIMIT 200")).toMatchObject([{ Fields: { key: "5" }, Key: "5" }]);
});

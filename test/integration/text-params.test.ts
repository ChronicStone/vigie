import { afterAll, beforeAll, expect, test } from "bun:test";
import { runList } from "../../server/api/runs.ts";
import { config } from "../../server/config.ts";
import { exec, insert, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

/** ClickHouse reads a parameter the way it reads a cell of a file, where `\n` is a line break. A PHP class is full of those. */
const CH = process.env.CLICKHOUSE_URL;
const NAMES = ["App\\Jobs\\notify", "App\\Jobs\\reports\\test\\build\\flush\\0", "C:\\new\\", "a\\\\b", "two\nlines\tand\r\0 more", "l'été \"100%\" 🚚", "\\N", ""];
beforeAll(async () => void (CH && (await migrate())), 60_000);
afterAll(async () => void (CH && (await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false }))));

test.skipIf(!CH)("a text reaches the store as it was written, alone and in a list", async () => {
  for (const name of NAMES) {
    const [row] = await query<{ alone: string; listed: string[] }>("SELECT {name:String} AS alone, {names:Array(String)} AS listed", { params: { name, names: [name, "x"] } });
    expect(row).toEqual({ alone: name, listed: [name, "x"] });
  }
});

test.skipIf(!CH)("a list too long for the address keeps its texts too", async () => {
  const names = Array.from({ length: 5_000 }, (_, i) => `${NAMES[i % NAMES.length]}${i}`);
  const [row] = await query<{ listed: string[] }>("SELECT {names:Array(String)} AS listed", { params: { names } });
  expect(row!.listed).toEqual(names);
});

test.skipIf(!CH)("a pattern keeps its word edges, and a search its backslash", async () => {
  const [row] = await query<Record<string, number>>("SELECT match('to notify now', {edge:String}) AS edge, match('App\\\\Jobs\\\\notify', {path:String}) AS path, 'App\\\\Jobs\\\\notify' LIKE {like:String} AS found", {
    params: { edge: "\\bnotify\\b", path: "^App\\\\Jobs\\\\n\\w+$", like: "%Jobs\\\\notify%" },
  });
  expect(row).toEqual({ edge: 1, path: 1, found: 1 });
});

test.skipIf(!CH)("the runs of a job named after a PHP class are found", async () => {
  const now = Date.now();
  const kind = "App\\Jobs\\notify";
  await insert("logs", JSON.stringify({ Timestamp: new Date(now - 60_000).toISOString(), ServiceName: "worker", Environment: "PRD", SeverityText: "info", LogAttributes: { "task.id": "n-1", "task.kind": kind, "task.attempt": "1", "taskOutcome.type": "DONE" } }));
  const { rows } = await runList({ env: "PRD", from: now - 3_600_000, to: now, kind, state: "done" });
  expect(rows).toMatchObject([{ id: "n-1", kind }]);
});

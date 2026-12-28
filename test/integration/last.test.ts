import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { lastOf } from "../../server/api/last.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

const NOW = Math.floor(Date.now() / 60_000) * 60_000;
const line = (ago: number, Environment: string, LogAttributes: Record<string, string> = {}) => JSON.stringify({ Timestamp: new Date(NOW - ago * 60_000).toISOString(), ServiceName: "api", Environment, SeverityText: "info", Body: "Hello", LogAttributes });

describe.skipIf(!process.env.CLICKHOUSE_URL)("what an empty page says", () => {
  beforeAll(async () => {
    await migrate();
    await insert("logs", [line(1, "PRD"), line(5, "STG", { "task.kind": "mail", "task.id": "1", outcome: "succeeded" }), line(9, "STG", { method: "GET", "route.pattern": "/cart", status: "200" }), line(20, "STG", { operation: "page.viewed" })].join("\n"));
  }, 60_000);
  afterAll(async () => { for (const table of ["logs", "metrics_gauge", "req_1m", "task_1m"]) await exec(`TRUNCATE TABLE ${table}`); });

  test("an app that only writes lines never sent a request or a job, and it does send", async () => {
    expect(await lastOf({ env: "PRD", part: "work" })).toEqual({ last: 0, sends: true });
    expect(await lastOf({ env: "STG", part: "work" })).toEqual({ last: NOW - 5 * 60_000, sends: true });
  });

  test("a line of the server is no page that somebody saw", async () => {
    expect(await lastOf({ env: "STG", part: "view" })).toEqual({ last: NOW - 20 * 60_000, sends: true });
    expect(await lastOf({ env: "PRD", part: "view" })).toEqual({ last: 0, sends: true });
  });

  test("a queue has the last run of its own, not that of another", async () => {
    expect(await lastOf({ env: "STG", part: "run", entity: "mail" })).toEqual({ last: NOW - 5 * 60_000, sends: true });
    expect(await lastOf({ env: "STG", part: "run", entity: "receipts" })).toEqual({ last: 0, sends: true });
  });

  test("a sensor sends what it reads and no line, and it does send", async () => {
    expect(await lastOf({ env: "HOUSE", part: "event" })).toEqual({ last: 0, sends: false });
    await insert("metrics_gauge", JSON.stringify({ TimeUnix: new Date(NOW).toISOString(), MetricName: "room.temperature", ServiceName: "sensor", Environment: "HOUSE", Attributes: {}, Value: 21.4 }));
    expect(await lastOf({ env: "HOUSE", part: "event" })).toEqual({ last: 0, sends: true });
  });
});

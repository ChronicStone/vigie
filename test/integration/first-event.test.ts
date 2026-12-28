import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { firstEvent } from "../../server/api/first-event.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

const NOW = Math.floor(Date.now() / 1000) * 1000;
const at = (ago: number) => new Date(NOW - ago * 1000).toISOString();
const lines = (rows: object[]) => rows.map((row) => JSON.stringify(row)).join("\n");
const log = (ago: number, Environment: string) => ({ Timestamp: at(ago), ServiceName: "api", Environment, SeverityText: "info", Body: "Hello", LogAttributes: {} });

describe.skipIf(!process.env.CLICKHOUSE_URL)("the first event of an environment", () => {
  beforeAll(() => migrate(), 60_000);
  afterAll(async () => { for (const table of ["logs", "spans", "trace_index"]) await exec(`TRUNCATE TABLE ${table}`); });

  test("the very first one is known at once, and so is the first of an environment that was just asked for", async () => {
    const project = { id: "default", dataKey: "" };
    for (const [env, ago] of [["ALONE", 40], ["NEXT", 30]] as const) {
      expect(await firstEvent(project, env)).toBeNull();
      await insert("logs", lines([log(ago, env)]));
      expect(await firstEvent(project, env)).toBe(NOW - ago * 1000);
    }
  });

  test("comes from its lines or its traces, and each environment has its own", async () => {
    await insert("logs", lines([log(600, "PRD"), log(60, "PRD"), log(300, "STG")]));
    // An application that sends traces and no line.
    await insert("spans", lines([{ Timestamp: at(900), TraceId: "a".repeat(32), SpanId: "b".repeat(16), SpanName: "GET /", ServiceName: "web", Environment: "DEV", Duration: 1000 }]));
    const project = { id: "default", dataKey: "" };
    expect(await Promise.all(["PRD", "STG", "DEV", "NEW"].map((env) => firstEvent(project, env)))).toEqual([NOW - 600_000, NOW - 300_000, NOW - 900_000, null]);
    expect(await firstEvent({ id: "other", dataKey: "other" }, "PRD")).toBeNull();
  });

  test("one that begins after the list was read is known at once", async () => {
    await insert("spans", lines([{ Timestamp: at(20), TraceId: "c".repeat(32), SpanId: "d".repeat(16), SpanName: "GET /", ServiceName: "web", Environment: "LATE", Duration: 1000 }]));
    expect(await firstEvent({ id: "default", dataKey: "" }, "LATE")).toBe(NOW - 20_000);
  });
});

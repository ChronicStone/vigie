import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { logFacets, logPatterns, logVolume } from "../../server/api/log-page.ts";
import { patternOf } from "../../server/api/log-pattern.ts";
import { logRows } from "../../server/api/logs.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

/** An hour of a small shop, and the day before it. */
const CH = process.env.CLICKHOUSE_URL;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const HOUR = 3_600_000;
const window = { env: "PRD", from: NOW - HOUR, to: NOW };

const BODIES = ["Starting parcelo.ship, attempt 3", "it's 12.5 ms late", 'Webhook {"a":{"b":1}} read', 'said "hello there" twice', "ch_3PqLm0Aa19 paid by ada@shop.example", "run 0198f3c2-7d3e-7a51-9c1c-6f1a2b3c4d5e taken", "retry in 30 s", "/v1/orders 7,781 rows"];
beforeAll(async () => {
  if (!CH) return;
  await migrate();
  let id = 0;
  const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString().slice(0, 23).replace("T", " ");
  const line = (minutes: number, service: string, level: string, body: string, attributes: Record<string, string> = {}) => `('', 'PRD', '${at(minutes)}', 'l${++id}', '${service}', 'v1', '${level}', '${body.replaceAll("'", "\\'")}', map(${Object.entries(attributes).flatMap(([key, value]) => [`'${key}'`, `'${value}'`]).join(", ")}))`;
  const call = (route: string, status: string) => ({ method: "GET", "route.pattern": route, status, durationMs: "12" });
  const rows = [
    ...Array.from({ length: 50 }, (_, i) => line(59 - i, "shop-api", "info", `GET /v1/cart 200 in ${i}ms`, call("/v1/cart", "200"))),
    line(10, "shop-api", "warn", "GET /v1/cart 401 in 3ms", call("/v1/cart", "401")),
    line(20, "shop-worker", "info", "task ship failed", { "task.kind": "ship", outcome: "failed" }),
    line(5, "shop-api", "error", "Deadlock on stock, attempt 2"),
    line(5, "shop-api", "error", "CardDeclined 12"),
    line(300, "shop-api", "error", "CardDeclined 90"),
    ...BODIES.map((body) => line(30, "shop-web", "debug", body)),
  ];
  await exec(`INSERT INTO logs (Project, Environment, Timestamp, EventId, ServiceName, ServiceVersion, SeverityText, Body, LogAttributes) VALUES ${rows.join(", ")}`);
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("the logs page", () => {
  test("counts what the lines show, under the same filters", async () => {
    const all = await logVolume(window);
    expect(all.lines).toBe(62);
    expect(all.errors.reduce((a, b) => a + b)).toBe(3);
    expect(all.warns.reduce((a, b) => a + b)).toBe(1);
    expect(all.all.reduce((a, b) => a + b)).toBe(62);
    expect(all.step).toBe(60_000);
    // It was there from the first line on: that is no news.
    expect(all.releases).toEqual([]);
    const some = await logVolume({ ...window, q: "route:/v1/cart", level: "warn,error" });
    expect(some.lines).toBe((await logRows({ ...window, q: "route:/v1/cart", level: "warn,error" })).rows.length);
    expect(some).toMatchObject({ lines: 1, never: false });
    expect(await logVolume({ ...window, env: "STG" })).toMatchObject({ lines: 0, never: true });
  });

  test("a list keeps its other choices while one is ticked", async () => {
    const facets = await logFacets({ ...window, level: "error", services: "shop-api" });
    expect(Object.fromEntries(facets.levels.map(({ value, lines }) => [value, lines]))).toEqual({ info: 50, warn: 1, error: 2 });
    expect(Object.fromEntries(facets.services.map(({ value, lines }) => [value, lines]))).toEqual({ "shop-api": 2, "shop-worker": 1 });
  });

  test("lines of one shape are one row, and only what never came before is new", async () => {
    const { rows } = await logPatterns(window);
    const by = Object.fromEntries(rows.map((row) => [row.pattern, row]));
    expect(by["<method> <path> <status> in <ms>"]).toMatchObject({ lines: 50, since: null });
    expect(by["<method> <path> <status> in <ms>"]!.curve.reduce((a, b) => a + b)).toBe(50);
    expect(by["Deadlock on stock, attempt <n>"]).toMatchObject({ lines: 1, level: "error" });
    expect(by["Deadlock on stock, attempt <n>"]!.since).not.toBeNull();
    expect(by["CardDeclined <n>"]!.since).toBeNull();
    expect((await logRows({ ...window, pattern: "Deadlock on stock, attempt <n>" })).rows).toHaveLength(1);
  });

  test("the store and the live lines give a line the same shape", async () => {
    const { rows } = await logPatterns({ ...window, services: "shop-web" });
    expect(rows.map(({ pattern }) => pattern).toSorted()).toEqual(BODIES.map((body) => patternOf({ body, template: "", kind: "log", level: "debug" })).toSorted());
    expect(await query("SELECT count() AS n FROM logs WHERE EventId = ''")).toEqual([{ n: 0 }]);
  });
});

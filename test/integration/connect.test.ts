import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { config } from "../../server/config.ts";
import { arrivals } from "../../server/api/connect.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { owner } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const now = Date.now();
const MINUTE = 60_000;
const opened = now - 2 * MINUTE;
const log = (service: string, ago: number, attributes: Record<string, string> = {}, more = {}) => JSON.stringify({ Timestamp: new Date(now - ago).toISOString(), ServiceName: service, InstanceId: "one", Environment: "PRD", SeverityText: "info", Body: "Listening on 3000", LogAttributes: attributes, ...more });
const ask = (input: Partial<Parameters<typeof arrivals>[0]> = {}, local = false) => arrivals({ since: opened, ...input }, { id: "ada", ...owner } as Parameters<typeof arrivals>[1], now, local);

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await insert("logs", [log("shop-worker", 5 * MINUTE), log("shop-worker", 1000)].join("\n"));
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("connecting an app", () => {
  test("an app that was already sending is not the new one", async () => {
    expect((await ask()).came).toBeNull();
  });

  test("on one's own machine it is, when it began just before the page was opened", async () => {
    expect((await ask({}, true)).came?.service).toBe("shop-worker");
  });

  test("what its installer sent before is not the app", async () => {
    await insert("logs", [log("till", 3 * MINUTE, { "vigie.setup": "true" }), log("till", 50_000)].join("\n"));
    expect((await ask()).came?.service).toBe("till");
  });

  test("the new one, what it sent first and what is still missing", async () => {
    await insert("logs", [log("shop-api", 40_000), log("shop-api", 30_000, { method: "GET", "route.pattern": "/products/:id", status: "200", durationMs: "96" }, { ServiceVersion: "8d1e07" })].join("\n"));
    const { came } = await ask();
    expect(came).toMatchObject({ service: "shop-api", environment: "PRD", events: 2, first: now - 40_000, last: now - 30_000, parts: ["requests", "logs", "releases"] });
    expect(came?.seen.map(({ kind, name }) => `${kind} ${name}`)).toEqual(["log Listening on 3000", "request GET /products/:id"]);
    expect(came?.values.reduce((sum, n) => sum + n, 0)).toBe(2);
  });

  test("an app that sends only traces is seen too", async () => {
    await insert("spans", JSON.stringify({ Timestamp: new Date(now - 5000).toISOString(), TraceId: "a".repeat(32), SpanId: "b".repeat(16), ParentSpanId: "", SpanName: "GET /", SpanKind: "Server", ServiceName: "basket", InstanceId: "one", Environment: "STG", Duration: 4_000_000 }));
    const { came } = await ask();
    expect(came).toMatchObject({ service: "basket", environment: "STG", events: 1, parts: [] });
    expect(came?.seen[0]).toMatchObject({ kind: "span", name: "GET /", took: 4 });
  });

  test("a website is seen by the pages that were opened", async () => {
    await insert("logs", [log("shop-web", 4000, { operation: "page.viewed", "route.pattern": "/cart", durationMs: "310" }, { Body: "" })].join("\n"));
    const { came } = await ask();
    expect(came).toMatchObject({ service: "shop-web", parts: ["visits"] });
    expect(came?.seen[0]).toMatchObject({ kind: "page", name: "/cart", took: 310 });
  });

  test("the one that was chosen stays, whatever comes after", async () => {
    expect((await ask({ service: "shop-api", environment: "PRD" })).came?.service).toBe("shop-api");
  });
});

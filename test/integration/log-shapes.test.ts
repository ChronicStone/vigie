import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { logBlanks, logPatterns } from "../../server/api/log-page.ts";
import { logRows } from "../../server/api/logs.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

/** Lines as an app sends them: their shape is written down on arrival. Everything here is invented. */
const CH = process.env.CLICKHOUSE_URL;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const HOUR = 3_600_000;
const window = { env: "PRD", from: NOW - HOUR, to: NOW };
const NAMES = ["ada", "bob", "cleo", "dan", "eve", "finn", "gus", "hana", "ivy", "jon", "kim", "lea", "mia", "noa"];

type Line = { at: number; body: string; version?: string; attributes?: Record<string, string> };
const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
const send = (lines: Line[], version = "v2") =>
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "api", "service.version": version }) }, scopeLogs: [{ logRecords: lines.map(({ at, body, attributes = {} }) => ({ timeUnixNano: `${at}000000`, severityText: "INFO", body: { stringValue: body }, attributes: kv(attributes) })) }] }] }, { ...HERE, environment: "PRD" });
const every = (n: number, from: number, of: (i: number) => Omit<Line, "at">) => Array.from({ length: n }, (_, i): Line => ({ at: from + i * 10, ...of(i) }));

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  const [half, yesterday] = [NOW - HOUR / 2, NOW - HOUR / 2 - 24 * HOUR];
  send([...every(4, yesterday, () => ({ body: "Printer 7 is out of paper" })), ...every(90, yesterday, (i) => ({ body: `Order ${i} paid in 20 ms` })), ...every(20, yesterday, (i) => ({ body: `User ${NAMES[i % 14]} signed in` }))], "v1");
  send([
    ...every(80, half, (i) => ({ body: `Printer ${i % 4 ? 2 : 1} is out of paper`, attributes: { durationMs: i % 4 ? "10" : "900" } })),
    ...every(100, half, (i) => ({ body: `Order ${i} paid in ${100 + i} ms` })),
    ...every(28, half, (i) => ({ body: `User ${NAMES[i % 14]} signed in` })),
    ...every(5, half, (i) => ({ body: `Parcel box-${"abcde"[i]} is lost for good` })),
    ...every(30, half, (i) => ({ body: `GET /v1/cart 200 in ${i}ms`, attributes: { method: "GET", "route.pattern": i % 3 ? "/v1/cart" : "/v1/stock", status: "200", durationMs: String(i) } })),
    ...every(6, half, (i) => ({ body: `Refunded ${i} euros`, attributes: { "log.template": "Refunded {amount} euros", amount: String(i % 2) } })),
  ]);
  send(every(1, half, () => ({ body: "Stock was counted" })), "v1");
  await flushAll();
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("the shapes of the lines", () => {
  const shape = async (pattern: string) => (await logPatterns(window)).rows.find((row) => row.pattern === pattern);

  test("are written down when a line arrives", async () => {
    expect(await query("SELECT countIf(BodyTemplate = '') AS without, countIf(BodyTemplateHash = 0) AS unhashed FROM logs")).toEqual([{ without: 0, unhashed: 0 }]);
  });

  test("say how many came at the same time of the day before", async () => {
    expect(await shape("Printer <n> is out of paper")).toMatchObject({ lines: 80, before: 4, since: null, release: null });
    expect(await shape("Order <n> paid in <ms>")).toMatchObject({ lines: 100, before: 90 });
  });

  test("say which release brought a new one", async () => {
    expect(await shape("Refunded {amount} euros")).toMatchObject({ before: 0, since: NOW - HOUR / 2, release: "v2" });
    expect(await shape("Stock was counted")).toMatchObject({ since: NOW - HOUR / 2, release: null });
  });

  test("are one for all the people in them, found again by it, and never new for that", async () => {
    expect(await shape("User <any> signed in")).toMatchObject({ lines: 28, before: 20, since: null });
    expect((await logRows({ ...window, pattern: "User <any> signed in" })).rows).toHaveLength(28);
  });

  test("a day of the past without anything calls nothing new", async () => {
    const [row] = (await logPatterns({ ...window, from: window.from - 24 * HOUR, to: window.to - 24 * HOUR })).rows;
    expect(row).toMatchObject({ before: null, since: null });
  });
});

describe.skipIf(!CH)("what was behind the blanks", () => {
  test("the most frequent values, and how long their work took", async () => {
    const { lines, blanks } = await logBlanks({ ...window, pattern: "Printer <n> is out of paper" });
    expect(lines).toBe(80);
    expect(blanks).toEqual([{ word: "n", different: 2, range: null, values: [{ value: "2", lines: 60, p90: 10 }, { value: "1", lines: 20, p90: 900 }] }]);
  });

  test("a number that is seldom the same has a range", async () => {
    const { blanks } = await logBlanks({ ...window, pattern: "Order <n> paid in <ms>" });
    expect(blanks.map(({ word, different, range }) => ({ word, different, range }))).toEqual([{ word: "n", different: 100, range: { least: 0, middle: 49, most: 99 } }, { word: "ms", different: 100, range: { least: 100, middle: 149, most: 199 } }]);
  });

  test("those of a call come from its fields, and those of a template from what the app named", async () => {
    const call = await logBlanks({ ...window, pattern: "<method> <path> <status> in <ms>" });
    expect(call.blanks.map(({ word, values }) => [word, values[0]!.value, values[0]!.lines])).toEqual([["method", "GET", 30], ["path", "/v1/cart", 20], ["status", "200", 30], ["ms", "0", 1]]);
    expect((await logBlanks({ ...window, pattern: "Refunded {amount} euros" })).blanks).toMatchObject([{ word: "amount", values: [{ value: "0", lines: 3 }, { value: "1", lines: 3 }] }]);
    expect((await logBlanks({ ...window, pattern: "User <any> signed in" })).blanks[0]).toMatchObject({ word: "any", different: 14 });
  });
});

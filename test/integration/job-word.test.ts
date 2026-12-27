import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { compile } from "../../server/alerts.ts";
import { logBlanks, logPatterns } from "../../server/api/log-page.ts";
import { logRows } from "../../server/api/logs.ts";
import { dt } from "../../server/api/http.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { searchOf, searchSql } from "../../server/mcp/search.ts";
import { condition } from "../../server/query/match.ts";
import { columnOf, storeOf } from "../../server/query/store.ts";
import { migrate } from "../../server/schema.ts";

/** Version 1 wrote "task receipts.email ok", and a line says "job" today. Nothing is new for that, and either word finds both. */
const CH = process.env.CLICKHOUSE_URL;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const HOUR = 3_600_000;
const window = { env: "PRD", from: NOW - HOUR, to: NOW };
const both = { ...window, from: NOW - 25 * HOUR };
const WORDS = ["task", "job"];

type Line = { at: number; body: string; attributes?: Record<string, string> };
const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
const send = (version: string, lines: Line[]) =>
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "worker", "service.version": version }) }, scopeLogs: [{ logRecords: lines.map(({ at, body, attributes = { "task.kind": "receipts.email", outcome: "ok", durationMs: "20" } }) => ({ timeUnixNano: `${at}000000`, severityText: "INFO", body: { stringValue: body }, attributes: kv(attributes) })) }] }] }, { ...HERE, environment: "PRD" });
const every = (n: number, from: number, body: (i: number) => string, attributes?: Line["attributes"]) => Array.from({ length: n }, (_, i): Line => ({ at: from + i * 10, body: body(i), ...(attributes && { attributes }) }));

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  const [half, yesterday] = [NOW - HOUR / 2, NOW - HOUR / 2 - 24 * HOUR];
  send("v1", every(40, yesterday, (i) => `task receipts.email ok in ${i}ms`));
  await flushAll();
  // What a Vigie of before wrote down as the shape of its lines, and what one of still before did not.
  await exec("ALTER TABLE logs UPDATE BodyTemplate = if(cityHash64(EventId) % 2 = 0, 'task receipts.email ok in <ms>', '') WHERE 1 SETTINGS mutations_sync = 2");
  send("v2", [
    ...every(50, half, (i) => `job receipts.email ok in ${i}ms`),
    ...every(5, half, () => ""),
    ...every(3, half, () => "job receipts.email is a word of somebody", { note: "no job" }),
  ]);
  await flushAll();
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("a job, said by the word of version 1 or by that of today", () => {
  test("is one shape, and nothing is new after the upgrade", async () => {
    const { rows } = await logPatterns(window);
    expect(rows.find(({ pattern }) => pattern === "job receipts.email ok in <ms>")).toMatchObject({ lines: 50, before: 40, since: null, release: null });
    expect(rows.some(({ pattern }) => pattern.startsWith("task "))).toBe(false);
    expect((await logPatterns(both)).rows.find(({ pattern }) => pattern === "job receipts.email ok in <ms>")?.lines).toBe(90);
  });

  test("is found by its shape, also from an old link, with what was behind its blanks", async () => {
    for (const word of WORDS) {
      const { lines, blanks } = await logBlanks({ ...both, pattern: `${word} receipts.email ok in <ms>` });
      expect([lines, blanks[0]?.values.reduce((sum, value) => sum + value.lines, 0)]).toEqual([90, 24]);
    }
  });

  test("is found by a search with either word, in its message too, also when its line has no text", async () => {
    const found = async (q: string) => (await logRows({ ...both, q, limit: 200 })).rows.length;
    // 40 of version 1, 50 of today, 5 without a text. Three more have the word and are no jobs.
    expect(await found("task receipts.email")).toBe(95);
    expect(await found("job receipts.email")).toBe(98);
    expect(await found('message^"task receipts.email ok"')).toBe(95);
    expect(await found('message~"task receipts"')).toBe(95);
    expect(await found('message!~"task receipts"')).toBe(3);
    expect(await found('message:"task receipts.email ok in 7ms"')).toBe(2);
  });

  test("still wakes the alert that was written on it", async () => {
    for (const search of ["task receipts.email", 'message^"task receipts.email ok"']) {
      const { sql, params } = compile({ source: "log-count", where: {}, search } as Parameters<typeof compile>[0], "window");
      expect((await query<{ v: number }>(sql, { params: { ...params, env: "PRD", from: dt(window.from), to: dt(window.to) } }))[0]?.v).toBe(55);
    }
  });

  test("and answers an agent and a definition that say task", async () => {
    const count = async (where: string, params: Record<string, any> = {}) => (await query<{ n: number }>(`SELECT count() AS n FROM logs WHERE ${where}`, { params }))[0]!.n;
    const params: Record<string, any> = {};
    expect(await count(searchSql(searchOf('"task receipts.email"'), params).join(" AND "), params)).toBe(95);
    const column = columnOf(storeOf("logs"), { attribute: "body", kind: "text" } as Parameters<typeof columnOf>[1]);
    const meaning = { column: () => column, table: () => { throw new Error("no table"); } };
    for (const [match, n] of [[{ startsWith: "task receipts.email" }, 95], [{ contains: "task receipts" }, 95], ["task receipts.email ok in 7ms", 2], [{ not: "task receipts.email ok in 7ms" }, 96]] as const) {
      const { text, params: held } = condition({ message: match }, "where", meaning).render();
      expect(await count(text, held)).toBe(n);
    }
  });
});

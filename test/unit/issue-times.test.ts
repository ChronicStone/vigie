import { beforeEach, describe, expect, test } from "bun:test";
import { evaluateRule, summaryOf, valuesBetween } from "../../server/alerts.ts";
import { normalizeLogs } from "../../server/ingest/normalize.ts";
import { db } from "../../server/state/db.ts";
import { noteIssues } from "../../server/state/issues.ts";
import type { AlertRule } from "../../sdk/v1.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const now = Date.now();
/** An app that lost the network sends its errors later: they arrive now, and say when they happened. */
const failed = (message: string, ago: number) =>
  noteIssues(normalizeLogs({ resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "shop-api" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${now - ago}000000`, severityText: "ERROR", body: { stringValue: message }, attributes: [{ key: "error.name", value: { stringValue: message.split(" ")[0] } }] }] }] }] }), "log");
type Kept = { name: string; status: string; regressed: number; first_seen: number; last_seen: number; events: number };
const issues = () => db.query<Kept, []>("SELECT name, status, regressed, first_seen, last_seen, events FROM issues ORDER BY name").all();
const env = () => db.query<{ environment: string }, []>("SELECT environment FROM issues LIMIT 1").get()!.environment;

beforeEach(() => db.exec("DELETE FROM issues"));

describe("when an issue was seen is when it happened", () => {
  test("not when it arrived, and in whatever order it comes", () => {
    failed("PrinterJam", 8 * HOUR);
    failed("PrinterJam", 9 * HOUR);
    expect(issues()).toEqual([{ name: "PrinterJam", status: "open", regressed: 0, first_seen: now - 9 * HOUR, last_seen: now - 8 * HOUR, events: 2 }]);
  });

  test("a clock that runs ahead does not put it in the future", () => {
    failed("PrinterJam", -3 * HOUR);
    expect(issues()[0]!.last_seen).toBeLessThanOrEqual(Date.now());
  });

  test("an error from before someone resolved it does not say that it came back", () => {
    failed("PrinterJam", 3 * HOUR);
    db.query("UPDATE issues SET status = 'resolved', resolved_at = ?").run(now - HOUR);
    failed("PrinterJam", 2 * HOUR);
    expect(issues()[0]).toMatchObject({ status: "resolved", regressed: 0, events: 2 });
    failed("PrinterJam", MIN);
    expect(issues()[0]).toMatchObject({ status: "open", regressed: 1, events: 3 });
  });
});

describe("one failure that is told by its class and by its code is one issue", () => {
  const stack = (at: string) => `CardRefused: The bank said no\n    at charge (/srv/shop/${at}.ts:12:9)\n    at pay (/srv/shop/pay.ts:4:3)`;
  const told = (name: string, at = "charge") =>
    noteIssues(normalizeLogs({ resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "shop-api" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${now}000000`, severityText: "ERROR", body: { stringValue: "The bank said no" }, attributes: Object.entries({ "error.name": name, "error.message": "The bank said no", "error.stack": stack(at) }).map(([key, stringValue]) => ({ key, value: { stringValue } })) }] }] }] }), "log");
  test.each([["CardRefused", "E_CARD_REFUSED"], ["E_CARD_REFUSED", "CardRefused"]])("%s comes first, then %s", (first, then) => {
    for (const name of [first, then, first, then]) told(name);
    expect(issues()).toEqual([expect.objectContaining({ name: first, events: 4 })]);
  });
  test("not two codes, nor another place", () => {
    for (const name of ["E_CARD_REFUSED", "E_CARD_LOST"]) told(name);
    told("CardRefused", "refund");
    expect(issues()).toHaveLength(3);
  });
});

test("an error that could not be written counts when the app sends it again", () => {
  const send = (id: string) => noteIssues(normalizeLogs({ resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "shop-api" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${now}000000`, traceId: id.padStart(32, "0"), severityText: "ERROR", body: { stringValue: "PrinterJam" }, attributes: [{ key: "error.name", value: { stringValue: "PrinterJam" } }] }] }] }] }), "log");
  send("a1");
  // Past BEGIN, as when the disk is full.
  db.exec("CREATE TEMP TRIGGER full BEFORE UPDATE ON issues BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  expect(() => send("a2")).toThrow("disk full");
  db.exec("DROP TRIGGER full");
  send("a2");
  send("a2");
  expect(issues()[0]!.events).toBe(2);
});

describe("an alert on new errors", () => {
  const rule: AlertRule = { when: { source: "new-error" }, window: "1h", above: 0 };

  test("counts new kinds, not every error", async () => {
    failed("PrinterJam", 5 * HOUR);
    for (let ago = 1; ago <= 50; ago++) failed("PrinterJam", ago * MIN);
    expect(await evaluateRule(rule, env())).toBe(0);
    failed("LabelLost", 3 * MIN);
    failed("LabelLost", 2 * MIN);
    expect(await evaluateRule(rule, env())).toBe(1);
    expect(await evaluateRule(rule, "elsewhere")).toBe(0);
    expect(summaryOf(rule, 1)).toBe("1 new kind of error appeared in the last hour.");
    expect(summaryOf(rule, 2)).toBe("2 new kinds of error appeared in the last hour.");
  });

  test("its history has them where they began", async () => {
    failed("PrinterJam", 5 * HOUR);
    failed("LabelLost", 3 * MIN);
    failed("LabelLost", 1 * MIN);
    const values = await valuesBetween(rule.when, { from: now - 6 * HOUR, to: now, step: 3600 }, env());
    expect(values.reduce((sum, { v }) => sum + v, 0)).toBe(2);
    expect(values.every(({ t }) => t % HOUR === 0)).toBe(true);
  });
});

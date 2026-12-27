import { Database } from "bun:sqlite";
import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { copyFileSync, mkdtempSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isWorse } from "../../server/alerts.ts";
import { config } from "../../server/config.ts";
import { normalizeLogs } from "../../server/ingest/normalize.ts";
import { db } from "../../server/state/db.ts";
import { forgetHappenings, lastValue, noteHappening, settleHappenings } from "../../server/state/happenings.ts";
import { noteIssues } from "../../server/state/issues.ts";
import { upgrade } from "../../server/state/migrations/run.ts";
import { VIGIE_MIGRATIONS } from "../../server/state/migrations/vigie.ts";

const [MINUTE, DAY] = [60_000, 86_400_000];
const now = Date.now();
type Kept = { kind: string; about: string; at: number; readable_at: number | null };
const all = () => db.query<Kept, []>("SELECT kind, about, at, readable_at FROM happening ORDER BY id").all();
const kinds = () => all().map(({ kind }) => kind);
const failed = (message: string, { ago = 0, trace, stack }: { ago?: number; trace?: string; stack?: string } = {}) =>
  noteIssues(normalizeLogs({ resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "shop-api" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${now - ago}000000`, ...(trace && { traceId: trace.padStart(32, "0") }), severityText: "ERROR", body: { stringValue: message }, attributes: Object.entries({ "error.name": message.split(" ")[0]!, "error.message": message, ...(stack && { "error.stack": stack }) }).map(([key, value]) => ({ key, value: { stringValue: value } })) }] }] }] }), "log");
const resolve = (at: number) => db.query("UPDATE issues SET status = 'resolved', resolved_at = ?").run(at);

beforeEach(() => {
  for (const table of ["issues", "issue_parts", "mute_rules", "happening"]) db.exec(`DELETE FROM ${table}`);
});

describe("an issue", () => {
  test("is new once, however often it happens", () => {
    for (let i = 0; i < 50; i++) failed("PrinterJam");
    const { fingerprint } = db.query<{ fingerprint: string }, []>("SELECT fingerprint FROM issues").get()!;
    expect(all()).toEqual([{ kind: "issue.new", about: fingerprint, at: now, readable_at: null }]);
  });

  test("comes back each time after a fix, and not from an error that is older than the fix", () => {
    failed("PrinterJam", { ago: 60 * MINUTE });
    resolve(now - 30 * MINUTE);
    failed("PrinterJam", { ago: 40 * MINUTE });
    expect(kinds()).toEqual(["issue.new"]);
    failed("PrinterJam", { ago: 20 * MINUTE });
    failed("PrinterJam", { ago: 19 * MINUTE });
    resolve(now - 10 * MINUTE);
    failed("PrinterJam", { ago: MINUTE });
    expect(all().map(({ kind, at }) => [kind, now - at])).toEqual([["issue.new", 60 * MINUTE], ["issue.came_back", 20 * MINUTE], ["issue.came_back", MINUTE]]);
  });

  test("that a rule mutes from the start is nothing that happened", () => {
    db.query("INSERT INTO mute_rules (id, pattern, reason, created_by, at) VALUES ('m', 'printer', 'known', 'ada', 1)").run();
    failed("PrinterJam");
    expect(kinds()).toEqual([]);
  });

  test("that could not be written did not happen", () => {
    db.exec("CREATE TEMP TRIGGER full BEFORE INSERT ON issues BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    expect(() => failed("PrinterJam")).toThrow("disk full");
    db.exec("DROP TRIGGER full");
    expect(kinds()).toEqual([]);
    failed("PrinterJam");
    expect(kinds()).toEqual(["issue.new"]);
  });

  test("that turns out to be a known one was never new", () => {
    const stack = "PrinterJam: jam\n    at print (/app/src/print.ts:4:1)";
    failed("PrinterJam jam", { trace: "a1", stack });
    failed("PrinterJam jam", { trace: "a2" });
    expect(kinds()).toEqual(["issue.new", "issue.new"]);
    failed("PrinterJam jam", { trace: "a2", stack });
    expect(db.query("SELECT count(*) AS n FROM issues").get()).toEqual({ n: 1 });
    expect(kinds()).toEqual(["issue.new"]);
  });
});

test("while the store is away nothing is said to be readable, and nothing is lost", async () => {
  failed("PrinterJam");
  const url = config.clickhouse.url;
  config.clickhouse.url = "http://127.0.0.1:9";
  try {
    for (const later of [0, 5 * MINUTE, 3 * DAY]) await settleHappenings(now + later);
  } finally {
    config.clickhouse.url = url;
  }
  expect(all().map(({ readable_at }) => readable_at)).toEqual([null]);
});

test("an alert is worse when it doubles, or when half is left of what must not run out", () => {
  expect([7.9, 8].map((value) => isWorse({}, value, 4))).toEqual([false, true]);
  expect([6, 5, 0].map((value) => isWorse({ below: 20 }, value, 10))).toEqual([false, true, true]);
  expect(isWorse({ below: 20, sigma: 3 }, 5, 10)).toBe(false);
  expect(isWorse({}, 0, 0)).toBe(false);
});

test("an alert is read from the store, so it can be read at once; its last value is that of this time", () => {
  const alert = { project: "default", environment: "PRD", about: "slow" } as const;
  noteHappening({ ...alert, kind: "alert.fired", at: now - DAY, value: 40 });
  noteHappening({ ...alert, kind: "alert.fired", at: now - MINUTE, value: 4 });
  expect(all().every(({ at, readable_at }) => at === readable_at)).toBe(true);
  expect(lastValue("slow", now - MINUTE)).toBe(4);
  expect(lastValue("slow", now)).toBeUndefined();
});

test("ninety days are kept", () => {
  for (const days of [89, 91]) noteHappening({ kind: "alert.fired", project: "default", environment: "PRD", about: `${days}`, at: now - days * DAY });
  expect(forgetHappenings(now)).toBe(1);
  expect(all().map(({ about }) => about)).toEqual(["89"]);
});

test("a store that exists starts with the past it still knows", () => {
  spyOn(console, "warn").mockImplementation(() => {});
  const file = join(mkdtempSync(join(homedir(), "vigie-happened-")), "vigie.db");
  copyFileSync(join(import.meta.dir, "../fixtures/v1/vigie.db"), file);
  const old = new Database(file);
  const step = VIGIE_MIGRATIONS.findIndex(({ name }) => name === "what happened, when, and how bad it was");
  upgrade(old, VIGIE_MIGRATIONS.slice(0, step));
  for (const table of ["issues", "alerts", "incidents"]) old.exec(`DELETE FROM ${table}`);
  const issue = old.query("INSERT INTO issues (fingerprint, name, message, service, environment, first_seen, last_seen, muted_by) VALUES (?, ?, '', 'api', 'STG', ?, 1, ?)");
  issue.run("known", "Refused", now - 3 * DAY, null);
  issue.run("muted", "Refused", now - 3 * DAY, "rule");
  issue.run("older", "Refused", now - 100 * DAY, null);
  old.query("INSERT INTO alerts (id, name, family, rule) VALUES ('slow', 'Slow', 'x', '{}')").run();
  for (const [days, ended] of [[100, 1], [2, 1], [1, null]] as const) old.query("INSERT INTO incidents (alert_id, started, ended, peak) VALUES ('slow', ?, ?, 12)").run(now - days * DAY, ended);
  upgrade(old, VIGIE_MIGRATIONS);
  expect(old.query("SELECT project_id, environment, kind, about, at, readable_at, value FROM happening ORDER BY id").all()).toEqual([
    { project_id: "default", environment: "STG", kind: "issue.new", about: "known", at: now - 3 * DAY, readable_at: now - 3 * DAY, value: null },
    { project_id: "default", environment: config.alertEnvironment, kind: "alert.fired", about: "slow", at: now - 2 * DAY, readable_at: now - 2 * DAY, value: null },
    // It fires still, and gets worse from here.
    { project_id: "default", environment: config.alertEnvironment, kind: "alert.fired", about: "slow", at: now - DAY, readable_at: now - DAY, value: 12 },
  ]);
  old.close();
});

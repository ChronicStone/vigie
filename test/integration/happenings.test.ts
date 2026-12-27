import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { evaluateAlerts } from "../../server/alerts.ts";
import { config } from "../../server/config.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { seenIn } from "../../server/mcp/problems.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { settleHappenings } from "../../server/state/happenings.ts";

/** Whoever is told that something happened can read it. Real errors on a real ClickHouse, from the app to the store. */
const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
type Kept = { kind: string; about: string; at: number; readable_at: number | null; value: number | null; quiet: number };
const all = () => db.query<Kept, []>("SELECT kind, about, at, readable_at, value, quiet FROM happening ORDER BY id").all();
const waits = () => all().map(({ readable_at }) => readable_at === null);

const attributes = (fields: Record<string, string>) => Object.entries(fields).map(([key, value]) => ({ key, value: { stringValue: value } }));
const resource = { attributes: attributes({ "service.name": "shop-api" }) };
const line = (name: string, at = Date.now()) => accept("logs", { resourceLogs: [{ resource, scopeLogs: [{ logRecords: [{ timeUnixNano: `${at}000000`, severityText: "ERROR", body: { stringValue: name }, attributes: attributes({ "error.name": name, "error.message": name }) }] }] }] });
const span = (name: string, at = Date.now()) => accept("traces", { resourceSpans: [{ resource, scopeSpans: [{ spans: [{ traceId: crypto.randomUUID().replaceAll("-", ""), spanId: "a1b2c3d4e5f60718", name: "POST /checkout", kind: 2, startTimeUnixNano: `${at}000000`, endTimeUnixNano: `${at + 5}000000`, status: { code: 2 }, events: [{ name: "exception", timeUnixNano: `${at}000000`, attributes: attributes({ "exception.type": name, "exception.message": name }) }] }] }] }] });
/** What an agent that opens the issue is told: how often it happened. */
const timesSeen = async (issue: string, since: number) => (await forVigie(() => seenIn({ from: since, to: Date.now() + 1000 }, config.ingest.defaultEnvironment))).get(issue)?.n ?? 0;

beforeAll(async () => {
  if (CH) await migrate();
}, 60_000);
beforeEach(() => {
  for (const table of ["issues", "issue_parts", "alerts", "incidents", "happening"]) db.exec(`DELETE FROM ${table}`);
});
afterEach(() => void setSystemTime());
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("an issue", () => {
  test.each([["a line of the log", line], ["a trace", span]])("in %s can be read when it is said to be, and not before", async (_, send) => {
    const start = Date.now();
    send("PrinterJam");
    await settleHappenings();
    const [{ about }] = all() as [Kept];
    expect([waits(), await timesSeen(about, start)]).toEqual([[true], 0]);
    await flushAll();
    await settleHappenings();
    expect([waits(), await timesSeen(about, start)]).toEqual([[false], 1]);
  });

  test("that came back waits for the error that says so, not for the one before the fix", async () => {
    line("PaperJam", Date.now() - 60 * MINUTE);
    await flushAll();
    await settleHappenings();
    db.query("UPDATE issues SET status = 'resolved', resolved_at = ?").run(Date.now() - MINUTE);
    line("PaperJam");
    await settleHappenings();
    expect(waits()).toEqual([false, true]);
    await flushAll();
    await settleHappenings();
    expect(all().map(({ kind }) => kind)).toEqual(["issue.new", "issue.came_back"]);
    expect(waits()).toEqual([false, false]);
  });

  test("whose events come under the name of what was merged into it is found", async () => {
    line("InkLow");
    const [{ about: part }] = all() as [Kept];
    db.query("INSERT INTO issue_parts (part, issue, project_id, environment, was, began, by, at) VALUES (?, 'whole', 'default', ?, '{}', 1, 'ada', 1)").run(part, config.ingest.defaultEnvironment);
    db.query("UPDATE happening SET about = 'whole'").run();
    await flushAll();
    await settleHappenings();
    expect(waits()).toEqual([false]);
  });

  test("whose lines the project leaves out is told after two minutes, unless rows still wait on disk", async () => {
    line("TrayOpen");
    db.query("UPDATE happening SET about = 'never-stored'").run();
    await flushAll();
    const now = Date.now();
    await settleHappenings(now);
    await settleHappenings(now + 3 * MINUTE, true);
    await settleHappenings(now + 4 * MINUTE);
    expect(waits()).toEqual([true]);
    await settleHappenings(now + 5 * MINUTE);
    expect(waits()).toEqual([false]);
  });
});

describe.skipIf(!CH)("an alert", () => {
  let now = new Date("2026-03-02T03:00:00Z").getTime();
  const rule = (value: string) => JSON.stringify({ when: { source: "sql", sql: `SELECT ${value} AS v` }, above: 5, window: "5m" });
  const add = (id: string, value: string) => db.query("INSERT INTO alerts (id, project_id, name, family, rule, managed_in) VALUES (?, 'default', ?, 'Test', ?, 'app')").run(id, id, rule(value));
  /** One turn of the clock for each value, as the server makes one every 30 seconds. */
  async function measures(id: string, ...values: number[]) {
    for (const value of values) {
      db.query("UPDATE alerts SET rule = ? WHERE id = ?").run(rule(String(value)), id);
      setSystemTime((now += 31_000));
      await forVigie(evaluateAlerts);
    }
  }
  const said = () => all().map(({ kind, value }) => [kind, value]);

  test("fires once, is worse each time it doubles, and starts again after it ended", async () => {
    add("slow", "1");
    await measures("slow", 4, 9, 12, 17, 18, 30, 9, 18, 37, 2, 9);
    expect(said()).toEqual([["alert.fired", 9], ["alert.worse", 18], ["alert.worse", 37], ["alert.fired", 9]]);
    expect(waits()).toEqual([false, false, false, false]);
  }, 30_000);

  test("that climbs slowly is worse all the same, and nothing is said once it is over", async () => {
    add("climbs", "9");
    await measures("climbs", 9, 10, 12, 14, 16, 18, 3, 40);
    expect(said()).toEqual([["alert.fired", 9], ["alert.worse", 18], ["alert.fired", 40]]);
  }, 30_000);

  test("that was asked to stay quiet is written down as such", async () => {
    add("loud", "9");
    db.query("UPDATE alerts SET quiet_until = ?").run(now + 60 * MINUTE);
    await measures("loud", 9);
    expect(all()).toMatchObject([{ kind: "alert.fired", quiet: 1 }]);
  }, 30_000);
});

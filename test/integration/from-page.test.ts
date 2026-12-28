/** What a page may say, with the key that anyone reads in it. Each fact is sent twice: the app is believed, and the page is not. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { delivered, standsLike } from "../../sdk/outbox.ts";
import { type Reading, reading } from "../../server/access/reading.ts";
import { dispatch } from "../../server/api/http.ts";
import { allReleases } from "../../server/api/releases.ts";
import "../../server/api/source-maps.ts";
import { config } from "../../server/config.ts";
import { flushAll, learnWhoSendsLines, makeLines } from "../../server/ingest/pipeline.ts";
import { handleIngest } from "../../server/ingest/routes.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { declareRelease } from "../../server/state/releases.ts";
import { createToken } from "../../server/state/tokens.ts";
import { any } from "../support/renders.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const shop: Reading = { project: { id: "default", dataKey: "" }, environments: null, people: "shown" };
const HOUR = 3_600_000;
const NOW = Date.now();
const env = config.mainEnvironment;
const keyWas = config.ingest.requireKey;
const keys = { app: "", page: "" };
type Who = keyof typeof keys;

const attributes = (fields: object) => Object.entries(fields).map(([key, value]) => ({ key, value: any(value) }));
const resource = (version = "") => ({ attributes: attributes({ "service.name": "shop", "service.instance.id": "worker-1", ...(version && { "service.version": version }) }) });
const send = async (who: Who, path: string, body: unknown) => {
  const answer = await handleIngest(new Request(`http://vigie.test${path}`, { method: "POST", headers: { ...(who === "page" && { origin: "https://shop.example" }), authorization: `Bearer ${keys[who]}` }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  expect(answer!.status).toBe(200);
};
const event = (who: Who, fields: object) => send(who, "/v1/events", { service: "shop", ...fields });
const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const span = (who: Who, name: string, kind: number, fields: object, more: object = {}) =>
  send(who, "/v1/traces", { resourceSpans: [{ resource: resource(), scopeSpans: [{ spans: [{ traceId: hex(16), spanId: hex(8), name, kind, startTimeUnixNano: `${NOW - 60_000}000000`, endTimeUnixNano: `${NOW - 59_000}000000`, attributes: attributes(fields), ...more }] }] }] });
const gauge = (who: Who, name: string, value: number, fields: object) => send(who, "/v1/metrics", { resourceMetrics: [{ resource: resource(), scopeMetrics: [{ metrics: [{ name, gauge: { dataPoints: [{ timeUnixNano: `${NOW}000000`, asDouble: value, attributes: attributes(fields) }] } }] }] }] });
const count = async (sql: string) => Number((await query<{ n: number }>(sql))[0]!.n);
const local = (sql: string) => async () => db.query<{ n: number }, []>(sql).get()!.n;
const started = { task: { id: "r1", kind: "mail.send", attempt: 1, run: 1 } };

/** What is said, and how much of it Vigie then believes. */
const FACTS: Record<string, { say: (who: Who) => Promise<unknown>; believed: () => Promise<number> }> = {
  "a request": { say: (who) => event(who, { method: "GET", "route.pattern": "/orders", status: 500, durationMs: 9 }), believed: () => count("SELECT countIf(Kind = 'request') AS n FROM logs") },
  "a request, by its span": { say: (who) => span(who, "GET /carts", 2, { "http.request.method": "GET", "http.route": "/carts", "http.response.status_code": 200 }), believed: () => count("SELECT countIf(SpanKind = 'Server') + (SELECT countIf(Route = '/carts' AND Kind = 'request') FROM logs) AS n FROM spans") },
  "a job that began": { say: (who) => event(who, { action: "task.started", ...started }), believed: () => count("SELECT countIf(Said = 'started') AS n FROM run_events") },
  "a job that ended": { say: (who) => event(who, { ...started, outcome: "failed", durationMs: 5, taskOutcome: { type: "FAILED", code: "NO" } }), believed: () => count("SELECT countIf(Said = 'ended') AS n FROM run_events") },
  "a job, by its span": { say: (who) => span(who, "process mail", 5, { "messaging.destination.name": "mail", "messaging.operation.type": "process", "messaging.message.id": "m1" }), believed: () => count("SELECT countIf(SpanKind = 'Consumer') + (SELECT countIf(TaskKind = 'mail' AND Kind = 'task') FROM logs) AS n FROM spans") },
  "a job that was queued": { say: (who) => span(who, "queue", 1, {}, { events: [{ name: "task.recorded", timeUnixNano: `${NOW}000000`, attributes: attributes({ "task.id": "r2", "task.kind": "mail.send" }) }] }), believed: () => count("SELECT countIf(notEmpty(RecordedTasks)) AS n FROM spans") },
  "a delivery": { say: (who) => event(who, { ...started, ...delivered({ name: "order-mail", sent: 1, unknown: 0, failed: 0, skipped: 0 }) }), believed: () => count("SELECT countIf(LogAttributes['delivery.name'] != '') AS n FROM logs") },
  "how a queue stands, its clocks and what may be pressed": { say: (who) => event(who, standsLike({ kinds: [{ kind: "mail.send", due: 9, scheduled: 0, running: 0, held: 0 }], clocks: [{ kind: "report.build", every: 60_000 }], presses: [{ can: { requeue: ["failed"] }, kinds: ["mail.send"] }] })), believed: local("SELECT count(*) AS n FROM queue_stands") },
  "a switch": { say: (who) => event(who, { operation: "switch.changed", action: "switch.changed", switch: { key: "payments", enabled: false, reason: "x", changedAt: new Date(NOW).toISOString() } }), believed: () => count("SELECT count() AS n FROM switch_changes") },
  "how long a queue is, by a metric": { say: (who) => gauge(who, `${config.taskMetrics}.backlog`, 9, { "task.kind": "mail.send", "task.state": "due" }), believed: () => count(`SELECT countIf(startsWith(MetricName, '${config.taskMetrics}.') AND Value = 9) AS n FROM metrics_gauge`) },
  "that a check answers": { say: (who) => gauge(who, "vigie.check", 1, { check: "shop" }), believed: () => count("SELECT countIf(MetricName = 'vigie.check') AS n FROM metrics_gauge") },
  "that a job ran on time": { say: (who) => send(who, "/shop/api/1/envelope/", ["{}", '{"type":"check_in"}', '{"monitor_slug":"close-day","status":"ok"}'].join("\n")), believed: local("SELECT count(*) AS n FROM heartbeats") },
  "a process that lives": { say: (who) => send(who, "/v1/logs", { resourceLogs: [{ resource: resource(), scopeLogs: [{ logRecords: [{ timeUnixNano: `${NOW}000000`, body: { stringValue: "hello" } }] }] }] }), believed: () => count("SELECT countIf(InstanceId != '') AS n FROM logs") },
  "a statement of the database": { say: (who) => span(who, "SELECT", 3, { "db.system": "postgresql", "db.query.text": "SELECT 1" }), believed: () => count("SELECT countIf(DbStatement != '') AS n FROM spans") },
  "a call to a model": { say: (who) => span(who, "chat", 3, { "gen_ai.operation.name": "chat", "gen_ai.request.model": "m", "gen_ai.usage.input_tokens": 9 }), believed: () => count("SELECT countIf(AiKind != '') AS n FROM spans") },
  "a command": { say: (who) => event(who, { operation: "command.run", command: { name: "db:wipe", exitCode: 0 } }), believed: () => count("SELECT countIf(Operation = 'command.run') AS n FROM logs") },
  "a release": { say: (who) => event(who, { version: `of-${who}`, message: "x" }), believed: () => count("SELECT uniqExactIf(ServiceVersion, ServiceVersion LIKE 'of-%') AS n FROM logs") },
};

beforeAll(async () => {
  if (!CH) return;
  await startAccounts(config.environments);
  await migrate();
  await learnWhoSendsLines(true);
  config.ingest.requireKey = true;
  keys.app = createToken({ kind: "ingest", name: "Shop", environment: env }, owner).secret;
  // The name of the app itself, which is the worst that it can be called.
  keys.page = createToken({ kind: "browser", name: "shop", environment: env, sites: ["https://shop.example"] }, owner).secret;
}, 60_000);
afterAll(async () => {
  config.ingest.requireKey = keyWas;
  if (!CH) return;
  for (const table of ["queue_stands", "heartbeats", "deployments"]) db.exec(`DELETE FROM ${table}`);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});
const settled = async () => {
  makeLines(Date.now() + HOUR, true);
  await flushAll();
};

describe.skipIf(!CH)("a page is not believed on", () => {
  for (const [name, { say, believed }] of Object.entries(FACTS)) {
    test(name, async () => {
      const before = await believed();
      await say("page");
      await settled();
      expect(await believed()).toBe(before);
      // Said by the app it counts, so what is asked above is what Vigie goes by.
      await say("app");
      await settled();
      expect(await believed()).toBeGreaterThan(before);
    });
  }
});

describe.skipIf(!CH)("a page", () => {
  const rows = (where: string) => query<{ fields: Record<string, string>; version: string; kind: string }>(`SELECT LogAttributes AS fields, ServiceVersion AS version, Kind AS kind FROM logs WHERE LogAttributes['vigie.sentBy'] = 'browser' AND ${where} ORDER BY Timestamp`);

  test("still says what happened in the browser, and what it says of the app stays readable beside it", async () => {
    await event("page", { operation: "page.viewed", "route.pattern": "/basket", "page.view": "aa", "vitals.lcp": 900, message: "seen" });
    await event("page", { operation: "page.failed", level: "error", message: "boom", "route.pattern": "/basket", error: { name: "TypeError", message: "boom" }, task: { id: "r9" } });
    await settled();
    expect((await rows("Operation = 'page.viewed'"))[0]).toMatchObject({ kind: "operation", fields: { "route.pattern": "/basket", "page.view": "aa", "vitals.lcp": "900" } });
    expect((await rows("Operation = 'page.failed'"))[0]!.fields).toMatchObject({ "page.task.id": "r9", "error.name": "TypeError" });
    expect(db.query("SELECT entry, service FROM issues WHERE message = 'boom'").all()).toEqual([{ entry: "/basket", service: "shop" }]);
  });

  test("is of a release once the app or whoever ships says there is one, and makes none", async () => {
    const say = (version: string) => event("page", { version, message: version });
    await event("app", { version: "v0", message: "x", time: NOW - 5 * HOUR });
    await say("v1");
    declareRelease({ service: "shop", version: "v2", environment: env }, owner);
    await say("v2");
    await event("app", { version: "v3", message: "x" });
    await say("v3");
    // Of a build that sent its maps, with the key of whoever ships.
    const url = new URL("http://vigie.test/api/source-maps?id=85314830-023f-4cf1-a267-535f4e37bb17&version=v4");
    expect((await dispatch(new Request(url, { method: "POST", body: JSON.stringify({ version: 3, sources: ["a.ts"], names: [], mappings: "AAAA" }) }), url, { ...owner, id: "ci", through: "app" })).status).toBe(200);
    await say("v4");
    await settled();
    const said = await rows("Body IN ('v1', 'v2', 'v3', 'v4')");
    expect(said.map(({ version, fields }) => [version, fields["page.version"]]).toSorted()).toEqual([["", "v1"], ["v2", undefined], ["v3", undefined], ["v4", undefined]]);
    const all = (await reading(shop, () => allReleases(env))).map(({ version }) => version);
    expect(all).toEqual(expect.arrayContaining(["v2", "v3"]));
    expect(all).not.toContain("v1");
  });
});

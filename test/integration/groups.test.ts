/** An alert that asks its question group by group: whoever is told learns which ones are past the line, not only the worst number. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { collect } from "../../server/builder/collect.ts";
import { field, monitor, requests, signal } from "../../server/builder/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { forVigie, reading, readingOf } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { type Access } from "../../server/access/types.ts";
import { evaluateAlerts, syncCodeAlerts } from "../../server/alerts.ts";
import { alertTrial } from "../../server/api/alerts.ts";
import { incidentPage } from "../../server/api/incidents.ts";
import { config } from "../../server/config.ts";
import { valuesOver } from "../../server/definitions/watching.ts";
import { keep } from "../../server/definitions/store.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const now = Date.now();
type Message = { title: string; summary: string; fields?: { label: string; value?: string }[] };
let got: Message[] = [];
let hook: ReturnType<typeof Bun.serve>;

const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, value]) => ({ key, value: { stringValue: value } }));
/** 52 routes, each slower than the next one, asked four times by one of 52 people. Two more are fast. */
const asked = Array.from({ length: 54 }, (_, i) => ({ route: `/v1/${String(i).padStart(2, "0")}`, user: `ada-${i}`, ms: i < 52 ? 9_000 - i * 100 : 20 }));

const hold = config.alertGroupMs;
beforeAll(async () => {
  // What fires together is told together, after half a minute: here at once.
  config.alertGroupMs = 0;
  if (!CH) return;
  await startAccounts();
  await migrate();
  const logRecords = asked.flatMap(({ route, user, ms }, i) => Array.from({ length: 4 }, (_, n) => ({ timeUnixNano: `${now - (n + 1) * 10_000}000000`, traceId: (i * 10 + n + 1).toString(16).padStart(32, "0"), severityText: "INFO", body: { stringValue: `GET ${route}` }, attributes: kv({ method: "GET", "route.pattern": route, status: "200", durationMs: String(ms), "user.id": user, "workspace.accountId": `cus-${user}` }) })));
  // The app was there before: on its first minutes nobody knows what is too few.
  const earlier = { timeUnixNano: `${now - 20 * 60_000}000000`, severityText: "INFO", body: { stringValue: "The app starts" }, attributes: [] };
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "api" }) }, scopeLogs: [{ logRecords: [earlier, ...logRecords] }] }] }, { ...HERE, environment: config.alertEnvironment });
  await flushAll();
  hook = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) { got.push((await request.json()) as Message); return new Response("ok"); } });
}, 60_000);
beforeEach(() => {
  for (const table of ["alerts", "incidents", "channels", "definitions"]) db.exec(`DELETE FROM ${table}`);
  got = [];
});
afterAll(async () => {
  config.alertGroupMs = hold;
  if (!CH) return;
  await hook.stop(true);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

/** Applies one monitor, lets it fire, and waits for its message. */
async function fires(watched: ReturnType<typeof monitor>) {
  db.query("INSERT INTO channels (allow_private, id, project_id, name, kind, target) VALUES (1, 'hook', 'default', 'hook', 'webhook', ?)").run(`http://127.0.0.1:${hook.port}/`);
  keep(DEFAULT_PROJECT, { manifest: collect([watched]).manifest, places: {}, by: "Lena", note: "" });
  syncCodeAlerts();
  for (let i = 0; i < 20 && !got.length; i++) await forVigie(evaluateAlerts);
  expect(db.query("SELECT error FROM alerts").get()).toEqual({ error: null });
  return { message: got[0]!, incident: db.query<{ id: number }, []>("SELECT id FROM incidents ORDER BY id DESC").get()!.id };
}
const blind: Access = { principal: localAccess().principal, allowances: [{ project: null, environments: null, permissions: new Set(["telemetry:read"]) }] };

describe.skipIf(!CH)("an alert by group", () => {
  test("its message names the first ones and says how many others there are, and its incident lists them all", async () => {
    const { message, incident } = await fires(monitor("slow", requests.p95("duration").by("route"), { above: "2s", within: "10m", title: "Routes are slow" }));
    expect(message.fields).toContainEqual({ label: "Past the limit", value: "/v1/00 (9000 ms), /v1/01 (8900 ms), /v1/02 (8800 ms) and 49 more" });
    const page = await forVigie(() => incidentPage({ id: incident }));
    expect(page.past).toMatchObject({ of: ["route"], total: 52, more: false });
    expect(page.past!.rows).toHaveLength(52);
    expect(page.past!.rows.slice(0, 2)).toMatchObject([{ name: "/v1/00", value: 9000, counted: 4 }, { name: "/v1/01", value: 8900, counted: 4 }]);
  }, 60_000);

  test("under a line, the lowest comes first; too few to say are left out", async () => {
    const { message } = await fires(monitor("quick", requests.p95("duration").by("route"), { below: "5s", within: "10m" }));
    expect(message.fields).toContainEqual({ label: "Past the limit", value: "/v1/52 (20 ms), /v1/53 (20 ms), /v1/51 (3900 ms) and 10 more" });
  }, 60_000);

  test("people are counted in the message, never named; on the page they are what the reader may see", async () => {
    const { message, incident } = await fires(monitor("waits", requests.p95("duration").by("user"), { above: "2s", within: "10m" }));
    expect(message.fields).toContainEqual({ label: "Past the limit", value: "52 people" });
    expect(JSON.stringify(message)).not.toContain("ada-");
    const page = await reading(readingOf(blind, HERE.project), () => incidentPage({ id: incident }));
    expect(page.past!.total).toBe(52);
    expect(page.past!.rows[0]!.name).toMatch(/^person-/);
    expect(JSON.stringify(page.past)).not.toContain("ada-");
  }, 60_000);

  test("a customer named by a field of the app is a customer too", async () => {
    const { message, incident } = await fires(monitor("theirs", signal("asked", { from: requests, fields: { buyer: field.id("workspace.accountId"), took: field.duration("durationMs") } }).p95("took").by("buyer"), { above: "2s", within: "10m" }));
    expect(message.fields).toContainEqual({ label: "Past the limit", value: "52 customers" });
    const { past } = await forVigie(() => incidentPage({ id: incident }));
    expect([past!.of, past!.rows[0]]).toMatchObject([["account"], { name: "cus-ada-0", opens: { of: "accounts", id: "cus-ada-0" } }]);
  }, 60_000);

  test("its past leaves out what was measured on too few, as the alert itself does", async () => {
    const watched = (atLeast: number) => ({ source: "question", ask: { from: "requests", measure: { p95: "duration" }, by: ["route"] }, atLeast }) as const;
    const past = (atLeast: number) => forVigie(() => valuesOver(watched(atLeast), { from: now - 600_000, to: now + 600_000, step: 600_000 }, config.alertEnvironment));
    expect(Math.max(...(await past(1)).map(({ v }) => v))).toBe(9000);
    expect(await past(5)).toEqual([]);
    const weeks = async (atLeast: number, service = "api") => (await forVigie(() => alertTrial({ rule: { when: { ...watched(atLeast), ask: { ...watched(atLeast).ask, where: [{ service }] } }, above: 2000, window: "600s" } }, { ...owner, id: "ada", through: "app" }, now + 600_000))).weeks;
    // They came, four for each route: its page says it waits, and not that nothing was measured.
    expect((await weeks(5)).few).toBe(5);
    expect(await weeks(2)).not.toHaveProperty("few");
    expect(await weeks(5, "nobody")).not.toHaveProperty("few");
  });

  test("the errors behind it say when they came, from its start to its end", async () => {
    const came = [50, 50, 20].map((ago) => ({ timeUnixNano: `${Date.now() - ago * 1000}000000`, severityText: "ERROR", body: { stringValue: "No price" }, attributes: kv({ method: "GET", "route.pattern": "/v1/00", status: "500", outcome: "failed", "error.name": "PriceError", "error.message": "No price" }) }));
    accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "api" }) }, scopeLogs: [{ logRecords: came }] }] }, { ...HERE, environment: config.alertEnvironment });
    await flushAll();
    const { incident } = await fires(monitor("broken", requests.count(), { above: 1, within: "10m" }));
    db.query("UPDATE alerts SET rule = json_set(rule, '$.when', json('{\"source\":\"request-error-rate\"}'))").run();
    db.query("UPDATE incidents SET started = ? WHERE id = ?").run(Date.now() - 60_000, incident);
    const { errors } = await forVigie(() => incidentPage({ id: incident }));
    expect(errors).toMatchObject([{ title: "No price", n: 3 }]);
    expect([errors[0]!.bars.length, errors[0]!.bars.filter((n) => n > 0)]).toEqual([24, [2, 1]]);
  }, 60_000);

  test("an error that was sent without a name or a message still has one behind its incident", async () => {
    const came = Array.from({ length: 5 }, (_, i) => ({ timeUnixNano: `${Date.now() - i * 1000}000000`, severityText: "ERROR", body: { stringValue: "" }, attributes: kv({ kind: "task", "task.id": `run-${i}`, "task.kind": "parcel.ship", outcome: "failed", "taskOutcome.type": "FAILED", "taskOutcome.code": "ADDRESS_REFUSED" }) }));
    accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "worker" }) }, scopeLogs: [{ logRecords: came }] }] }, { ...HERE, environment: config.alertEnvironment });
    await flushAll();
    const { incident } = await fires(monitor("refused", requests.count(), { above: 1, within: "10m" }));
    db.query("UPDATE alerts SET rule = json_set(rule, '$.when', json('{\"source\":\"task-failure-rate\"}'))").run();
    db.query("UPDATE incidents SET started = ? WHERE id = ?").run(Date.now() - 60_000, incident);
    const { errors } = await forVigie(() => incidentPage({ id: incident }));
    expect(errors.map(({ title }) => title)).not.toContain("");
    expect(errors).toContainEqual(expect.objectContaining({ n: 5, title: expect.stringMatching(/address.refused/i) }));
  }, 60_000);

  test("without groups there is nothing to list", async () => {
    const { message, incident } = await fires(monitor("all-slow", requests.p95("duration"), { above: "2s", within: "10m" }));
    expect(message.fields!.map(({ label }) => label)).not.toContain("Past the limit");
    expect((await forVigie(() => incidentPage({ id: incident }))).past).toBeNull();
  }, 60_000);
});

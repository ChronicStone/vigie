/** What someone who sees aliases learns by trying definitions: no more than they may ask. Read from a real store. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { collect } from "../../server/builder/collect.ts";
import { entity, field, flow, logs, monitor, signal, sql } from "../../server/builder/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { reading, readingOf } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { type Access } from "../../server/access/types.ts";
import { evaluateAlerts } from "../../server/alerts.ts";
import { alertPage } from "../../server/api/alerts.ts";
import { config } from "../../server/config.ts";
import { against } from "../../server/definitions/against.ts";
import { flowNow } from "../../server/definitions/flows.ts";
import { keep } from "../../server/definitions/store.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { review } from "../../server/query/index.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const WHO = "Ada Moreau, 4 rue du Port";
const kv = (of: Record<string, string>) => Object.entries(of).map(([key, value]) => ({ key, value: { stringValue: value } }));

beforeAll(async () => {
  await startAccounts();
  if (!CH) return;
  await migrate();
  const said = (user: string, n: number) => ({ timeUnixNano: `${Date.now() - 60_000 * n}000000`, body: { stringValue: "order paid" }, attributes: kv({ "user.id": user, "order.note": WHO, "order.total": "12" }) });
  // Alerts watch one environment, which is this machine's own unless it is told otherwise.
  for (const environment of new Set(["PRD", config.alertEnvironment])) accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "shop" }) }, scopeLogs: [{ logRecords: [said("ada", 1), said("ada", 2), said("bea", 3)] }] }] }, { ...HERE, environment });
  await flushAll();
}, 60_000);
afterAll(async () => { db.query("DELETE FROM definitions").run(); if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

type Definitions = Parameters<typeof collect>[0];
const holding = (...permissions: ProjectPermission[]): Access => ({ principal: localAccess().principal, allowances: [{ project: null, environments: null, permissions: new Set(permissions) }] });
/** What `vigie check` tells someone who holds only these. */
async function told(definitions: Definitions, ...permissions: ProjectPermission[]) {
  const access = holding("telemetry:read", ...permissions);
  const { manifest } = collect(definitions);
  expect(review(manifest)).toEqual([]);
  const findings = await reading(readingOf(access, HERE.project), () => against(manifest, DEFAULT_PROJECT, "PRD", { access }));
  return Object.fromEntries(findings.map(({ at, says }) => [at, says]));
}

const hers = signal("hers", { from: logs.where({ user: "ada" }), fields: {} });
const typed = signal("typed", { from: logs.where((it) => sql`${it.user} = 'ada'`), fields: {} });
const renamed = signal("renamed", { from: signal("who", { from: logs, fields: { buyer: field.text("user.id") } }).where({ buyer: "ada" }), fields: {} });
const breaks = signal("breaks", { from: logs.where(() => sql`toUInt8(LogAttributes['order.note']) = 1`), fields: {} });

describe.skipIf(!CH)("trying definitions", () => {
  test("someone who sees aliases cannot find a person by asking whether it is them", async () => {
    const trying = Object.entries(await told([hers, typed, renamed]));
    expect(trying.map(([at]) => at)).toEqual(["signals/hers", "signals/typed", "signals/who", "signals/renamed"]);
    for (const [at, says] of trying) if (at !== "signals/who") expect(says).toMatch(/^Not tried\./);
    expect(await told([monitor("late", hers.count(), { above: 1, within: "1h" })])).toMatchObject({ "monitors/late": expect.stringMatching(/^Not tried\./) });
    expect(await told([monitor("own", logs.where({ user: "ada" }).count(), { above: 1, within: "1h" })])).toMatchObject({ "monitors/own": expect.stringMatching(/^Not tried\./) });
    // What says nothing of anyone is counted as before, and an example is an alias.
    expect(await told([signal("all", { from: logs, fields: {} })])).toEqual({ "signals/all": "3 events in the last 7 days." });
    expect((await told([entity("customer", { ids: ["user.id"] })]))["entities/customer"]).toMatch(/2 seen in the last 7 days, such as person-/);
  });
  test("seeing people is not the right to write SQL", async () => {
    expect(await told([hers, typed], "personal-data:read")).toMatchObject({ "signals/hers": "2 events in the last 7 days.", "signals/typed": expect.stringMatching(/^Not tried\. It holds SQL/) });
    expect(await told([hers, typed], "personal-data:read", "sql:run")).toMatchObject({ "signals/hers": "2 events in the last 7 days.", "signals/typed": "2 events in the last 7 days." });
  });
  test("SQL that fails never quotes a person to someone who sees aliases, even once it is applied", async () => {
    const watched = monitor("breaking", breaks.count(), { above: 1, within: "1h" });
    expect(JSON.stringify(await told([breaks, watched], "personal-data:read", "sql:run"))).toContain(WHO);
    expect(JSON.stringify(await told([breaks, watched]))).not.toContain(WHO);
    keep(DEFAULT_PROJECT, { manifest: collect([typed, breaks, watched]).manifest, places: {}, by: "Lena", note: "" });
    const after = await told([typed, breaks, watched]);
    expect(after["signals/typed"]).toBe("2 events in the last 7 days.");
    expect(JSON.stringify(after)).not.toContain(WHO);
    expect(after["monitors/breaking"]).toBe("It could not be measured.");
  });
  test("the error of an alert is kept for everyone who opens it: it says what is wrong with the text, never what was recorded", async () => {
    const add = (id: string, when: unknown) => db.query("INSERT INTO alerts (id, name, family, rule, managed_in) VALUES (?, ?, 'x', ?, 'app')").run(id, id, JSON.stringify({ when, above: 1, window: "1h" }));
    const asking = (text: string) => ({ source: "question", ask: { from: "logs", where: [{ $sql: { texts: [text], holes: [] } }], measure: "count" } });
    add("typed", { source: "sql", sql: "SELECT toUnixTimestamp(now()) * 1000 AS t, max(toFloat64(LogAttributes['order.note'])) AS v FROM logs" });
    add("asked", asking("toFloat64(LogAttributes['order.note']) > 1"));
    add("typed wrong", { source: "sql", sql: "SELECT toUnixTimestamp(now()) * 1000 AS t, max(durationMs) AS v FROM logs" });
    add("asked wrong", asking("durationMs > 1"));
    await evaluateAlerts();
    const kept = (id: string) => db.query<{ error: string }, [string]>("SELECT error FROM alerts WHERE id = ?").get(id)!.error;
    for (const id of ["typed", "asked"]) expect(kept(id)).toBe("Vigie's database could not answer this. What it said can hold what was recorded, so it is only in Vigie's own log.");
    for (const id of ["typed wrong", "asked wrong"]) expect(kept(id)).toBe("Unknown expression or function identifier `durationMs`. Maybe you meant DurationMs.");
    const access = holding("telemetry:read");
    for (const id of ["typed", "asked"]) expect(JSON.stringify(await reading(readingOf(access, HERE.project), () => alertPage({ id })))).not.toContain(WHO);
    db.query("DELETE FROM alerts").run();
  });
  test("a flow that could not be read is an error, never one where nothing is stuck", async () => {
    const start = signal("begun", { from: logs.where(() => sql`toUInt8(LogAttributes['order.note']) = 1`), fields: { order: field.id("order.id") } });
    keep(DEFAULT_PROJECT, { manifest: collect([flow("broken", { by: "order", start, steps: { paid: { on: start, within: "1h" } } })]).manifest, places: {}, by: "Lena", note: "" });
    const period = { env: "PRD", from: Date.now() - 3_600_000, to: Date.now() };
    await expect(flowNow(DEFAULT_PROJECT, "broken", period, { id: "ada", name: "Ada", through: "app", access: localAccess() })).rejects.toThrow("Cannot parse");
  });
});

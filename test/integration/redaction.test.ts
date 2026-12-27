import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { personAccess } from "../../server/access/can.ts";
import { type Permission } from "../../server/access/permissions.ts";
import { type Reading, reading } from "../../server/access/reading.ts";
import { type Actor } from "../../server/api/http.ts";
import { redaction, redactionPreview, saveRedaction } from "../../server/api/redaction.ts";
import { config } from "../../server/config.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { handleIngest } from "../../server/ingest/routes.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { setFolderRules } from "../../server/state/redaction.ts";
import { owner, startAccounts } from "../support/new-server.ts";
import { encodeProtobuf } from "../support/otlp.ts";

/** What reaches ClickHouse, sent over HTTP as an app sends it. */
const CH = process.env.CLICKHOUSE_URL;
const shop: Reading = { project: { id: "default", dataKey: "" }, environments: null, people: "shown" };
const env = config.ingest.defaultEnvironment;
const ada: Actor = { ...owner, id: "ada", through: "app" };

const text = (map: Record<string, string>) => Object.entries(map).map(([key, stringValue]) => ({ key, value: { stringValue } }));
async function send(events: { body: string; attributes: Record<string, string> }[]) {
  const payload = { resourceLogs: [{ resource: { attributes: text({ "service.name": "shop", "deployment.environment": "production" }) }, scopeLogs: [{ logRecords: events.map(({ body, attributes }) => ({ timeUnixNano: `${Date.now()}000000`, body: { stringValue: body }, attributes: text(attributes) })) }] }] };
  const response = await handleIngest(new Request("http://vigie.example/v1/logs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }));
  await flushAll();
  return response!.status;
}
const stored = () => query<{ body: string; attributes: Record<string, string> }>("SELECT Body AS body, LogAttributes AS attributes FROM logs ORDER BY Timestamp, body");

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("masking, up to what is stored", () => {
  const order = { body: 'paid {"customer":{"iban":"FR7630006000011234567890189"}}', attributes: { "customer.iban": "FR7630006000011234567890189", plan: "pro", apiKey: "k-123456789" } };

  test("what is always masked", async () => {
    expect(await send([order])).toBe(200);
    expect(await stored()).toEqual([{ body: order.body, attributes: { ...order.attributes, apiKey: "[REDACTED]" } }]);
  });

  test("a secret is in no table, whichever way it came", async () => {
    const held = "Zk9Qw7Lm3Xv5Rt2Bn8Hj4";
    const at = `${Date.now()}000000`;
    const post = async (path: string, body: BodyInit, type = "application/json") => expect((await handleIngest(new Request(`http://vigie.example${path}`, { method: "POST", headers: { "content-type": type }, body })))!.status).toBe(200);
    for (const says of [`Authorization: Token ${held}`, `{"passwords":["${held}"]}`, `["x-api-key","${held}"]`, `Key (token)=(${held}) already exists.`, `INSERT INTO users (id, password) VALUES (1, '${held}')`, `<password>${held}</password>`]) {
      const attributes = [...text({ note: says, "error.message": says }), { key: "deep", value: { kvlistValue: { values: [{ key: "list", value: { arrayValue: { values: [{ stringValue: says }] } } }] } } }];
      const resource = { attributes: text({ "service.name": "doors", "process.command_line": says }) };
      const logs = { resourceLogs: [{ resource, scopeLogs: [{ logRecords: [{ timeUnixNano: at, body: { stringValue: says }, attributes }] }] }] };
      const spans = { resourceSpans: [{ resource, scopeSpans: [{ spans: [{ traceId: "a".repeat(32), spanId: "b".repeat(16), name: says, kind: 3, startTimeUnixNano: at, endTimeUnixNano: at, status: { code: 2, message: says }, attributes: [...attributes, ...text({ "db.system": "postgresql", "db.query.text": says })], events: [{ timeUnixNano: at, name: says, attributes }] }] }] }] };
      const metrics = { resourceMetrics: [{ resource, scopeMetrics: [{ metrics: [{ name: "n", gauge: { dataPoints: [{ timeUnixNano: at, asDouble: 1, attributes }] } }] }] }] };
      for (const [signal, payload] of [["logs", logs], ["traces", spans], ["metrics", metrics]] as const) {
        await post(`/v1/${signal}`, JSON.stringify(payload));
        await post(`/v1/${signal}`, new Uint8Array(encodeProtobuf(signal, payload)), "application/x-protobuf");
      }
      await post("/v1/events", JSON.stringify({ service: "doors", message: says, deep: { list: [says] } }));
      await post("/shop/api/1/envelope/", ["{}", '{"type":"event"}', JSON.stringify({ level: "error", extra: { says }, tags: { says }, request: { data: says }, breadcrumbs: { values: [{ message: says }] }, exception: { values: [{ type: "Error", value: says }] } })].join("\n"));
    }
    await flushAll();
    const tables = await query<{ name: string }>(`SELECT name FROM system.tables WHERE database = '${config.clickhouse.database}' AND engine NOT LIKE '%View%'`);
    const rows = (await Promise.all(tables.map(({ name }) => query(`SELECT * FROM ${name}`)))).flat().map((row) => JSON.stringify(row));
    expect(rows.filter((row) => row.includes('"doors"')).length).toBeGreaterThan(40);
    expect(rows.filter((row) => row.includes(held)).map((row) => row.slice(0, 400))).toEqual([]);
    await Promise.all(tables.map(({ name }) => exec(`TRUNCATE TABLE ${name}`)));
    await send([order]);
  });

  test("a preview reads the newest events and stores nothing", async () => {
    await reading(shop, () => send(Array.from({ length: 30 }, (_, i) => ({ body: `visit ${i}`, attributes: { plan: "pro" } }))));
    const seen = await reading(shop, () => redactionPreview({ env, rules: { attributes: ["customer.iban"], patterns: [{ source: "(a+)+$", flags: "" }] } }));
    expect(seen.problems.map(({ rule }) => rule)).toEqual(["(a+)+$"]);
    expect([seen.read, seen.changed, seen.events.length, seen.byRule]).toEqual([31, 1, 20, { "attribute:customer.iban": 1 }]);
    expect(seen.events[0]!.changes).toEqual([
      { field: "message", before: order.body, after: 'paid {"customer":{"iban":"[REDACTED]"}}', rules: ["attribute:customer.iban"] },
      { field: "customer.iban", before: order.attributes["customer.iban"], after: "[REDACTED]", rules: ["attribute:customer.iban"] },
    ]);
    expect(reading(shop, () => redaction().rules)).toEqual({});
  });

  test("saved rules act on the next event, and only who runs the project saves them", async () => {
    const rules = { attributes: ["customer.iban"] };
    const reader: Actor = { id: "bo", name: "Bo", through: "app", access: personAccess({ userId: "bo" }, [{ project: "default", environments: null, permissions: new Set<Permission>(["telemetry:read"]) }]) };
    await expect((async () => reading(shop, () => saveRedaction(rules, reader)))()).rejects.toThrow();
    await expect((async () => reading(shop, () => saveRedaction({ patterns: [{ source: "x*", flags: "" }] }, ada)))()).rejects.toThrow("empty text");
    expect(reading(shop, () => saveRedaction(rules, ada).rules)).toEqual(rules);
    await send([order]);
    const last = (await stored()).filter(({ attributes }) => attributes["customer.iban"]).at(-1)!;
    expect(last).toEqual({ body: 'paid {"customer":{"iban":"[REDACTED]"}}', attributes: { "customer.iban": "[REDACTED]", plan: "pro", apiKey: "[REDACTED]" } });
    // Nothing left for the same rules to change on it.
    const again = await reading(shop, () => redactionPreview({ env, rules }));
    expect(again.changed).toBe(0);
  });

  test("while rules cannot be read, apps are asked to send again and nothing is stored", async () => {
    const before = (await stored()).length;
    setFolderRules([], [{ file: "mask.ts", text: "export const x = defineRedactor({" }]);
    expect(await send([order])).toBe(503);
    expect(reading(shop, () => redaction().broken)).toContain("mask.ts");
    setFolderRules([], []);
    expect(await send([order])).toBe(200);
    expect((await stored()).length).toBe(before + 1);
  });
});

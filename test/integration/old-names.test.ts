/** Charts and alerts that name things as V1 did: the definitions move to the app, and each goes on with the same figure. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as sdk from "../../sdk/index.ts";
import type { AppJson, AskJson } from "../../sdk/json/index.ts";
import type { AlertRule } from "../../sdk/v1.ts";
import { upgraded } from "../../cli/commands/upgrade.ts";
import { localAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { evaluateAlerts } from "../../server/alerts.ts";
import { dashboard, saveDashboard } from "../../server/api/dashboards.ts";
import type { Actor } from "../../server/api/http.ts";
import { slos } from "../../server/api/reliability.ts";
import { type AskTile, type Look, tilesOf } from "../../server/boards/board.ts";
import { metricsHere } from "../../server/boards/catalog.ts";
import { draw } from "../../server/boards/draw.ts";
import { collect } from "../../server/builder/collect.ts";
import { logs, signal } from "../../server/builder/index.ts";
import { config } from "../../server/config.ts";
import { check } from "../../server/contract/check.ts";
import { apply, plan } from "../../server/definitions/apply.ts";
import { definitionsOf, keep, oldOf } from "../../server/definitions/store.ts";
import { loadExtensions, registry } from "../../server/extensions/index.ts";
import { insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { defined } from "../support/defined.ts";
import { startAccounts } from "../support/new-server.ts";
import { paid, shipped, shipping } from "../support/shop.ts";

const [MINUTE, HOUR] = [60_000, 3_600_000];
const NOW = Date.now();
const env = config.alertEnvironment;
const by: Actor = { id: "ada", name: "Ada", through: "app", access: localAccess() };
const as = <T>(run: () => T) => reading("everything", run);
const period = { env, from: NOW - 6 * HOUR, to: NOW };

/** Asked as V1 said it. */
const asks: Record<string, [Look, AskJson]> = {
  Orders: ["number", { from: "order.paid", measure: "count" }],
  Revenue: ["lines", { from: "order.paid", measure: { sum: "total" } }],
  Carriers: ["top", { from: "order.paid", measure: { sum: "total" }, by: ["carrier"] }],
  Parcels: ["bars", { from: "order.shipped", measure: "count" }],
  "On their way": ["number", { from: "shipping", measure: "count", where: [{ state: "stuck" }] }],
  Newsletter: ["number", { from: "news.joined", measure: "count" }],
};
const rules: Record<string, AlertRule> = {
  "Many orders": { when: { source: "question", ask: { from: "order.paid", measure: "count" } }, above: 3, window: "1h" },
  "No order": { when: { source: "question", ask: { from: "order.paid", measure: "count" }, below: true }, below: 1, window: "1h" },
  "API burns": { when: { source: "slo-burn", slo: "api-available" }, above: 1, window: "1h", unit: "x" },
  "Too many queries": { when: { source: "rule-violation", rule: "register-queries" }, above: 0, window: "1h" },
  "Nobody joins": { when: { source: "question", ask: { from: "news.joined", measure: "count" } }, above: 2, window: "6h" },
};

const line = (at: number, attributes: Record<string, string | number>, trace: string = crypto.randomUUID()) => JSON.stringify({ Timestamp: new Date(at).toISOString(), TraceId: trace, ServiceName: "shop", ServiceVersion: "v1", Environment: env, LogAttributes: Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, String(value)])) });
async function aDay() {
  const orders = Array.from({ length: 60 }, (_, i) => ({ at: NOW - (2 + i * 5) * MINUTE, id: `o${i}`, total: 20 + i, carrier: i % 3 ? "parcelo" : "norpost" }));
  const checkout = Array.from({ length: 12 }, (_, i) => ({ at: NOW - (3 + i * 4) * MINUTE, trace: `t${i}`, queries: i % 4 ? 3 : 24 }));
  await insert("logs", [
    ...orders.flatMap(({ at, id, total, carrier }, i) => [
      line(at, { method: "POST", "route.pattern": "/orders/:id/pay", status: 201, durationMs: 40, outcome: "succeeded", "order.id": id, "order.total": total, "order.carrier": carrier }),
      ...(i % 5 ? [line(at + MINUTE, { "task.kind": "courier.ship", "task.id": `r${i}`, outcome: "succeeded", durationMs: 90, "order.id": id })] : []),
      ...(i % 6 ? [] : [line(at, { method: "GET", "route.pattern": "/cart", status: 500, durationMs: 40, outcome: "failed" })]),
    ]),
    ...checkout.map(({ at, trace }) => line(at, { method: "POST", "route.pattern": "/v1/orders/:id/checkout", status: 200, durationMs: 80, outcome: "succeeded" }, trace)),
    ...Array.from({ length: 7 }, (_, i) => line(NOW - 3 * HOUR - i * 10 * MINUTE, { event: "news.joined", operation: "news.joined" })),
  ].join("\n"));
  await insert("spans", checkout.flatMap(({ at, trace, queries }) => Array.from({ length: queries }, (_, i) => JSON.stringify({ Timestamp: new Date(at).toISOString(), TraceId: trace, SpanId: `${trace}-${i}`, SpanName: "SELECT", SpanKind: "Client", ServiceName: "shop", Environment: env, Duration: 1_000_000, SpanAttributes: { "db.system.name": "postgresql", "db.query.text": "SELECT 1" } }))).join("\n"));
}

/** The file that `vigie upgrade` wrote, run as the app would. */
function read(code: string): AppJson {
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(code).replace(/import\s*{([^}]*)}\s*from "@vigiejs\/sdk";/, "const {$1} = sdk;").replace(/^export /gm, "");
  const { app, problems } = defined(() => void new Function("sdk", js)(sdk));
  expect(problems).toEqual([]);
  const checked = check.app(JSON.parse(JSON.stringify(app)));
  if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
  return checked.value;
}

const boardId = () => db.query<{ id: string }, []>("SELECT id FROM dashboards").get()!.id;
const figures = () => as(async () => Object.fromEntries(await Promise.all(tilesOf(dashboard(boardId())).map(async (tile) => [tile.title, (await draw(tile, period, by)).drawing] as const))));
type Row = { name: string; state: string; value: number | null; error: string | null };
async function checked(): Promise<Record<string, Row>> {
  await evaluateAlerts();
  return Object.fromEntries(db.query<Row, []>("SELECT name, state, value, error FROM alerts WHERE family = 'Shop'").all().map((row) => [row.name, row]));
}
const incidents = () => db.query("SELECT alert_id, started, ended FROM incidents WHERE alert_id IN (SELECT id FROM alerts WHERE family = 'Shop') ORDER BY alert_id").all();

describe.skipIf(!process.env.CLICKHOUSE_URL)("names of V1, once the definitions are in the app", () => {
  const was = { registry: { ...registry }, folder: config.definitionsDir };
  let before: { figures: Awaited<ReturnType<typeof figures>>; alerts: Record<string, Row>; incidents: unknown[] };
  let app: AppJson;
  let said: Awaited<ReturnType<typeof upgraded>>;

  beforeAll(async () => {
    await startAccounts();
    await migrate();
    await aDay();
    config.definitionsDir = new URL("../fixtures/definitions", import.meta.url).pathname;
    await loadExtensions();
    keep(DEFAULT_PROJECT, { manifest: collect([paid, shipped, shipping, signal("news.joined", { from: logs.where({ event: "news.joined" }) })]).manifest, places: {}, by: "Ada", note: "" });
    const tiles = Object.fromEntries(Object.entries(asks).map(([title, [look, ask]], i): [string, AskTile] => [`c${i}`, { id: `c${i}`, title, as: look, ask }]));
    as(() => saveDashboard({ title: "Shop", board: { sheet: Object.keys(tiles).map((id) => ({ id: `b${id}`, h: 272, node: id })), tiles } }, by));
    for (const [name, rule] of Object.entries(rules)) db.query("INSERT INTO alerts (id, project_id, name, family, rule, managed_in) VALUES (?, ?, ?, 'Shop', ?, 'app')").run(name.toLowerCase().replaceAll(" ", "-"), DEFAULT_PROJECT, name, JSON.stringify(rule));
    before = { figures: await figures(), alerts: await checked(), incidents: [] };
    before.incidents = incidents();
    said = await upgraded(config.definitionsDir, "shop");
    app = { ...read(said.code), project: undefined, jobs: { "courier.ship": { label: "Parcels" } }, routes: { "POST /orders/:id/pay": { label: "Orders paid" } } };
  }, 60_000);
  afterAll(() => { Object.assign(registry, was.registry); config.definitionsDir = was.folder; });

  test("before it, the alerts that should are firing", () => {
    expect(before.figures.Orders).toMatchObject({ is: "number", value: 60 });
    expect(before.figures.Newsletter).toMatchObject({ is: "number", value: 7 });
    expect(Object.fromEntries(Object.entries(before.alerts).map(([name, { state }]) => [name, state]))).toEqual({ "Many orders": "firing", "No order": "ok", "API burns": "firing", "Too many queries": "firing", "Nobody joins": "firing" });
    expect(before.alerts["Too many queries"]!.value).toBe(3);
    expect(before.incidents).toHaveLength(4);
  });

  test("vigie upgrade and vigie apply say what is carried over, once", async () => {
    expect(said.carried).toEqual(expect.arrayContaining(["api-available", "register-queries"]));
    const planned = await as(() => plan({ app }, env, by));
    expect(planned.problems).toEqual([]);
    const applied = as(() => apply({ app }, by));
    expect(applied.carried).toEqual(planned.carried!);
    expect(applied.left).toBeUndefined();
    expect(Object.fromEntries(applied.carried!.map(({ name, now }) => [name, now]))).toEqual({ "order.paid": "route:POST /orders/:id/pay", "order.shipped": "job:courier.ship", shipping: null, "news.joined": null, "objective api-available": "alert api-available", "rule register-queries": "alert register-queries" });
    expect(applied.carried!.find(({ name }) => name === "order.paid")).toMatchObject({ charts: ["Shop"], alerts: ["Many orders", "No order"] });
    expect((await as(() => plan({ app: { ...app, jobs: {} } }, env, by))).carried).toBeUndefined();
    // Whoever deletes the old folder, as `vigie upgrade` says to.
    registry.catalog = { ...registry.catalog, slos: [], rules: [] };
  });

  test("every chart shows the same figures, its past included, and no list offers the old names", async () => {
    expect(await figures()).toEqual(before.figures);
    const { metrics } = await as(() => metricsHere(period, by));
    expect(metrics.map(({ key }) => key).filter((key) => Object.hasOwn(oldOf(DEFAULT_PROJECT)!.signals, key))).toEqual([]);
    const held = await as(() => metricsHere({ ...period, keys: ["order.paid"] }, by));
    expect(held.metrics.find(({ key }) => key === "order.paid")!.fields.map(({ id }) => id)).toContain("total");
  });

  test("an alert that was firing goes on, in the same incident, at the same figure", async () => {
    // The objectives of V1 are kept for a minute.
    expect(await as(() => slos({ env }))).toBeArray();
    const after = await checked();
    for (const name of ["Many orders", "No order", "Nobody joins"]) expect(after[name]).toEqual(before.alerts[name]!);
    expect(after["Too many queries"]).toEqual(before.alerts["Too many queries"]!);
    expect(after["API burns"]!.state).toBe("firing");
    expect(after["API burns"]!.value).toBeCloseTo(before.alerts["API burns"]!.value!, 6);
    expect(incidents()).toEqual(before.incidents);
  });

  test("what the app says no more says so once, with its last figure, and is not good news", async () => {
    // Two hours after the new definitions, the last to join did so before them.
    db.query("UPDATE definitions SET at = ? WHERE app IS NOT NULL").run(NOW - 2 * HOUR);
    db.query("INSERT INTO definitions (project_id, version, at, by, note, app, manifest, places, owners) SELECT project_id, version + 1, ?, by, 'Again', app, manifest, places, owners FROM definitions ORDER BY version DESC LIMIT 1").run(NOW);
    const late = { ...period, from: NOW - HOUR };
    const chart = async (title: string) => (await as(() => draw(tilesOf(as(() => dashboard(boardId()))).find((tile) => tile.title === title)!, late, by))).drawing;
    expect(await chart("Newsletter")).toEqual({ is: "wrong", says: expect.stringMatching(/^No longer sent\. Last \d+ \w+ \d\d:\d\d UTC: 7$/) });
    expect(await chart("Orders")).toMatchObject({ is: "number", value: 12 });
    db.query("UPDATE alerts SET rule = ? WHERE id = 'nobody-joins'").run(JSON.stringify({ ...rules["Nobody joins"], window: "1h" }));
    const after = await checked();
    expect(after["Nobody joins"]).toMatchObject({ state: "firing", error: expect.stringMatching(/^No longer sent\. Last .* UTC: 6$/) });
    expect(after["Many orders"]!.error).toBeNull();
    // An objective that nothing took over: it is not at zero, which would close the incident.
    db.query("UPDATE alerts SET rule = ? WHERE id = 'api-burns'").run(JSON.stringify({ ...rules["API burns"], when: { source: "slo-burn", slo: "api-fast" } }));
    expect((await checked())["API burns"]).toMatchObject({ state: "firing", error: expect.stringMatching(/^Nothing is called "api-fast" any more\. Last: \d/) });
  });

  test("the names of V1 are kept when a hundred versions have come after them", () => {
    for (let i = 0; i < 105; i++) keep(DEFAULT_PROJECT, { app, places: {}, by: "CI", note: String(i) });
    expect(Object.keys(definitionsOf(DEFAULT_PROJECT).manifest.old!.signals)).toContain("order.paid");
  });
});

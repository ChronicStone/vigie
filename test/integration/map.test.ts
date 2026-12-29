import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mapAsked, mapWays, routeWay, thingWay } from "../../server/api/map-ways.ts";
import { trafficMap } from "../../server/api/map.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

/** A small shop, one minute apart: a web app that calls an API, a queue, two workers of which one stops, and a mail provider that refuses. */
const CH = process.env.CLICKHOUSE_URL;
const NOW = Date.now();
const MINUTE = 60_000;
const input = { env: "PRD", from: NOW - 60 * MINUTE, to: NOW };

type Span = { trace: string; id: string; parent?: string; at: number; ms: number; service: string; instance?: string; kind?: string; failed?: boolean; events?: { name: string; attributes: Record<string, string> }[]; attributes?: Record<string, string> };
const spans: object[] = [];
const logs: object[] = [];
const iso = (at: number) => new Date(at).toISOString();
const span = ({ trace, id, parent = "", at, ms, service, instance = "one", kind = "Internal", failed = false, events = [], attributes = {} }: Span) =>
  void spans.push({ Timestamp: iso(at), TraceId: trace, SpanId: id, ParentSpanId: parent, SpanName: id, SpanKind: kind, ServiceName: service, Environment: "PRD", ServiceVersion: at < NOW - 29.5 * MINUTE ? "v1" : "v2", InstanceId: instance, Duration: ms * 1e6, StatusCode: failed ? "Error" : "Ok", SpanAttributes: attributes, EventsTimestamp: events.map(() => iso(at)), EventsName: events.map(({ name }) => name), EventsAttributes: events.map((event) => event.attributes) });
const log = (at: number, service: string, instance: string, attributes: Record<string, string>, trace = "") => void logs.push({ Timestamp: iso(at), TraceId: trace, ServiceName: service, InstanceId: instance, ServiceVersion: at < NOW - 29.5 * MINUTE ? "v1" : "v2", Environment: "PRD", SeverityText: "info", LogAttributes: attributes });
const at = (path: string, name = "") => ({ "code.file.path": path, "code.function.name": name });

for (let minute = 59; minute > 0; minute--) {
  const t = NOW - minute * MINUTE;
  const trace = `t${minute}`;
  const latest = minute < 30;
  span({ trace, id: "web", at: t, ms: 90, service: "web", kind: "Client", attributes: { "server.address": "api" } });
  span({ trace, id: "api", parent: "web", at: t + 1, ms: 80, service: "api", kind: "Server", events: [{ name: "task.recorded", attributes: { "task.id": trace, "task.kind": "mail" } }], attributes: { "http.route": "/pay", "http.request.method": "POST" } });
  span({ trace, id: "checkout", parent: "api", at: t + 2, ms: 60, service: "api", attributes: at("src/checkout/checkout.controller.ts", "CheckoutController.pay") });
  for (let i = 0; i < (latest ? 6 : 1); i++) span({ trace, id: `sql${i}`, parent: "checkout", at: t + 4 + i, ms: 5, service: "api", kind: "Client", attributes: { ...at("src/cart/cart.service.ts"), "db.system": "postgresql", "db.query.text": 'SELECT "amount" FROM "price" WHERE "id" = $1', "server.address": "db" } });
  log(t, "api", "one", { method: "POST", "route.pattern": "/pay", status: "200", durationMs: "80", "userAgent.browser.name": "Chrome" });
  const worker = minute > 20 && minute % 2 ? "two" : "one";
  const refused = minute < 15;
  span({ trace: `j${minute}`, id: "job", at: t + 100, ms: 40, service: "worker", instance: worker, kind: "Consumer", failed: refused, attributes: { "task.kind": "mail", "task.id": trace } });
  span({ trace: `j${minute}`, id: "send", parent: "job", at: t + 110, ms: 30, service: "worker", instance: worker, kind: "Client", failed: refused, attributes: { "server.address": "api.mailer.example", "http.response.status_code": refused ? "429" : "200" } });
  log(t + 140, "worker", worker, { "task.kind": "mail", "task.id": trace, "task.key": `order:${minute}`, "task.waitMs": "50", durationMs: "40", outcome: refused ? "failed" : "succeeded", "taskOutcome.type": refused ? "RETRY" : "DONE" }, `j${minute}`);
}
// What the Nest and Adonis packages send: the module stands on the request itself, and no file is known.
for (let i = 0; i < 4; i++) {
  span({ trace: `n${i}`, id: "nest", at: NOW - 5 * MINUTE + i, ms: 20, service: "nest", kind: "Server", attributes: { "http.route": "/v1/things/:id", "http.request.method": "GET", "vigie.module": "stock-room" } });
  log(NOW - 5 * MINUTE + i, "nest", "one", { method: "GET", "route.pattern": "/v1/things/:id", status: "200", durationMs: "20" });
}
// The second worker took one more and was never heard of again.
log(NOW - 21 * MINUTE + 200, "worker", "two", { action: "task.started", workerId: "two", operation: "task:mail", "task.id": "kept", "task.key": "order:kept" });

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await insert("spans", spans.map((row) => JSON.stringify(row)).join("\n"));
  await insert("logs", logs.map((row) => JSON.stringify(row)).join("\n"));
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("the map", () => {
  test("ties the module that answers to the table it reads, and the queue to who works on it", async () => {
    const map = await trafficMap(input);
    const calls = Object.fromEntries(map.ribbons.map((one) => [`${one.from} > ${one.to}`, one.calls]));
    expect(calls).toMatchObject({ "module:api/checkout > table:postgresql/price": 30 + 29 * 6, "module:api/checkout > queue:mail": 59, "queue:mail > worker:worker/one": 39, "queue:mail > worker:worker/two": 20 });
    expect(map.places.filter(({ kind }) => kind === "table").map(({ name, in: store }) => [name, store])).toEqual([["price", "database:postgresql"]]);
    // How long it takes is read for the whole of it, and two halves are never added.
    expect(map.places.find(({ id }) => id === "service:api")).toMatchObject({ p95: 80, machines: 1 });
    expect(map.places.find(({ id }) => id === "database:postgresql")!.p95).toBeCloseTo(5, 0);
    // The host "api" is the service that answers there, not a provider.
    expect(map.places.filter(({ kind }) => kind === "provider").map(({ name }) => name)).toEqual(["Mailer"]);
    expect(map.through).toEqual([{ queue: "queue:mail", to: "provider:api.mailer.example", calls: 59 }]);
    expect(map.routes.filter(({ service }) => service === "api")).toMatchObject([{ module: "module:api/checkout", service: "api", method: "POST", route: "/pay", calls: 59, failed: 0 }]);
  });

  test("takes the module a package wrote on the request, not a word of the address", async () => {
    const { routes, places } = await trafficMap(input);
    expect(routes.find(({ service }) => service === "nest")).toMatchObject({ module: "module:nest/stock-room", route: "/v1/things/:id", calls: 4 });
    expect(places.find(({ id }) => id === "module:nest/stock-room")?.name).toBe("Stock room");
  });

  test("says what is wrong and since when", async () => {
    const { places } = await trafficMap(input);
    const wrong = Object.fromEntries(places.filter(({ trouble }) => trouble).map(({ name, trouble }) => [name, [trouble!.says, Math.round((NOW - trouble!.at) / MINUTE)]]));
    expect(wrong.two).toEqual(["Silent", 21]);
    expect(wrong.Mailer).toEqual(["Refuses", expect.any(Number)]);
    expect(wrong.Mailer![1]).toBeWithin(13, 16);
    expect(wrong.one).toBeUndefined();
  });

  test("a worker that went quiet before the period is still on the map while it holds work", async () => {
    const { places } = await trafficMap({ ...input, from: NOW - 10 * MINUTE });
    expect(places.find(({ name }) => name === "two")).toMatchObject({ kind: "worker", trouble: { says: "Silent" } });
  });

  test("a day without a call is an empty map", async () => {
    expect(await trafficMap({ env: "NONE", from: input.from, to: NOW })).toMatchObject({ places: [], ribbons: [], routes: [] });
  });

  test("lists what is asked of a table and of a provider", async () => {
    expect(await mapAsked({ ...input, callee: "postgresql", table: "price" })).toMatchObject([{ name: 'SELECT "amount" FROM "price" WHERE "id" = $1', calls: 204, failed: 0, p95: 5, took: 1020 }]);
    expect(await mapAsked({ ...input, callee: "postgresql", table: "cart" })).toEqual([]);
    expect(await mapAsked({ ...input, callee: "api.mailer.example" })).toMatchObject([{ calls: 59, failed: 14 }]);
  });

  test("follows a route, and one order up to where it is held", async () => {
    const way = (await routeWay({ ...input, service: "api", method: "POST", route: "/pay" }))!;
    expect(way.runs).toBe(50);
    expect(way.stops.map(({ id }) => id)).toEqual(["service:web", "service:api", "class:api/checkout/CheckoutController", "table:postgresql/price"]);
    const order = (await thingWay({ ...input, thing: "order:5" }))!;
    expect(order.stops.map(({ name }) => name)).toEqual(["mail", "worker", "Mailer"]);
    expect(order.trouble).toMatchObject({ in: "queue:mail" });
    expect(await thingWay({ ...input, thing: "order:none" })).toBeNull();
    expect((await mapWays(input)).routes[0]).toMatchObject({ service: "api", method: "POST", route: "/pay" });
  });
});

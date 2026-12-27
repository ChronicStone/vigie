import { expect, test } from "bun:test";
import { join } from "node:path";
import { check } from "../../server/contract/check.ts";
import { collect, describe } from "../../server/builder/collect.ts";
import { action, calls, dashboard, entity, field, flow, metric, monitor, named, plugin, probe, project, requests, signal, sql } from "../../server/builder/index.ts";
import * as shop from "../support/shop.ts";

const { late, offTrack, paid, refusals, shipping } = shop;
const written = (...exports: unknown[]) => collect(exports).manifest;

test("the compiler refuses the mistakes that V1 answered with a zero", async () => {
  const compiler = Bun.spawn([join(import.meta.dir, "../../node_modules/.bin/tsrs"), "--noEmit", "-p", join(import.meta.dir, "../types/tsconfig.json")], { stdout: "pipe" });
  expect(await new Response(compiler.stdout).text()).toBe("");
  expect(await compiler.exited).toBe(0);
});

test("a definitions file becomes data the server accepts", () => {
  const { manifest, code, problems } = collect(Object.values(shop));
  expect(problems).toEqual([]);
  expect(check.manifest(manifest)).toEqual({ ok: true, value: manifest });
  expect(Object.keys(manifest.signals).sort()).toEqual(["order.paid", "order.shipped", "parcel.collected"]);
  expect([...code.keys()]).toEqual(["actions/ship-again/run"]);
  expect(manifest.flows.shipping).toEqual({
    by: "order",
    start: { from: "order.paid" },
    steps: [
      { name: "shipped", on: { from: "order.shipped" }, within: "15m" },
      { name: "collected", on: { from: "parcel.collected", where: [{ status: "collected" }] }, within: { by: "carrier", default: "48h", is: { norpost: "96h" } } },
    ],
  });
  expect(manifest.monitors["orders-not-shipped"]).toEqual({ watch: { from: "shipping", where: [{ state: ["stuck", "failed"] }], measure: "count", by: ["carrier"] }, when: { above: 5, within: "1d" }, notify: ["logistics"] });
  expect(manifest.actions["ship-again"]).toMatchObject({ needs: "tasks:act", does: { code: true }, with: { order: { kind: "id", attribute: "order.id" } }, ask: { carrier: { kind: "choice", values: ["parcelo", "norpost"] } } });
  expect(manifest.dashboards.orders!.show.slice(1, 2)).toEqual([{ flow: "shipping" }]);
});

test("what is used comes along without being exported", () => {
  expect(monitor("slow", requests.p95("duration"), { above: "1.5s" }).when).toEqual({ above: 1500, within: "5m" });
  expect(() => monitor("many", requests.count(), { above: "2s" })).toThrow('The monitor "many" counts, and "2s" is a time. Write a number.');
  const { signals, flows, probes } = written(monitor("shop-down", probe("shop", { url: "https://shop.example" }).where({ up: false }).count(), { above: 1 }), late);
  expect(Object.keys(signals)).toEqual(["probe:shop", "order.paid", "order.shipped", "parcel.collected"]);
  expect(Object.keys(flows)).toEqual(["shipping"]);
  expect(probes).toEqual({ shop: { url: "https://shop.example", every: "1m" } });
});

test("filters add up, and never change the signal they came from", () => {
  const vip = paid.where({ plan: "vip" }).where({ total: { above: 100 } });
  expect(describe(vip.count()).query).toEqual({ from: "order.paid", where: [{ plan: "vip" }, { total: { above: 100 } }], measure: "count" });
  expect(describe(paid.count()).query).not.toHaveProperty("where");
});

test("SQL keeps its values apart, and pieces of SQL join up", () => {
  const nasty = "x'; DROP TABLE logs --";
  const slow = calls.where((f) => sql`${f.host} = ${nasty} AND (${sql`${f.duration} > ${800}`})`).count();
  expect(describe(slow).query).toMatchObject({ where: [{ $sql: { texts: ["", " = ", " AND (", " > ", ")"], holes: [{ field: "host" }, { value: nasty }, { field: "duration" }, { value: 800 }] } }] });
  const { query, signals } = describe(refusals);
  expect(query).toMatchObject({ $sql: { holes: [{ from: "order.shipped" }, { from: "order.paid" }] } });
  expect(Object.keys(signals)).toEqual(["order.shipped", "order.paid"]);
});

test("a plugin's ids carry its name, wherever they are used", () => {
  const api = signal("call", { from: calls.where({ host: "api.parcelo.example" }), fields: { operation: field.text("courier.operation") } });
  const courier = plugin("courier", {
    define: [api, monitor("refusing", api.share({ status: { atLeast: 500 } }), { above: 5, within: "10m" }), dashboard("calls", [api.p95("duration").by("operation").over()])],
    names: { "api.parcelo.example": "Parcelo", shop: "from the plugin" },
    redact: { patterns: [/\d{16}/g] },
  });
  const { manifest, problems } = collect([project("shop", { plugins: [courier], names: { shop: "The shop" }, notify: { pager: { webhook: "PAGER_URL" } } })]);
  expect(problems).toEqual([]);
  expect(check.manifest(manifest).ok).toBe(true);
  expect(Object.keys(manifest.signals)).toEqual(["courier/call"]);
  expect(manifest.monitors["courier/refusing"]!.watch.from).toBe("courier/call");
  expect(manifest.project).toMatchObject({ names: { "api.parcelo.example": "Parcelo", shop: "The shop" }, redact: { patterns: [{ source: "\\d{16}", flags: "g" }] }, notify: { pager: { webhook: "PAGER_URL" } } });
});

test("two things with one id are a mistake, one thing met twice is not", () => {
  expect(collect([late, late, [late]]).problems).toEqual([]);
  expect(collect([dashboard("orders", [paid.count()]), dashboard("orders", [shipping])]).problems).toEqual([{ at: 'dashboard "orders"', says: "Two different definitions have this id.", fix: "Rename one of them." }]);
  // One metric, read with and without its attributes.
  const depth = metric("queue.depth", { queue: field.text("queue") });
  const both = collect([dashboard("queues", [depth.max("value").by("queue"), metric("queue.depth").max("value")])]);
  expect(both.problems).toEqual([]);
  expect(Object.keys(both.manifest.signals["metric:queue.depth"]!.fields)).toEqual(["queue"]);
});

test("an action can stand alone", () => {
  const { actions } = written(action("warm-cache", { needs: "tasks:act", post: "https://api.shop.example/cache" }));
  expect(actions["warm-cache"]).toEqual({ does: { post: "https://api.shop.example/cache" }, needs: "tasks:act" });
});

test("V1's loader passes over the new definitions instead of misreading them", () => {
  for (const definition of [late, shop.default, shop.shipAgain, offTrack, requests]) expect(definition).not.toHaveProperty("kind");
});

test("a flow of jobs finds a thing by the key of its runs, whether its ids say so or not", () => {
  const steps = { paid: { on: named.job("pay") }, sent: { on: named.job("send"), within: "1h", optional: true } } as const;
  const order = entity("order", { ids: ["order.id", { in: "task.key", as: "order:*" }] });
  expect(collect([order, flow("filled", { by: order, steps })]).manifest.flows).toEqual({
    filled: { by: "key", start: { from: "tasks", where: [{ kind: "pay" }, { outcome: "succeeded" }, { key: { startsWith: "order:" } }] }, steps: [{ name: "sent", on: { from: "tasks", where: [{ kind: "send" }] }, within: "1h", optional: true }], jobs: { entity: "order", first: { name: "paid" } } },
  });
  // The thing it follows comes along, and its key is one of its ids.
  const { entities, flows } = collect([flow("returned", { by: entity("parcel", { ids: ["parcelId"] }), steps })]).manifest;
  expect([entities.parcel!.ids, flows.returned!.jobs!.entity, flows.returned!.start.where!.at(-1)]).toEqual([["parcelId", { in: "task.key", as: "parcel:*" }], "parcel", { key: { startsWith: "parcel:" } }]);
  expect(() => flow("x", { by: order, steps: { paid: steps.paid } })).toThrow("needs two steps");
});

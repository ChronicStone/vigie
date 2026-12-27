/** What the picker offers, and that each of its keys is a question: told by an app, collected by Vigie, and named by people. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type AskJson, type Thing, type ToldByJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { catalog, name } from "../../server/api/catalog.ts";
import { type Actor } from "../../server/api/http.ts";
import { boundsOf } from "../../server/definitions/show.ts";
import { keep } from "../../server/definitions/store.ts";
import { hear, toldIn } from "../../server/definitions/told.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { handleIngest } from "../../server/ingest/routes.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { call } from "../../server/mcp/gate.ts";
import { type Tool } from "../../server/mcp/tool.ts";
import { describeTool } from "../../server/mcp/tools/describe.ts";
import { queryTool } from "../../server/mcp/tools/query.ts";
import { answer } from "../../server/query/index.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { app } from "../support/app.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const now = Date.now();
const by: Actor = { id: "ada", name: "Ada", through: "app", access: localAccess() };
const kv = (of: Record<string, unknown>) => Object.entries(of).filter(([, value]) => value !== undefined).map(([key, value]) => ({ key, value: typeof value === "number" ? { doubleValue: value } : { stringValue: String(value) } }));
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => handleIngest(new Request(`http://127.0.0.1:4318${path}`, { method: "POST", body: JSON.stringify(body), headers })) as Promise<Response>;
const as = <T>(run: () => T) => reading({ project: HERE.project, environments: null, people: "shown" }, run);
const ask = async (question: AskJson) => {
  const told = await as(() => answer(question, boundsOf(DEFAULT_PROJECT, { env: "DEV", from: now - 60 * MINUTE, to: now + MINUTE }, by)));
  if (told.state !== "measured") return told.state === "failed" ? told.problem.says : told.because;
  return told.data.shape === "one" ? told.data.value : told.data.shape === "groups" ? Object.fromEntries(told.data.groups.map(({ by, value }) => [Object.values(by).join(" "), value])) : told.data;
};
const listed = (wanted = {}) => as(() => catalog("DEV", wanted));
const one = async (key: string) => (await listed({ keys: [key] })).things[0];
const fieldsOf = (thing: Thing | undefined) => thing?.fields.map(({ id }) => id);

const told: ToldByJson = {
  service: "shop-api", release: "v1",
  around: { plan: { kind: "choice", values: ["free", "team"], words: { team: "Team plan" } } },
  definitions: [
    { is: "event", id: "checkout.paid", label: "Orders paid", good: "up", about: { id: "checkout", owner: "Payments" }, fields: { total: { kind: "money", unit: "EUR" }, method: { kind: "choice", values: ["card", "transfer"], words: { card: "Card" } }, tipped: { kind: "money", values: ["EUR", "USD"] }, buyer: { personal: true, was: "client" } } },
    { is: "span", id: "checkout.charge", about: { id: "checkout" }, fields: { bank: { kind: "ms" } } },
    { is: "counter", id: "carts.opened", fields: { page: {} } },
    { is: "counter", id: "orders.weight", fields: { weight: { kind: "count", unit: "kg" }, boxes: { kind: "count" }, page: {} } },
    { is: "gauge", id: "stock", fields: { left: { kind: "count" }, share: { kind: "percent" } } },
    { is: "histogram", id: "search", fields: { took: { kind: "ms" } } },
  ],
};

describe.skipIf(!CH)("the metrics one can draw", () => {
  beforeAll(async () => {
    await startAccounts();
    await migrate();
    expect((await post("/v1/definitions", told)).status).toBe(200);
    keep(DEFAULT_PROJECT, {
      app: app({
        jobs: { "orders.pack": { label: "Parcels packed", icon: "queue", fields: { weight: { kind: "count", unit: "g" } } } },
        routes: { "orders.pay": { label: "Payments", fields: { shop: {} } } },
        flows: { order: { label: "Orders", steps: [{ name: "paid", on: { key: "event:checkout.paid" } }, { name: "packed", on: { key: "job:orders.pack" } }] }, buying: { follow: "visit", steps: [{ name: "cart", on: { key: "page:/cart" } }] } },
        comments: { "events/checkout.paid": { description: "The bank said yes.", fields: { total: "With taxes." } }, "events/checkout.charge": { description: "Time at the bank." } },
        project: { id: "default", names: { "api.bank.example": "Bank" } },
      }), places: { "jobs/orders.pack": "vigie.ts:12" }, by: "Ada", note: "",
    });
    const event = (ago: number, operation: string, more: object = {}) => ({ time: now - ago * MINUTE, service: "shop-api", environment: "DEV", operation, ...(operation.startsWith("checkout.") && { "vigie.is": "event" }), ...more });
    expect((await post("/v1/events", [
      event(5, "checkout.paid", { total: 40, "total.currency": "EUR", method: "card", tipped: 2, "tipped.currency": "EUR", client: "ada" }), event(4, "checkout.paid", { total: 60, "total.currency": "EUR", method: "transfer", tipped: 3, "tipped.currency": "USD", buyer: "bea" }),
      event(4, "checkout.charge", { durationMs: 900, outcome: "succeeded", bank: 700 }), event(3, "checkout.charge", { durationMs: 1100, outcome: "failed", bank: 1000 }),
      event(3, "nobody.said", {}),
      event(9, "GET /cart", { method: "GET", "route.pattern": "/cart", status: 200, durationMs: 30, plan: "free" }),
      event(8, "POST /pay", { method: "POST", "route.pattern": "/orders/:id/pay", "route.name": "orders.pay", status: 500, durationMs: 90, plan: "team", "route.params.shop": "lyon" }),
      event(7, "orders.pack", { "task.kind": "orders.pack", "task.id": "1", durationMs: 50, outcome: "succeeded", "task.payload.weight": 1200, plan: "team" }),
      event(7, "SendMail", { "task.kind": "SendMail", "task.id": "2", durationMs: 50, outcome: "failed" }),
      event(6, "page.viewed", { "route.pattern": "/cart", "page.view": "a", "vitals.lcp": 1800, "page.clicks": [{ name: "Pay now", at: 3000 }, { name: "Remove", at: 5000 }, { name: "Pay now", at: 9000 }] }),
    ])).status).toBe(200);
    const nano = (ago: number) => `${now - ago * MINUTE}000000`;
    const span = { traceId: "a".repeat(32), spanId: "b".repeat(16), name: "GET", kind: 3, startTimeUnixNano: nano(3), endTimeUnixNano: `${now - 3 * MINUTE + 250}000000`, attributes: kv({ "server.address": "api.bank.example", "http.response.status_code": 200 }) };
    const resource = { attributes: kv({ "service.name": "shop-api", "deployment.environment.name": "DEV" }) };
    accept("traces", { resourceSpans: [{ resource, scopeSpans: [{ spans: [span] }] }] });
    const point = (value: number, attributes = {}) => ({ timeUnixNano: nano(2), startTimeUnixNano: nano(3), asDouble: value, attributes: kv(attributes) });
    const sum = (metric: string, points: object[], unit = "") => ({ name: metric, unit, sum: { aggregationTemporality: 1, isMonotonic: true, dataPoints: points } });
    accept("metrics", { resourceMetrics: [{ resource, scopeMetrics: [{ metrics: [
      sum("carts.opened", [point(3, { page: "/" }), point(4, { page: "/new" })]), sum("orders.weight.weight", [point(12, { page: "/" })], "kg"), sum("orders.weight.boxes", [point(2, { page: "/" })]),
      { name: "stock.left", gauge: { dataPoints: [point(7)] } }, { name: "stock.share", unit: "%", gauge: { dataPoints: [point(70)] } },
      { name: "search.took", unit: "ms", histogram: { aggregationTemporality: 1, dataPoints: [{ ...point(0), count: 2, sum: 30, min: 10, max: 20, bucketCounts: [0, 2, 0], explicitBounds: [5, 25] }] } },
      { name: "process.memory.usage", unit: "By", gauge: { dataPoints: [point(5e8)] } },
    ] }] }] });
    await flushAll();
  }, 60_000);
  afterAll(async () => { for (const table of ["definitions", "told", "told_around", "thing_words", "thing_values"]) db.query(`DELETE FROM ${table}`).run(); if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

  test("yours first, then what Vigie collects, then each route, job, page and call that was heard, once", async () => {
    const { things, groups, total, more } = await listed();
    const keys = things.map(({ key }) => key);
    expect(keys.slice(0, 10).toSorted()).toEqual(["counter:carts.opened", "counter:orders.weight", "event:checkout.paid", "flow:buying", "flow:order", "gauge:stock", "histogram:search", "job:orders.pack", "route:orders.pay", "span:checkout.charge"]);
    expect(keys.slice(10, 19)).toEqual(["all:requests", "all:jobs", "all:calls", "all:queries", "all:logs", "all:models", "all:pages", "all:visits", "all:clicks"]);
    // The route has the name the app gave it, and its address is not one more.
    expect(keys.slice(19).toSorted()).toEqual(["call:api.bank.example", "click:Pay now", "click:Remove", "event:nobody.said", "gauge:process.memory.usage", "job:SendMail", "page:/cart", "route:GET /cart"]);
    expect({ total, more, groups: groups.reduce((sum, { count }) => sum + count, 0) }).toEqual({ total: keys.length, more: false, groups: keys.length });
  });

  test("each has its words: what the code says, then what is above it, then its name", async () => {
    expect(await one("event:checkout.paid")).toMatchObject({ label: "Orders paid", description: "The bank said yes.", good: "up", owner: "Payments", icon: "message", group: { id: "checkout", label: "Checkout" }, from: "yours", said: { label: "code", description: "comment" } });
    expect((await one("event:checkout.paid"))!.fields.slice(0, 2)).toMatchObject([{ id: "total", label: "Total", description: "With taxes.", kind: "money", unit: "EUR", use: "sum" }, { id: "method", use: "split", values: [{ id: "card", label: "Card", shade: 1 }, { id: "transfer", label: "Transfer", shade: 2 }] }]);
    expect(await one("span:checkout.charge")).toMatchObject({ label: "Checkout charge", description: "Time at the bank." });
    expect(await one("job:orders.pack")).toMatchObject({ label: "Parcels packed", icon: "queue", at: "vigie.ts:12" });
    expect(await one("job:SendMail")).toMatchObject({ label: "SendMail", from: "vigie", said: { label: "name", description: null } });
    expect(await one("call:api.bank.example")).toMatchObject({ label: "Bank" });
    expect(await one("gauge:process.memory.usage")).toMatchObject({ label: "process.memory.usage", fields: [{ id: "value", kind: "bytes" }, { id: "service" }] });
    // What the contexts say is on all that Vigie records.
    expect(fieldsOf(await one("all:requests"))).toContain("plan");
    expect(fieldsOf(await one("job:orders.pack"))).toEqual(["weight", "duration", "outcome", "waited", "attempt", "reason", "service", "release", "user", "plan"]);
    expect(fieldsOf(await one("flow:order"))).toEqual(["step", "state", "waited", "duration"]);
    expect(fieldsOf(await one("flow:buying"))).toEqual(["reached", "duration", "arrived", "from", "campaign", "source", "medium", "country", "device", "browser", "system", "language", "service", "release"]);
  });

  test("a key is what a question is on, and its fields are the names in it", async () => {
    expect(await ask({ from: "event:checkout.paid", measure: "count" })).toBe(2);
    expect(await ask({ from: "event:checkout.paid", measure: { sum: "total" }, by: ["method"] })).toEqual({ card: 40, transfer: 60 });
    // The name it had before is the same field.
    expect(await ask({ from: "event:checkout.paid", measure: { uniq: "buyer" } })).toBe(2);
    expect(await ask({ from: "span:checkout.charge", measure: { avg: "duration" } })).toBe(1000);
    expect(await ask({ from: "span:checkout.charge", measure: { max: "bank" }, where: [{ outcome: "failed" }] })).toBe(1000);
    expect(await ask({ from: "all:requests", measure: "count", by: ["plan"] })).toEqual({ free: 1, team: 1 });
    // An address and a menu hold texts.
    expect(await ask({ from: "all:requests", measure: "count", where: [{ status: "500" }] })).toBe(1);
    expect(await ask({ from: "route:orders.pay", measure: { p50: "duration" }, by: ["shop"] })).toEqual({ lyon: 90 });
    expect(await ask({ from: "route:GET /cart", measure: "count" })).toBe(1);
    expect(await ask({ from: "job:orders.pack", measure: { sum: "weight" } })).toBe(1200);
    expect(await ask({ from: "all:jobs", measure: "count", by: ["job"] })).toEqual({ "orders.pack": 1, SendMail: 1 });
    expect(await ask({ from: "call:api.bank.example", measure: { avg: "duration" } })).toBe(250);
    expect(await ask({ from: "page:/cart", measure: { avg: "lcp" } })).toBe(1800);
    expect(await ask({ from: "all:clicks", measure: "count", by: ["name"] })).toEqual({ "Pay now": 2, Remove: 1 });
    expect(await ask({ from: "click:Pay now", measure: "count", where: [{ page: "/cart" }] })).toBe(2);
    expect(await ask({ from: "all:queries", measure: "count" })).toBe(0);
    expect(await ask({ from: "event:nobody.said", measure: "count" })).toBe(1);
  });

  test("a metric is asked as it was given: how many, how much, and never the sum of a level", async () => {
    expect(await ask({ from: "counter:carts.opened", measure: "count" })).toBe(7);
    expect(await ask({ from: "counter:carts.opened", measure: "count", by: ["page"] })).toEqual({ "/": 3, "/new": 4 });
    expect(await ask({ from: "counter:orders.weight", measure: { sum: "weight" } })).toBe(12);
    expect(await ask({ from: "counter:orders.weight", measure: { sum: "boxes" } })).toBe(2);
    expect(await ask({ from: "gauge:stock", measure: { avg: "left" } })).toBe(7);
    expect(await ask({ from: "gauge:stock", measure: { max: "share" } })).toBe(70);
    expect(await ask({ from: "gauge:stock", measure: "count" })).toStartWith("This is a level");
    expect(await ask({ from: "gauge:stock", measure: { sum: "share" } })).toContain("Adding two readings means nothing");
    expect(await ask({ from: "histogram:search", measure: { avg: "took" } })).toBe(15);
    expect(await ask({ from: "gauge:process.memory.usage", measure: { avg: "value" } })).toBe(5e8);
  });

  test("an agent reads the same words, and asks with the same names", async () => {
    const run = async (tool: Tool, args: object) => JSON.parse((await as(() => call(tool, { environment: "PRD", ...args }, by))).text) as { data: unknown; vigie: { notes?: string[] } };
    expect((await run(describeTool as Tool, { words: "parcels" })).data).toEqual([expect.stringContaining('job:orders.pack "Parcels packed"')]);
    expect(((await run(describeTool as Tool, {})).data as { metrics: unknown }).metrics).toMatchObject({ "event:checkout.paid": "Orders paid", "job:orders.pack": "Parcels packed" });
    expect((await run(describeTool as Tool, { table: "event:checkout.paid" })).data).toContain('method "Method" choice One of card "Card", transfer "Transfer"');
    accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "shop-api" }) }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${now - MINUTE}000000`, body: { stringValue: "checkout.paid" }, attributes: kv({ operation: "checkout.paid", method: "transfer", total: 5 }) }] }] }] }, { ...HERE, environment: "PRD" });
    await flushAll();
    expect(JSON.stringify((await run(queryTool as Tool, { query: { from: "event:checkout.paid", measure: "count", by: ["method"] } })).data)).toContain("transfer");
    // A letter wrong is not "none".
    expect((await run(queryTool as Tool, { query: { from: "event:checkout.payd", measure: "count" } })).vigie.notes).toEqual([expect.stringContaining('Did you mean "event:checkout.paid"?')]);
  });

  test("two currencies are never added up", async () => {
    expect(await ask({ from: "event:checkout.paid", measure: { sum: "tipped" } })).toContain("comes in several currencies");
    expect(await ask({ from: "event:checkout.paid", measure: { sum: "tipped" }, by: ["tipped.currency"] })).toEqual({ EUR: 2, USD: 3 });
    expect(await ask({ from: "event:checkout.paid", measure: { sum: "tipped" }, where: [{ "tipped.currency": "USD" }] })).toBe(3);
  });

  test("it is found by any word, its name first, and under its heading", async () => {
    expect((await listed({ q: "paid" })).things.map(({ key }) => key)).toEqual(["event:checkout.paid", "flow:order"]);
    expect((await listed({ q: "pay card" })).things.map(({ key }) => key)).toEqual(["event:checkout.paid"]);
    expect(await listed({ is: ["job"], limit: 1 })).toMatchObject({ things: [{ key: "job:orders.pack" }], total: 2, more: true, groups: [{ id: "job", label: "Jobs", count: 2 }] });
    expect((await listed({ group: "checkout" })).total).toBe(2);
    expect((await listed({ keys: ["all:requests", "gone:x", "event:checkout.paid"] })).things.map(({ key }) => key)).toEqual(["all:requests", "event:checkout.paid"]);
  });

  test("a person names what the code does not, for everybody, and gives the word back", async () => {
    expect(await as(() => name("DEV", { key: "job:SendMail", label: "Mails sent", description: "Every one of them." }, by))).toMatchObject({ label: "Mails sent", description: "Every one of them.", said: { label: "screen", description: "screen" } });
    expect((await listed({ q: "mails" })).total).toBe(1);
    await expect(as(() => name("DEV", { key: "event:checkout.paid", label: "Mine" }, by))).rejects.toThrow("is written in the code");
    await expect(as(() => name("DEV", { key: "all:requests", label: "Mine" }, by))).rejects.toThrow("Vigie names these itself");
    await expect(as(() => name("DEV", { key: "job:Gone", label: "Mine" }, by))).rejects.toThrow('Nothing here is "job:Gone"');
    expect(await as(() => name("DEV", { key: "job:SendMail", label: "", description: "" }, by))).toMatchObject({ label: "SendMail", description: null });
  });

  test("a value keeps its colour when another one comes before it", async () => {
    const [paid] = told.definitions;
    await post("/v1/definitions", { ...told, definitions: [{ ...paid, fields: { ...paid!.fields, method: { kind: "choice", values: ["paypal", "transfer", "card"] } } }] });
    expect((await one("event:checkout.paid"))!.fields.find(({ id }) => id === "method")!.values!.map(({ id, shade }) => [id, shade])).toEqual([["paypal", 3], ["transfer", 2], ["card", 1]]);
  });

  test("a page declares nothing, and what is wrong is said by its place", async () => {
    const page = await post("/v1/definitions", told, { origin: "http://localhost:3000" });
    expect([page.status, await page.json()]).toEqual([403, { error: expect.stringContaining("A page declares nothing") }]);
    const wrong = await post("/v1/definitions", { service: "a", definitions: [{ is: "event", id: "x", fields: { total: { kind: "euros" } } }] });
    expect([wrong.status, await wrong.json()]).toEqual([422, { error: expect.stringMatching(/definitions\[0\]\.fields\.total\.kind: "euros" is not one of them/) }]);
  });

  test("whoever may not read an environment learns nothing of it", async () => {
    await expect(reading({ project: HERE.project, environments: new Set(["STG"]) }, () => catalog("DEV"))).rejects.toThrow("You may not read this environment.");
  });

  test("10,000 of them are listed in under 100 ms", async () => {
    const definitions = Array.from({ length: 6_000 }, (_, i) => ({ is: "event" as const, id: `part${i % 40}.thing${i}`, description: `What happens when the part ${i % 40} does ${i}.`, about: { id: `part${i % 40}` }, fields: { total: { kind: "money" as const, unit: "EUR" }, kind: { kind: "choice" as const, values: ["a", "b", "c"] }, code: {} } }));
    for (let i = 0; i < 6_000; i += 2_000) expect(hear(DEFAULT_PROJECT, { service: "big", definitions: definitions.slice(i, i + 2_000) })).toBe(0);
    await insert("logs", Array.from({ length: 4_000 }, (_, i) => JSON.stringify({ Timestamp: new Date(now - (i % 50) * MINUTE).toISOString(), ServiceName: "big", Environment: "BIG", LogAttributes: { method: "GET", "route.pattern": `/a/${i}`, status: "200" } })).join("\n"));
    const list = (wanted = {}) => as(() => catalog("BIG", wanted));
    const timed = async (run: () => Promise<{ total: number }>) => { const from = performance.now(); const { total } = await run(); return [total, performance.now() - from] as const; };
    // The first one waits for the store and reads all that was told.
    const [total, first] = await timed(() => list());
    expect(total).toBeGreaterThan(10_000);
    const times = [];
    for (const wanted of [{}, { q: "part 7 thing" }, { q: "a/39" }, { limit: 1_000 }, { is: ["route"] }, { keys: ["event:part3.thing3", "route:GET /a/9"] }]) times.push((await timed(() => list(wanted)))[1]);
    // Somebody names one: the list is made again.
    await as(() => name("BIG", { key: "event:part3.thing3", label: "Three" }, by));
    times.push((await timed(() => list({ q: "three" })))[1]);
    console.log(`10,000 things: the first time ${Math.round(first)} ms, then ${times.map((ms) => Math.round(ms)).join(", ")} ms`);
    expect(Math.max(...times)).toBeLessThan(100);
    expect(toldIn(DEFAULT_PROJECT).events.length).toBeGreaterThan(6_000);
  }, 30_000);
});

import { expect, test } from "bun:test";
import { z } from "zod";
import { call, cents, choice, click, count, event, address, field, job, metric, money, ms, page, route, seconds, text, defineAction, defineAlert, defineEntity, defineError, defineEvent, defineFlow, defineJob, defineProject, defineRoute, defineScreen, link, vigie } from "../../sdk/index.ts";
import { type AlertJson } from "../../sdk/json/index.ts";
import { defined } from "../support/defined.ts";

class SendInvoice {
  constructor(readonly payload: { orderId: string; total: number }) {}
  async execute() {}
}
class OrdersController {
  pay() {}
}
/** What one alert becomes. */
const alertOf = (write: () => unknown): AlertJson => {
  const { app, problems } = defined(() => void write());
  expect(problems).toEqual([]);
  return Object.values(app.alerts)[0]!;
};

test("what is written down is live, whether it is exported or not, and becomes plain data", () => {
  const { app, code, problems } = defined(() => {
    vigie.context({ plan: choice(["free", "team"]), customerId: text() });
    const { paid } = vigie.events("checkout", { paid: event({ order: z.string(), total: cents("EUR"), took: seconds().optional() }, { label: "Orders paid", good: "up" }) }, { icon: "provider", owner: "Payments" });
    defineEvent(paid, { title: ({ order }) => `Order ${order}`, columns: ({ total, user }) => ({ Total: total, Who: user }), notify: "sales" });
    defineJob(SendInvoice, { owner: "Billing", within: "30s", every: "1d", fields: { total: money("EUR") }, title: ({ payload }) => `Invoice of ${payload.orderId}`, columns: ({ total }) => ({ Total: total }) });
    defineRoute([OrdersController, "pay"], { within: "400ms" });
    defineError("card_*", { why: "The bank said no.", fix: ({ error }) => `Ask for another card: ${error.message}`, issue: false });
  });
  expect(problems).toEqual([]);
  expect(code.size).toBe(0);
  expect(app).toEqual({
    format: 1,
    around: { plan: { kind: "choice", values: ["free", "team"] }, customerId: { kind: "text" } },
    events: {
      "checkout.paid": {
        is: "event", id: "checkout.paid", label: "Orders paid", good: "up", icon: "provider", owner: "Payments", about: { id: "checkout", icon: "provider", owner: "Payments" },
        fields: { order: { kind: "text" }, total: { kind: "money", unit: "EUR" }, took: { kind: "ms" } },
        title: ["Order ", { ref: "order" }], columns: { Total: { ref: "total" }, Who: { ref: "user.id" } }, notify: ["sales"],
      },
    },
    jobs: { SendInvoice: { owner: "Billing", within: "30s", clock: { every: "1d" }, fields: { total: { kind: "money", unit: "EUR" } }, title: ["Invoice of ", { ref: "task.payload.orderId" }], columns: { Total: { ref: "total" } } } },
    routes: { "OrdersController.pay": { within: "400ms" } },
    errors: { "card_*": { why: ["The bank said no."], fix: ["Ask for another card: ", { ref: "error.message" }], problem: false } },
    entities: {}, actions: {}, alerts: {}, flows: {}, screens: {}, components: {}, comments: {},
  });
});

test("the title of a job without a payload says what the job is about", () => {
  const { app, problems } = defined(() => void defineJob(SendInvoice, { title: ({ subject, key }) => `Invoice of ${subject} (${key})` }));
  expect(problems).toEqual([]);
  expect(app.jobs.SendInvoice!.title).toEqual(["Invoice of ", { ref: "task.subject.id" }, " (", { ref: "task.key" }, ")"]);
});

test("an alert is worked out: which thing, which measure, and a limit in the units of Vigie", () => {
  const { paid } = defined(() => {}) && vigie.events("alerts-test", { paid: event({ total: cents("EUR"), wait: seconds(), method: text() }) });
  expect(alertOf(() => defineAlert("a", { on: "requests", p95: "duration", above: "2s", over: "10m", by: "route" }))).toEqual({ on: { key: "all:requests" }, measure: { p95: "duration" }, by: ["route"], when: { above: 2000 }, over: "10m" });
  expect(alertOf(() => defineAlert("b", { on: paid, sum: "total", above: 500_000 }))).toMatchObject({ on: { key: "event:alerts-test.paid" }, measure: { sum: "total" }, when: { above: 5000 }, over: "5m" });
  expect(alertOf(() => defineAlert("c", { on: paid, max: "wait", above: 30 })).when).toEqual({ above: 30_000 });
  expect(alertOf(() => defineAlert("d", { on: paid, max: "wait", above: "30s" })).when).toEqual({ above: 30_000 });
  expect(alertOf(() => defineAlert("e", { on: SendInvoice, share: { outcome: "failed" }, above: "25%", atLeast: 20 }))).toMatchObject({ on: { key: "job:SendInvoice" }, measure: { share: { outcome: "failed" } }, when: { above: 25 }, atLeast: 20 });
  expect(alertOf(() => defineAlert("f", { on: paid, where: { total: { above: 10_000 }, method: ["card", "wallet"] }, unique: "method", below: 1 }))).toMatchObject({ where: { total: { above: 100 }, method: ["card", "wallet"] }, measure: { uniq: "method" }, when: { below: 1 } });
  expect(alertOf(() => defineAlert("g", { on: paid, avg: "total", above: "15%", than: "last release" })).when).toEqual({ above: 15, than: "last release" });
  expect(alertOf(() => defineAlert("h", { on: paid, avg: "total", above: "15%", than: { method: "card" } })).when).toEqual({ above: 15, than: { others: { method: "card" } } });
  expect(alertOf(() => defineAlert("i", { on: call("api.paynest.example"), above: "usual" }))).toMatchObject({ on: { key: "call:api.paynest.example" }, measure: "count", when: { above: "usual" } });
});

test("an alert on a metric reads its amount in the unit of its limit", () => {
  const heap = metric("process.memory.usage");
  expect(alertOf(() => defineAlert("a", { on: heap, max: "value", above: "410MiB", for: "10m" }))).toEqual({ on: { key: "metric:process.memory.usage" }, measure: { max: "size" }, when: { above: 410 }, over: "5m", for: "10m" });
  expect(alertOf(() => defineAlert("b", { on: heap, max: "value", above: "1GB" })).when).toEqual({ above: 953.674316 });
  expect(alertOf(() => defineAlert("c", { on: metric("nodejs.eventloop.delay.p99"), avg: "value", above: "0.2s", by: "@host" }))).toMatchObject({ measure: { avg: "time" }, by: ["@host"], when: { above: 200 } });
  expect(alertOf(() => defineAlert("d", { on: metric("process.cpu.utilization"), max: "value", above: "80%" }))).toMatchObject({ measure: { max: "percent" }, when: { above: 80 } });
  // In the unit it is sent in, or against itself.
  expect(alertOf(() => defineAlert("e", { on: heap, where: { "@pool": "main" }, max: "value", above: 5 }))).toMatchObject({ measure: { max: "value" }, where: { "@pool": "main" }, when: { above: 5 } });
  expect(alertOf(() => defineAlert("f", { on: heap, max: "value", above: "20%", than: "yesterday" }))).toMatchObject({ measure: { max: "value" }, when: { above: 20, than: "yesterday" } });
  expect(alertOf(() => defineAlert("g", { on: heap, max: "value", dividedBy: { on: metric("heap.limit"), max: "value" }, above: "80%" }))).toMatchObject({ measure: { max: "value" }, percent: true, when: { above: 80 } });
});

test("an alert says how jobs wait, what is stuck, and when it is quiet", () => {
  expect(alertOf(() => defineAlert("a", { on: SendInvoice, waiting: "oldest", above: "15m", for: "2m" }))).toEqual({ on: { key: "all:queues", only: { job: "SendInvoice" } }, measure: { max: "oldest" }, when: { above: 900_000 }, over: "5m", for: "2m" });
  expect(alertOf(() => defineAlert("b", { on: "jobs", waiting: "count", by: "job", above: 500 }))).toEqual({ on: { key: "all:queues" }, by: ["job"], measure: { max: "waiting" }, when: { above: 500 }, over: "5m" });
  const quiet = { from: "22:00", to: "07:00", timezone: "Europe/Paris" };
  expect(alertOf(() => defineAlert("c", { on: route("orders.pay"), below: 1, over: "1h", quiet }))).toMatchObject({ when: { below: 1 }, quiet });
  expect(alertOf(() => defineAlert("d", { on: address("https://shop.example"), quiet }))).toMatchObject({ measure: "count", quiet });
  expect(alertOf(() => defineAlert("e", { on: defineFlow("waits-test", { steps: { paid: route("orders.pay") } }), where: { transition: "stuck" }, over: "10m", above: 0 }))).toMatchObject({ on: { key: "flow:waits-test" }, where: { transition: "stuck" }, measure: "count", when: { above: 0 }, over: "10m" });
});

test("an alert that says two things is refused, and never half read", () => {
  const says = (options: object) => defined(() => void defineAlert("x", options as never)).problems.map(({ says }) => says);
  expect(says({ on: "requests", above: 5, below: 1 })).toEqual(["This alert has two limits: `above` and `below`."]);
  expect(says({ on: "requests", keep: 99, above: 5 })).toEqual(["This alert has two limits: `above` and `keep`."]);
  expect(says({ on: "jobs", waiting: "oldest", p95: "duration", above: 5 })[0]).toContain("something else beside it");
  expect(says({ on: "requests", waiting: "oldest", above: 5 })).toEqual(["Only a job waits."]);
  expect(says({ on: "jobs", waiting: "count" })).toEqual(["This alert has no limit."]);
});

test("a step is done by any of several things, and what ends a flow stands beside its steps", () => {
  const { card, transfer, cancelled } = vigie.events("ends-test", { card: event({ order: text() }), transfer: event({ order: text(), bank: text() }), cancelled: event({ order: text(), who: choice(["us", "them"]) }) });
  const { app, problems } = defined(() => void defineFlow("ends-test", {
    steps: { paid: { on: [card, transfer], id: ({ order }) => order }, invoiced: SendInvoice },
    ends: [{ on: cancelled, as: "Cancelled", id: ({ order }) => order, where: { who: "them" } }, { on: SendInvoice, as: "Refused", where: { outcome: "failed" } }],
  }));
  expect(problems).toEqual([]);
  expect(app.flows["ends-test"]).toEqual({
    steps: [{ name: "paid", on: { key: "event:ends-test.card" }, id: [{ ref: "order" }], or: [{ on: { key: "event:ends-test.transfer" }, id: [{ ref: "order" }] }] }, { name: "invoiced", on: { key: "job:SendInvoice" } }],
    ends: [{ on: { key: "event:ends-test.cancelled" }, as: "Cancelled", id: [{ ref: "order" }], where: { who: "them" } }, { on: { key: "job:SendInvoice" }, as: "Refused", where: { outcome: "failed" } }],
  });
  expect(defined(() => void defineFlow("none", { steps: { paid: { on: [] } } } as never)).problems[0]).toMatchObject({ says: 'Nothing does the step "paid".' });
});

test("an alert is also an objective, a limit inside each request, and a check of an address", () => {
  expect(alertOf(() => defineAlert("a", { on: route("orders.pay"), keep: 99.5, over: "30d" }))).toEqual({ on: { key: "route:orders.pay" }, measure: { share: { outcome: "succeeded" } }, when: { keep: 99.5 }, over: "30d" });
  expect(alertOf(() => defineAlert("b", { on: "requests", share: { duration: { below: "300ms" } }, keep: "99%" }))).toEqual({ on: { key: "all:requests" }, measure: { share: { duration: { below: 300 } } }, when: { keep: 99 }, over: "30d" });
  expect(alertOf(() => defineAlert("c", { on: "queries", per: "request", above: 50, by: "route" }))).toEqual({ on: { key: "all:queries" }, measure: "count", per: "request", by: ["route"], when: { above: 50 }, over: "5m" });
  expect(alertOf(() => defineAlert("d", { on: address("https://shop.example", { status: 200 }), notify: "ops" }))).toEqual({ notify: ["ops"], on: { key: "address:https://shop.example", check: { every: "1m", status: 200 } }, measure: "count", where: { outcome: "failed" }, when: { above: 1 }, over: "180000ms" });
  expect(alertOf(() => defineAlert("e", { on: address("https://shop.example"), p95: "duration", above: "2s" }))).toMatchObject({ measure: { p95: "duration" }, when: { above: 2000 } });
  expect(defined(() => void defineAlert("f", { on: "requests" } as never)).problems[0]).toMatchObject({ at: "alerts/f", says: "This alert has no limit." });
});

test("an alert on two metrics: one divided by the other, or less the other", () => {
  const { paid, back } = defined(() => {}) && vigie.events("two-test", { paid: event({ total: cents("EUR"), method: text() }), back: event({ total: cents("EUR"), method: text() }) });
  expect(alertOf(() => defineAlert("a", { on: back, dividedBy: { on: paid }, above: "5%", over: "1d" }))).toEqual({ on: { key: "event:two-test.back" }, measure: "count", dividedBy: { on: { key: "event:two-test.paid" }, measure: "count" }, percent: true, when: { above: 5 }, over: "1d" });
  expect(alertOf(() => defineAlert("b", { on: paid, sum: "total", where: { method: "card" }, minus: { on: back, sum: "total", where: { total: { above: 1000 } } }, below: 50_000, by: "method" }))).toMatchObject({ where: { method: "card" }, by: ["method"], minus: { on: { key: "event:two-test.back" }, measure: { sum: "total" }, where: { total: { above: 10 } } }, when: { below: 500 } });
  // Euros for each order are euros, and euros of euros are a plain number.
  expect(alertOf(() => defineAlert("c", { on: paid, sum: "total", dividedBy: { on: paid }, below: 2000 })).when).toEqual({ below: 20 });
  expect(alertOf(() => defineAlert("d", { on: back, sum: "total", dividedBy: { on: paid, sum: "total" }, above: 0.2 })).when).toEqual({ above: 0.2 });
  // More than yesterday is a share of yesterday, not of the second one.
  expect(alertOf(() => defineAlert("e", { on: back, dividedBy: { on: paid }, above: "15%", than: "yesterday" }))).not.toHaveProperty("percent");
  const wrong = (write: () => unknown) => defined(() => void write()).problems.map(({ says }) => says);
  expect(wrong(() => defineAlert("f", { on: "jobs", dividedBy: { on: "requests" }, keep: 99 }))).toEqual(["A metric from two others takes a limit."]);
  expect(wrong(() => defineAlert("g", { on: "queries", dividedBy: { on: "requests" }, per: "request", above: 3 }))).toEqual(["A metric from two others takes a limit."]);
});

test("a limit on a field of a job is in the unit that job gives it", () => {
  const alert = alertOf(() => {
    const invoice = defineJob(SendInvoice, { fields: { total: cents("EUR") } });
    defineAlert("a", { on: invoice, sum: "total", above: 1000 });
  });
  expect(alert).toMatchObject({ on: { key: "job:SendInvoice" }, when: { above: 10 } });
});

test("a flow points at what Vigie sees by itself, by the key of the thing", () => {
  const { app, problems } = defined(() => {
    const order = defineEntity("order", { label: "Orders" });
    const flow = defineFlow("shipping", { follow: order, label: "Orders", steps: {
      paid: { on: route("orders.pay"), id: ({ params }) => params.id, where: { duration: { above: "2s" } } },
      said: { on: job("order.paid"), id: ({ payload }) => `order-${payload.order.id}`, within: "1m" },
      billed: SendInvoice,
      back: { on: route("carriers.webhook"), id: ({ body }) => body.orderId, optional: true, label: "Delivered" },
    } });
    const buying = defineFlow("buying", { follow: "visit", within: "1h", steps: { sees: page("/products/:slug"), asks: click("Pay now", { page: "/cart" }), either: click(["Pay now", "Payer"]), mark: click({ testId: "pay" }), later: job("receipts.email") } });
    defineAlert("stuck", { on: flow, where: { state: "stuck" }, above: 0, by: "step" });
    defineAlert("fewer", { on: buying, share: { reached: "asks" }, below: "2%", over: "1d" });
  });
  expect(problems).toEqual([]);
  expect(app.flows.shipping).toEqual({ label: "Orders", follow: { entity: "order" }, steps: [
    { name: "paid", on: { key: "route:orders.pay" }, id: [{ ref: "route.params.id" }], where: { duration: { above: 2000 } } },
    { name: "said", on: { key: "job:order.paid" }, id: ["order-", { ref: "task.payload.order.id" }], within: "1m" },
    { name: "billed", on: { key: "job:SendInvoice" } },
    { name: "back", on: { key: "route:carriers.webhook" }, id: [{ ref: "route.body.orderId" }], optional: true, label: "Delivered" },
  ] });
  expect(app.flows.buying).toEqual({ follow: "visit", within: "1h", steps: [
    { name: "sees", on: { key: "page:/products/:slug" } },
    { name: "asks", on: { key: "click:Pay now", only: { page: "/cart" } } },
    { name: "either", on: { key: "all:clicks", only: { name: ["Pay now", "Payer"] } } },
    { name: "mark", on: { key: "all:clicks", only: { testId: "pay" } } },
    { name: "later", on: { key: "job:receipts.email" } },
  ] });
  expect(app.alerts.stuck!.on).toEqual({ key: "flow:shipping" });
  expect(app.alerts.fewer).toMatchObject({ on: { key: "flow:buying" }, measure: { share: { reached: "asks" } }, when: { below: 2 } });
});

test("a thing, a button and a screen", async () => {
  const pressed: unknown[] = [];
  const { app, code, problems } = defined(() => {
    const order = defineEntity("shopOrder", { of: { id: text(), total: money("EUR"), email: field(text(), { personal: true }) }, title: ({ id }) => `Order ${id}`, columns: ({ total }) => ({ Total: total }), link: ({ id }) => `https://admin.example/${id}`, load: async () => ({}) });
    const refund = defineAction("refund", { label: "Refund", permission: "tasks:act", confirm: "The money goes back.", input: { order: text(), amount: cents("EUR"), why: text().optional() }, handler: ({ input, actor }) => { pressed.push([input, actor]); return "Done."; } });
    defineJob(SendInvoice, { actions: ({ payload }) => [refund.button({ order: payload.orderId, amount: 4250 })], show: (parts, { payload }) => [order.card(payload.orderId), [parts.tries, parts.logs], link("Bank", "https://bank.example"), ...parts] });
    defineScreen("sidebar", (menu) => [menu.home, { Shop: [order] }, ...menu]);
    defineProject("shop", { names: { "api.paynest.example": "Paynest" }, redact: { patterns: [/iban/i] }, notify: { sales: { slack: "SLACK_SALES" } } });
  });
  expect(problems).toEqual([]);
  expect(app.entities.shopOrder).toEqual({
    title: ["Order ", { ref: "id" }], columns: { Total: { ref: "total" } }, link: ["https://admin.example/", { ref: "id" }], load: { code: true },
    ids: ["shopOrder.id", "shopOrderId", "shop_order_id", { in: "task.key", as: "shopOrder:*" }],
    fields: { id: { kind: "text" }, total: { kind: "money", unit: "EUR" }, email: { kind: "text", personal: true } },
  });
  expect(app.actions.refund).toEqual({ label: "Refund", needs: "tasks:act", confirm: "The money goes back.", does: { code: true }, input: { order: { kind: "text" }, amount: { kind: "money", unit: "EUR" }, why: { kind: "text" } }, optional: ["why"] });
  expect(app.jobs.SendInvoice).toEqual({
    actions: [{ action: "refund", with: { order: { ref: "task.payload.orderId" }, amount: { value: 42.5 } } }],
    show: [{ entity: "shopOrder", id: [{ ref: "task.payload.orderId" }] }, { row: [{ built: "tries" }, { built: "logs" }] }, { link: "Bank", to: ["https://bank.example"] }, { rest: [] }],
  });
  expect(app.screens.sidebar).toEqual([{ built: "home" }, { group: "Shop", items: [{ entity: "shopOrder" }] }, { rest: [] }]);
  expect(app.project).toEqual({ id: "shop", names: { "api.paynest.example": "Paynest" }, redact: { patterns: [{ source: "iban", flags: "i" }] }, notify: { sales: { slack: "SLACK_SALES" } } });
  expect([...code.keys()]).toEqual(["entities/shopOrder/load", "actions/refund/run"]);
  // A person writes euros, and your code has its cents, as your schemas say.
  const actor = { id: "ada", name: "Ada" };
  expect(await code.get("actions/refund/run")!({ order: "o_1", amount: 42.5 }, { actor, environment: "PRD" })).toBe("Done.");
  expect(pressed).toEqual([[{ order: "o_1", amount: 4250, why: undefined }, actor]]);
  await expect(code.get("actions/refund/run")!({ order: "o_1", amount: "much" }, { actor })).rejects.toThrow("amount: An amount, not");
});

test("a schema of yours says its words, and what you say for Vigie wins", () => {
  const { app } = defined(() => void vigie.events("search", { done: event({
    engine: field(z.enum(["new", "old"]).describe("Which one answered."), { label: "Engine", values: { new: "New engine" } }),
    found: count("products"),
    first: field(ms(), { good: "down" }),
    email: field(z.email(), { personal: true }),
    at: z.date(),
  }) }));
  expect(app.events["search.done"]!.fields).toEqual({
    engine: { kind: "choice", values: ["new", "old"], description: "Which one answered.", label: "Engine", words: { new: "New engine" } },
    found: { kind: "count", unit: "products" }, first: { kind: "ms", good: "down" }, email: { kind: "text", personal: true }, at: {},
  });
});

test("a mistake is said, at the thing it is in, and the others are still read", () => {
  const { app, problems } = defined(() => {
    defineJob(undefined as never, {});
    defineJob("a", { show: (parts) => [(parts as unknown as Record<string, never>).nothing!] });
    defineAlert("late", { on: "jobs", p95: "waited", above: "soon" as never });
    defineError("Twice", { why: "One." });
    defineError("Twice", { why: "Two." });
    defineRoute("fine", { owner: "Shop" });
  });
  expect(problems.map(({ at, says }) => `${at}: ${says}`)).toEqual([
    "jobs/?: This points at nothing.",
    'jobs/a: The run screen has no block "nothing".',
    'alerts/late: "soon" is not a limit.',
    "errors/Twice: Two different definitions have this name.",
  ]);
  expect(app.routes.fine).toEqual({ owner: "Shop" });
});

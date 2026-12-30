import { expect, test } from "bun:test";
import { type AlertRule, defineProcess, step } from "../../sdk/v1.ts";
import { alertAsCode, alertFile, fileOf, isWritten, probeAsCode, processAsCode, ruleAsCode, sloAsCode, type Stays, thingsAsCode, type Written } from "../../server/definitions/as-code.ts";
import { upgraded } from "../../cli/commands/upgrade.ts";
import { readCode as read } from "../support/read-code.ts";

const written = (one: Written | Stays): Written => { if (!isWritten(one)) throw new Error(one.why); return one; };
/** What an alert says, once written as code and read again. */
const again = (rule: AlertRule) => read(fileOf([{ all: [written(alertAsCode({ id: "it", name: "It", rule }))] }])).alerts.it;
const why = (rule: Partial<AlertRule> & Pick<AlertRule, "when">) => { const one = alertAsCode({ id: "it", name: "It", rule: { above: 1, window: "5m", ...rule } }); return isWritten(one) ? one.code : one.why; };

test("an alert made on a page and written as code watches the same thing", () => {
  expect(again({ when: { source: "question", ask: { from: "requests", measure: { p95: "duration" }, where: [{ route: "/v1/orders", status: { atLeast: 500 } }], by: ["service"] }, atLeast: 20 }, above: 900, window: "600s", notify: ["#shop"], unit: "ms" }))
    .toEqual({ label: "It", on: { key: "route:/v1/orders" }, where: { status: { above: 499 } }, measure: { p95: "duration" }, by: ["service"], when: { above: 900 }, over: "10m", atLeast: 20, notify: ["#shop"] });
  expect(again({ when: { source: "budget", keep: 99.5, ask: { from: "tasks", measure: { share: { outcome: "succeeded" } } } }, above: 100, window: "2592000s" })).toEqual({ label: "It", on: { key: "all:jobs" }, measure: { share: { outcome: "succeeded" } }, when: { keep: 99.5 }, over: "30d" });
  expect(again({ when: { source: "question", ask: { from: "statements", per: "request", measure: "count", where: [{ text: { contains: "audit" }, kind: "a" }] } }, above: 9, window: "1h" })).toMatchObject({ on: { key: "all:queries" }, where: { text: { contains: "audit" }, job: "a" }, per: "request", when: { above: 9 } });
  expect(again({ when: { source: "question", ask: { from: "route:orders.pay", measure: { uniq: "user" } } }, below: 3, window: "1h" })).toMatchObject({ on: { key: "route:orders.pay" }, measure: { uniq: "user" }, when: { below: 3 } });
});

test("an alert on two metrics is written with both", () => {
  const failed = { from: "tasks", where: [{ outcome: "failed" }], measure: "count" } as const;
  expect(again({ when: { source: "question", ask: { ...failed, dividedBy: { from: "requests", where: [{ route: "/v1/orders" }], measure: "count" }, percent: true } }, above: 5, window: "1h", unit: "%" }))
    .toEqual({ label: "It", on: { key: "all:jobs" }, where: { outcome: "failed" }, measure: "count", dividedBy: { on: { key: "route:/v1/orders" }, measure: "count" }, percent: true, when: { above: 5 }, over: "1h" });
  expect(again({ when: { source: "question", ask: { ...failed, minus: { from: "tasks", measure: "count" } } }, below: 0, window: "1h" })).toMatchObject({ minus: { on: { key: "all:jobs" }, measure: "count" }, when: { below: 0 } });
  expect(again({ when: { source: "question", ask: { from: "metric:pool.used", measure: { max: "value" }, dividedBy: { from: "metric:pool.size", measure: { max: "value" } }, percent: true } }, above: 80, window: "5m", unit: "%" })).toMatchObject({ on: { key: "metric:pool.used" }, dividedBy: { on: { key: "metric:pool.size" }, measure: { max: "value" } }, percent: true });
});

test("the alerts of version 1 look at the same thing", () => {
  expect(again({ when: { source: "task-failure-rate", kind: "mail.send", minFailures: 3 }, above: 5, window: "15m" })).toMatchObject({ on: { key: "job:mail.send" }, measure: { share: { outcome: "failed" } }, atLeast: 3, when: { above: 5 }, over: "15m" });
  expect(again({ when: { source: "request-error-rate", method: "POST", route: "/v1/orders" }, above: 5, window: "15m" })).toMatchObject({ on: { key: "route:POST /v1/orders" }, measure: { share: { status: { above: 499 } } } });
  expect(again({ when: { source: "absence", taskKind: "mail.send" }, below: 1, window: "30m" })).toMatchObject({ on: { key: "job:mail.send" }, measure: "count", when: { below: 1 } });
  expect(again({ when: { source: "route-p95", route: "/v1/orders", minRequests: 50 }, sigma: 3, window: "10m" })).toMatchObject({ measure: { p95: "duration" }, when: { above: "usual" }, atLeast: 50 });
  expect(again({ when: { source: "log-count", where: {}, level: "error" }, above: 10, window: "5m" })).toMatchObject({ on: { key: "all:logs" }, measure: "count", where: { level: ["error", "fatal"] } });
  expect(read(fileOf([{ all: [written(alertAsCode({ id: "it", name: "It", rule: { when: { source: "late", clock: { at: "04:30", timezone: "Europe/Paris", on: ["mon", "fri"] }, runs: { from: "tasks", where: [{ kind: "nightly" }] } }, window: "1h", notify: "#shop" } }))] }])).jobs).toEqual({ nightly: { clock: { at: "04:30", timezone: "Europe/Paris", on: ["mon", "fri"] }, notify: ["#shop"] } });
});

test("how long an alert waits and when it is quiet are said in code too", () => {
  const quiet = { from: "22:00", to: "07:00" };
  expect(again({ when: { source: "absence", taskKind: "x" }, below: 1, window: "5m", for: "120s", quiet })).toMatchObject({ on: { key: "job:x" }, for: "2m", quiet });
  expect(again({ when: { source: "address", url: "https://shop.example/", monitor: "it" }, above: 2, window: "1m", quiet })).toMatchObject({ on: { key: "address:https://shop.example/" }, quiet });
});

test("a metric, a queue and what is stuck come back as they were said", () => {
  const same = (ask: object, limit: object = { above: 5 }) => again({ when: { source: "question", ask } as never, window: "5m", ...limit });
  expect(same({ from: "metric:heap", where: [{ "@pool": "main" }], measure: { max: "size" }, by: ["@host"] }, { above: 410, unit: "MB" })).toMatchObject({ on: { key: "metric:heap" }, where: { "@pool": "main" }, measure: { max: "size" }, by: ["@host"], when: { above: 410 } });
  expect(same({ from: "metric:loop", measure: { max: "time" } }, { above: 200, unit: "ms" })).toMatchObject({ measure: { max: "time" }, when: { above: 200 } });
  expect(same({ from: "metric:busy", measure: { avg: "percent" } }, { above: 80, unit: "%" })).toMatchObject({ measure: { avg: "percent" }, when: { above: 80 } });
  expect(again({ when: { source: "metric", name: "db.connections", agg: "max" }, above: 5, window: "5m" })).toMatchObject({ on: { key: "metric:db.connections" }, measure: { max: "value" } });
  expect(same({ from: "all:queues", where: [{ job: "Ship" }], measure: { max: "oldest" } }, { above: 900_000, unit: "ms" })).toMatchObject({ on: { key: "all:queues", only: { job: "Ship" } }, measure: { max: "oldest" }, when: { above: 900_000 } });
  expect(same({ from: "all:queues", by: ["job"], measure: { max: "waiting" } })).toMatchObject({ on: { key: "all:queues" }, by: ["job"], measure: { max: "waiting" } });
  expect(written(alertAsCode({ id: "it", name: "It", rule: { when: { source: "question", ask: { from: "flow:order", where: [{ state: "stuck" }], measure: "count" } }, above: 0, window: "5m" } })).code).toContain('on: order, where: { state: "stuck" }, above: 0');
  expect(why({ when: { source: "question", ask: { from: "all:queues", measure: { max: "held" } } } })).toContain("something else of its queue");
});

test("an address and its alert are one", () => {
  const app = read(fileOf([{ all: [written(alertAsCode({ id: "address-shop", name: "Shop does not answer", rule: { when: { source: "address", monitor: "shop", url: "https://shop.example/", every: 5, good: { status: 200, within: 2500 } }, above: 10, window: "1m", notify: "#shop" } }))] }]));
  expect(app.alerts).toEqual({ shop: { label: "Shop does not answer", notify: ["#shop"], on: { key: "address:https://shop.example/", check: { every: "5m", status: 200, within: "2500ms" } }, measure: "count", where: { outcome: "failed" }, when: { above: 1 }, over: "900000ms" } });
});

test("what cannot be said the same way is left where it is, with the reason", () => {
  expect(why({ when: { source: "sql", sql: "SELECT 1" } })).toContain("SQL");
  expect(why({ when: { source: "new-error" } })).toContain("Issues");
  expect(why({ when: { source: "metric", name: "db.connections", agg: "latest" } })).toContain("read now");
  expect(why({ when: { source: "log-count", where: {}, search: "timeout" } })).toContain("words");
  expect(why({ when: { source: "log-count", where: { reason: "RATE_LIMITED" } } })).toContain("not named");
  expect(why({ when: { source: "question", ask: { from: "requests", measure: "count", by: ["@tenant"] } } })).toContain('"tenant"');
  expect(ruleAsCode({ id: "ai", name: "AI", entry: { route: "/a" }, aiCalls: true, atMost: 1 })).toMatchObject({ why: expect.stringContaining("agent") });
  const total = "SELECT sum(Requests) AS v FROM req_1m WHERE Environment = $__env AND Route = '/a'";
  const slo = (good: string) => sloAsCode({ id: "a", name: "A", objective: 99, total, good: `SELECT sumIf(Requests, StatusClass < 500) AS v FROM req_1m WHERE Environment = $__env${good}` });
  expect(read(fileOf([{ all: [written(slo(" AND Route = '/a'"))] }])).alerts.a).toEqual({ label: "A", on: { key: "route:/a" }, measure: { share: { status: { below: 500 } } }, when: { keep: 99 }, over: "30d" });
  expect(isWritten(slo(""))).toBe(false);
});

test("two definitions never take one name, nor the name of what they use", () => {
  const process = (id: string) => defineProcess({ id, title: id, subject: "job", keyPrefix: "job:", steps: [step.task("a", { label: "A" }), step.task("b", { label: "B" })] });
  const all = [process("a-b"), process("a.b"), process("vigie")];
  const code = fileOf([{ all: thingsAsCode(all) }, { all: all.map((one) => written(processAsCode(one, all))) }]);
  expect(Object.keys(read(code).flows)).toEqual(["a-b", "a.b", "vigie"]);
});

test("a folder of the first version is written, and nothing is wrong in them", async () => {
  const { code, written: count, done, stays, failed } = await upgraded(new URL("../fixtures/definitions", import.meta.url).pathname, "comptoir-lune");
  const app = read(code);
  expect(failed).toEqual([]);
  expect(Object.keys(app.alerts).length + Object.keys(app.flows).length + Object.keys(app.entities).length + Object.keys(app.logs ?? {}).length + 1).toBe(count);
  expect(app.alerts["payments-fail"]).toBeDefined();
  expect(app.alerts.shop!.on).toEqual({ key: "address:https://shop.comptoir-lune.example", check: { every: "1m", status: 200, body: "Add to cart", within: "5s", certificate: 14 } });
  expect(app.project!.redact!.paths).toEqual(["parcelo/webhooks", "receipt-links"]);
  expect(done).toContain("monitors/acme.ts");
  expect(stays.every(({ why }) => why.length > 0)).toBe(true);
});

test("a process of version 1 is the same steps once it is a flow", () => {
  const orders = defineProcess({ id: "orders", title: "Order", subject: "order", keyPrefix: "order:", sla: "2d", steps: [step.task("pay", { label: "Paid", expectWithin: "30m" }), step.parallel([step.task("mail", { label: "E-mail", optional: true }), step.task("ship", { label: "Label at Parcelo", expectWithin: "15m" })]), step.task("tax", { label: "Paid", expectWithin: "1d" })] });
  const app = read(fileOf([{ all: thingsAsCode([orders]) }, { all: [written(processAsCode(orders))] }]));
  expect(app.entities.order!.ids).toContainEqual({ in: "task.key", as: "order:*" });
  expect(app.flows.orders).toEqual({ label: "Order", follow: { entity: "order" }, within: "2d", steps: [
    { name: "paid", on: { key: "job:pay" }, within: "30m" },
    { name: "email", on: { key: "job:mail" }, label: "E-mail", optional: true },
    { name: "labelAtParcelo", on: { key: "job:ship" }, label: "Label at Parcelo", within: "15m", beside: true },
    { name: "paid2", on: { key: "job:tax" }, label: "Paid", within: "1d" },
  ] });
  const other = defineProcess({ ...orders, keyPrefix: "FR-" });
  expect(read(fileOf([{ all: thingsAsCode([other]) }])).entities.order!.ids).toEqual([{ in: "task.key", as: "FR-*" }]);
  expect(processAsCode({ ...orders, aliases: [{ subjectType: "parcel", table: "parcels", aliasColumn: "id", subjectColumn: "order_id" }] })).toMatchObject({ why: expect.stringContaining("its own") });
  expect(processAsCode({ ...orders, id: "returns", keyPrefix: "return:" }, [orders])).toMatchObject({ why: expect.stringContaining("Name two entities") });
});

test("the page and the agents show an alert as a file that can be kept", () => {
  expect(alertFile({ id: "checkout-fails", name: "Checkout fails", rule: { when: { source: "question", ask: { from: "event:checkout.paid", measure: "count" } }, below: 1, window: "1h" } })).toEqual({
    code: `import { defineAlert } from "@vigiejs/sdk";\nimport { checkout } from "./events.ts";\n\ndefineAlert("checkout-fails", { label: "Checkout fails", on: checkout.paid, below: 1, over: "1h" });`,
  });
  expect(probeAsCode({ id: "shop", name: "Shop", url: "https://a.example" }).code).toBe(`defineAlert("shop", { label: "Shop does not answer", on: address("https://a.example") });`);
  expect(alertFile({ id: "a", name: "A", rule: { when: { source: "log-count", where: {}, search: "refused" }, above: 1, window: "5m" } })).toEqual({ why: expect.stringContaining("words") });
});

test("what somebody typed in an alert is never run by the code that is written from it", () => {
  const when = { source: "question", ask: { from: "requests", measure: "count" } } as const;
  for (const end of ["\n", "\r", "\u2028", "\u2029"]) {
    const typed = `09:00${end}ran();${end}//`;
    for (const more of [{}, { quiet: { from: typed, to: typed } }, { for: typed }, { window: typed }, { notify: typed }]) {
      const made = written(alertAsCode({ id: "a", name: typed, rule: { when, window: "5m", above: 3, ...more } as never }));
      let [ran, alerts] = [0, 0];
      const code = fileOf([{ title: typed, all: [made] }], "// By vigie").replace(/^import .*$/m, "");
      new Function("defineAlert", "ran", code)(() => void alerts++, () => void ran++);
      expect([ran, alerts]).toEqual([0, 1]);
    }
  }
});

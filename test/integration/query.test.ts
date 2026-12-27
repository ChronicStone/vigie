import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { describe as asJson } from "../../server/builder/collect.ts";
import { calls, entity, field, flow, logs, metric, named, requests, signal, sql as writtenBy, statements, tasks, type Question } from "../../server/builder/index.ts";
import { type DataOf } from "../../server/builder/query.ts";
import { type Answer, type Groups, type MonitorJson } from "../../sdk/json/index.ts";
import { answer, watch, type Bounds } from "../../server/query/index.ts";
import { collected, held, late, offTrack, paid, promise, refusals, shipped, shipping } from "../support/shop.ts";
import { aDayOfOrders, collect, pay, refuse, ship } from "../support/shop-events.ts";
import { ago, Store, type Happened } from "../support/store.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Yesterday at 12:00. Not a date written here: the store forgets what is old. */
const NOON = Math.floor(Date.now() / DAY) * DAY - DAY / 2;

/** SQL with a table's full name in it, which no value can be. */
const qualified = (texts: TemplateStringsArray, database: string) => writtenBy([texts[0]! + database + texts[1]!] as unknown as TemplateStringsArray);

/** Questions about one store, asked the way the server asks them. */
class Shop {
  constructor(readonly store: Store) {}
  static async after(events: readonly Happened[], now?: number) {
    const shop = new Shop(await Store.open(now));
    if (events.length) await shop.store.logs(events);
    return shop;
  }
  [Symbol.asyncDispose] = () => this.store[Symbol.asyncDispose]();

  bounds = (more: Partial<Bounds> = {}): Bounds => ({ vocabulary: { signals: {}, flows: {} }, environment: "PRD", time: { from: this.store.now - 30 * DAY, to: this.store.now, now: this.store.now }, reads: "everything", sees: { people: "shown", sql: true }, read: this.store.read, ...more });
  ask = <Q extends Question>(question: Q, more: Partial<Bounds> = {}) => {
    const { query, ...vocabulary } = asJson(question);
    return answer(query, this.bounds({ vocabulary, ...more })) as Promise<Answer<DataOf<Q>>>;
  };
  /** The data, or the reason there is none. */
  data = async <Q extends Question>(question: Q, more: Partial<Bounds> = {}): Promise<DataOf<Q>> => {
    const answered = await this.ask(question, more);
    if (answered.state !== "measured") throw new Error(JSON.stringify(answered));
    return answered.data;
  };
  value = async (question: ReturnType<typeof paid.count>, more: Partial<Bounds> = {}) => (await this.data(question, more)).value;
  groups = async (question: Question<Groups>, more: Partial<Bounds> = {}) => Object.fromEntries((await this.data(question, more)).groups.map(({ by, value }) => [Object.values(by).join(" ") || "all", value]));
  since = (days: number) => ({ time: { from: this.store.now - days * DAY, to: this.store.now, now: this.store.now } });
  watch = async (monitor: typeof late) => {
    const { query, ...vocabulary } = asJson(monitor.watch);
    const { time: _, ...bounds } = this.bounds({ vocabulary });
    return watch({ watch: query, when: monitor.when } as Parameters<typeof watch>[0], bounds, this.store.now);
  };
}

describe.skipIf(!process.env.CLICKHOUSE_URL)("questions on a real store", () => {
  describe("240 orders", () => {
    const { orders, events } = aDayOfOrders(NOON);
    const refused = orders.filter((order) => order.refused);
    let shop: Shop;
    beforeAll(async () => {
      shop = await Shop.after(events, NOON);
    });
    afterAll(() => shop[Symbol.asyncDispose]());

    test("229 went through and 11 were refused", async () => {
      expect(refused).toHaveLength(11);
      expect(await shop.value(paid.count())).toBe(240);
      expect(await shop.groups(shipping.count().by("state"))).toEqual({ done: 229, failed: 11 });
    });

    test("the money, by carrier, is the sum of those very orders", async () => {
      const held = Map.groupBy(refused, ({ carrier }) => carrier);
      expect(await shop.groups(offTrack.sum("total").by("carrier"))).toEqual(Object.fromEntries([...held].map(([carrier, those]) => [carrier, those.reduce((sum, { total }) => sum + total, 0)])));
    });

    test("they can be listed, newest first, with the step and the reason", async () => {
      const { rows, more } = await shop.data(offTrack.rows("order", "total", "state", "step", "why"));
      const expected = refused.toSorted((a, b) => b.at - a.at).map(({ order, total, at }) => ({ order, total, at, state: "failed", step: "shipped", why: "ADDRESS_REFUSED" }));
      expect(rows.map(({ trace: _, ...row }) => row)).toEqual(expected as typeof rows);
      expect(more).toBe(false);
    });

    test("over time, the points add up to the whole", async () => {
      const { series, step } = await shop.data(paid.count().over("1h"), shop.since(1));
      expect(step).toBe(HOUR);
      expect(series[0]!.points.reduce((sum, { value }) => sum + (value ?? 0), 0)).toBe(240);
    });

    test("a chart and the figure beside it say the same, in a period that starts in the middle of an hour", async () => {
      const { time } = shop.since(1);
      const within = { time: { ...time, from: time.from + 1_234_567 } };
      const { value } = await shop.data(paid.sum("total"), within);
      const { series } = await shop.data(paid.sum("total").over("1h"), within);
      expect(value).toBeGreaterThan(0);
      expect(series[0]!.points.reduce((sum, { value }) => sum + (value ?? 0), 0)).toBeCloseTo(value!, 6);
    });

    test("SQL written by hand reads signals as tables", async () => {
      const { rows } = await shop.data(refusals);
      const count = (carrier: string) => refused.filter((order) => order.carrier === carrier).length;
      expect(rows.map(({ carrier, refused }) => [carrier, refused])).toEqual([["norpost", count("norpost")], ["parcelo", count("parcelo")]]);
    });
  });

  test("an order is followed across two ids, and each carrier has its own deadline", async () => {
    await using shop = await Shop.after([
      pay("fine", "72h"), ship("fine", "71h"), collect("fine", "60h"),
      pay("waiting", "72h", { "order.carrier": "norpost" }), ship("waiting", "71h"), // norpost has 96 hours
      pay("lost", "72h", { "order.total": 1200 }), ship("lost", "71h"), // parcelo has 48
      pay("never-tried", "2h"),
      pay("just-paid", "5m"),
      pay("refused", "1h"), refuse("refused", "50m"),
      pay("refused-once", "3h"), refuse("refused-once", "170m"), ship("refused-once", "160m"),
      pay("unheard", "10h"), collect("unheard", "1h"), ship("other", "9h", { "parcel.id": "p_unheard" }), // see below
      pay("declined", "1h", { status: 402 }),
      collect("unknown", "1h"),
    ]);
    const { rows } = await shop.data(shipping.rows("order", "state", "step", "why", "waited", "took"));
    expect(Object.fromEntries(rows.map(({ order, state, step, why }) => [order, [state, step, why].filter(Boolean).join(" ")]))).toEqual({
      fine: "done",
      waiting: "running collected",
      lost: "stuck collected",
      "never-tried": "stuck shipped",
      "just-paid": "running shipped",
      refused: "failed shipped ADDRESS_REFUSED",
      "refused-once": "running collected",
      // Its parcel was collected, but under another order's name: it is not taken for this one.
      unheard: "stuck shipped",
    });
    const fine = rows.find(({ order }) => order === "fine")!;
    expect([fine.took, fine.waited]).toEqual([12 * HOUR, null]);
    const lost = rows.find(({ order }) => order === "lost")!;
    expect([lost.took, lost.waited]).toEqual([null, 71 * HOUR]);

    // The three monitors of the shop, on the same orders.
    expect(await shop.watch(late)).toMatchObject({ state: "judged", verdicts: [{ by: { carrier: "parcelo" }, value: 3, is: "fine" }] });
    expect(await shop.watch(held)).toMatchObject({ state: "judged", verdicts: [{ by: { carrier: "parcelo" }, value: 1400, is: "firing" }] });
    // Within a day: one was. Two have been out for longer, so they were not. The rest may still be: nothing is said of them.
    expect(await shop.watch(promise)).toMatchObject({ state: "judged", verdicts: [{ value: expect.closeTo(100 / 3), is: "firing" }] });
  });

  test("what was under way in the period: it waits, it ended or it failed in it, whenever it began", async () => {
    await using shop = await Shop.after([
      pay("lost", "50h"), pay("new", "5m"),
      ...["old", "today"].flatMap((order) => [pay(order, "60h"), ship(order, "59h"), collect(order, order === "old" ? "50h" : "2h")]),
      ...["given-up", "refused"].flatMap((order) => [pay(order, "60h"), ship(order, order === "refused" ? "3h" : "55h", { outcome: "failed", reason: "ADDRESS_REFUSED" })]),
    ]);
    const { now } = shop.store;
    const seen = async (since?: number) => Object.fromEntries((await shop.data(shipping.rows("order", "state"), { time: { from: now - 24 * HOUR, to: now, now, ...(since && { since }) } })).rows.map(({ order, state }) => [order, state]));
    expect(await seen()).toEqual({ new: "running" });
    expect(await seen(now - 7 * DAY)).toEqual({ new: "running", lost: "stuck", today: "done", refused: "failed" });
  });

  test("a parcel that holds two orders moves both, and a step nobody heard is proved by the next one", async () => {
    await using shop = await Shop.after([
      ...["a", "b"].flatMap((order) => [pay(order, "5h"), ship(order, "4h", { "parcel.id": "shared" })]),
      collect("shared", "1h", { "parcel.id": "shared" }),
      pay("c", "5h"), refuse("c", "4h"), ship("c", "3h", { outcome: undefined }),
      pay("d", "5h"), ship("d", "4h", { outcome: "failed", reason: "" , "taskOutcome.code": "NO_LABEL"}),
      pay("d2", "5h"), ship("d2", "4h", { outcome: "failed" }), collect("d2", "1h"),
    ]);
    const { rows } = await shop.data(shipping.rows("order", "state", "why"));
    expect(Object.fromEntries(rows.map(({ order, state, why }) => [order, why ? `${state} ${why}` : state]))).toEqual({ a: "done", b: "done", c: "running", d: "failed NO_LABEL", d2: "done" });
  });

  test("a thing of the app can be called like one of Vigie's", async () => {
    const opened = signal("ticket.opened", { fields: { ticket: field.id("ticket.id"), state: field.choice("ticket.state", ["urgent", "normal"]) } });
    const answered = signal("ticket.answered", { fields: { ticket: field.id("ticket.id") } });
    const support = flow("support", { by: "ticket", start: opened, steps: { answered: { on: answered, within: { by: "state", default: "8h", is: { urgent: "1h" } } } } });
    await using shop = await Shop.after(["urgent", "normal"].map((state) => ({ at: "2h", operation: "ticket.opened", "ticket.id": state, "ticket.state": state })));
    expect((await shop.data(support.rows("ticket", "state"))).rows.map(({ ticket, state }) => `${ticket} ${state}`).sort()).toEqual(["normal running", "urgent stuck"]);
  });

  test("a flow of jobs: steps beside each other, some that may never come, by the key of the runs", async () => {
    const order = entity("order", { ids: [{ in: "task.key", as: "order:*" }] });
    const filled = flow("filled", { by: order, steps: { paid: { on: named.job("pay") }, receipt: { on: named.job("receipt"), within: "1h" }, email: { on: named.job("email"), within: "10m", beside: true, optional: true }, label: { on: named.job("label"), within: "15m", beside: true }, sent: { on: named.job("send"), within: "2h" } } });
    const ran = (kind: string, key: string, at: `${number}m` | `${number}h`, more: Partial<Happened> = {}): Happened => ({ kind: "task", operation: kind, at, "task.kind": kind, "task.key": key, outcome: "succeeded", ...more });
    await using shop = await Shop.after([
      ran("pay", "order:all", "5h"), ran("receipt", "order:all", "290m"), ran("label", "order:all", "290m"), ran("send", "order:all", "4h"), // no e-mail, and none is missed
      ran("pay", "order:label", "30m"), ran("email", "order:label", "29m"), // the receipt has an hour, the label had 15 minutes
      ran("pay", "order:receipt", "30m"), ran("label", "order:receipt", "5m"), // a label says nothing of the receipt, and does not give it more time
      ran("pay", "order:refused", "30m"), ran("receipt", "order:refused", "29m"), ran("label", "order:refused", "29m"), ran("email", "order:refused", "28m", { outcome: "failed", reason: "MAILBOX_FULL" }),
      ran("pay", "order:unheard", "3h"), ran("send", "order:unheard", "2h"), // sent, so it had its label
      ran("pay", "invoice:1", "5h"), ran("pay", "order:unpaid", "5h", { outcome: "failed" }),
    ]);
    expect(await shop.groups(filled.count().by("state", "step"))).toEqual({ "done ": 2, "stuck label": 1, "running receipt": 1, "failed email": 1 });
    const { rows } = await shop.data(filled.rows("key", "waited", "why"));
    const of = (key: string) => rows.find((row) => row.key === key)!;
    expect(Math.round(of("order:receipt").waited! / 60_000)).toBe(30);
    expect(of("order:refused").why).toBe("MAILBOX_FULL");
  });

  test("a step for some only is not expected from the others", async () => {
    const gifted = signal("gift.packed", { fields: { order: field.id("order.id") } });
    const packing = flow("packing", { by: "order", start: paid, steps: { gift: { on: gifted, within: "1h", when: { plan: "vip" } }, shipped: { on: shipped, within: "1h" } } });
    await using shop = await Shop.after([pay("vip", "3h", { "customer.plan": "vip" }), pay("plain", "3h"), pay("packed", "3h", { "customer.plan": "vip" }), { at: "1h", operation: "gift.packed", "order.id": "packed" }]);
    const { rows } = await shop.data(packing.rows("order", "step", "state"));
    expect(Object.fromEntries(rows.map(({ order, step, state }) => [order, `${state} ${step}`]))).toEqual({ vip: "stuck gift", plain: "stuck shipped", packed: "running shipped" });
  });

  describe("zero, no data and failed are three different answers", () => {
    test("nothing arrived at all: no data, whatever is asked", async () => {
      await using shop = await Shop.after([]);
      const everyShape = { one: paid.count(), sum: paid.sum("total"), groups: paid.count().by("carrier"), series: paid.count().over("1h"), rows: paid.rows("order"), flow: shipping.stuck.count(), "flow groups": offTrack.count().by("carrier"), sql: refusals };
      for (const [shape, question] of Object.entries(everyShape)) expect([shape, await shop.ask(question, shop.since(1))]).toMatchObject([shape, { state: "no data", because: "silent" }]);
      expect(await shop.watch(late)).toMatchObject({ state: "no data", because: "silent" });
    });

    test("the app was heard and nobody paid: that is a zero, except for an average", async () => {
      await using shop = await Shop.after([{ at: "1h", body: "started" }]);
      expect(await shop.value(paid.count())).toBe(0);
      expect(await shop.value(paid.sum("total"))).toBe(0);
      expect(await shop.value(shipping.stuck.count())).toBe(0);
      expect(await shop.data(paid.count().by("carrier"))).toEqual({ shape: "groups", groups: [], more: false });
      expect(await shop.data(paid.rows("order"))).toEqual({ shape: "rows", rows: [], more: false });
      for (const question of [paid.avg("total"), requests.p95("duration"), paid.share({ carrier: "parcelo" }), paid.max("total").by("carrier")]) expect(await shop.ask(question)).toMatchObject({ state: "no data", because: "nothing matched" });
    });

    test("orders were paid without their amount: that is neither a zero nor an average of zeros", async () => {
      await using shop = await Shop.after([pay("a", "1h", { "order.total": "" }), pay("b", "1h", { "order.total": undefined }), pay("c", "1h", { "order.total": "twelve" })]);
      for (const question of [paid.sum("total"), paid.avg("total"), paid.sum("total").by("carrier"), paid.sum("total").over("1h")]) expect(await shop.ask(question, shop.since(1))).toMatchObject({ state: "no data", because: "not recorded" });
      await shop.store.logs([pay("d", "1h", { "order.total": 40, "order.carrier": "norpost" }), pay("e", "1h", { "order.total": 0, "order.carrier": "norpost" })]);
      expect(await shop.data(paid.avg("total"))).toEqual({ shape: "one", value: 20, of: 2 });
      expect(await shop.groups(paid.sum("total").by("carrier"))).toEqual({ norpost: 40, parcelo: null });
    });

    test("one service is down while the others talk", async () => {
      await using shop = await Shop.after([{ at: "1h", service: "website", method: "GET", "route.pattern": "/" }]);
      expect(await shop.ask(requests.where({ service: "billing", status: { atLeast: 500 } }).count())).toMatchObject({ state: "no data", because: "silent" });
      expect(await shop.value(requests.where({ service: "website", status: { atLeast: 500 } }).count())).toBe(0);
    });

    test("an instant answer and a request with no queries are real zeros", async () => {
      await using shop = await Shop.after([{ at: "1h", method: "GET", durationMs: 0, "db.queries": 0 }, { at: "1h", method: "GET", durationMs: 10, "db.queries": 4 }, { at: "1h", method: "GET" }]);
      expect(await shop.data(requests.avg("duration"))).toEqual({ shape: "one", value: 5, of: 2 });
      expect(await shop.data(requests.avg("queries"))).toEqual({ shape: "one", value: 2, of: 2 });
    });

    test("the store cannot answer", async () => {
      await using shop = await Shop.after([pay("a", "1h")]);
      const answered = await shop.ask(writtenBy`SELECT sum(throwIf(number = 100000, 'broken')) FROM numbers(200000)`);
      expect(answered).toMatchObject({ state: "failed" });
      expect(answered).not.toHaveProperty("data");
      expect(await shop.ask(writtenBy`SELEC 1`)).toMatchObject({ state: "failed" });
    });
  });

  describe("over time", () => {
    const at = (hour: number, minute = 0) => NOON + (hour - 12) * HOUR + minute * 60_000;
    const now = at(12, 30);

    test("an hour in which Vigie heard nothing is a gap. An hour without an order is a zero", async () => {
      await using shop = await Shop.after([pay("a", at(8, 10)), pay("b", at(8, 50)), { at: at(9, 5), body: "still here" }, pay("c", at(12, 5))], now);
      const time = { from: at(8, 20), to: now, now };
      const { series } = await shop.data(paid.count().over("1h"), { time });
      // The steps are whole hours. The first counts what is in the period, 08:50 and not 08:10. The last one is still open.
      expect(series[0]!.points).toEqual([{ at: at(8), value: 1, cut: true }, { at: at(9), value: 0 }, { at: at(10), value: null }, { at: at(11), value: null }, { at: at(12), value: 1, open: true }]);
      const average = await shop.data(paid.avg("total").over("1h"), { time });
      expect(average.series[0]!.points.map(({ value }) => value)).toEqual([100, null, null, null, 100]);
    });

    test("the lines that are kept are the largest over the whole period, and it says there are others", async () => {
      await using shop = await Shop.after([...["a", "a", "a", "b", "b", "c"].map((path, i) => ({ at: at(10 + (i % 3), i), method: "GET", "route.pattern": `/${path}` })), { at: at(12, 1), method: "GET" }, { at: at(12, 2), method: "GET" }, { at: at(12, 3), method: "GET" }, { at: at(12, 4), method: "GET" }], now);
      const { series, more } = await shop.data(requests.count().by("route").over("1h").top(2), { time: { from: at(10), to: now, now } });
      expect(series.map(({ by, points }) => [by.route, points.map(({ value }) => value)])).toEqual([[null, [0, 0, 4]], ["/a", [1, 1, 1]]]);
      expect(more).toBe(true);
    });

    test("the time on screen chooses the step", async () => {
      await using shop = await Shop.after([pay("a", "1h")]);
      const step = async (days: number) => (await shop.data(paid.count().over(), shop.since(days))).step;
      expect([await step(1 / 24), await step(1), await step(30)]).toEqual([60_000, 30 * 60_000, 12 * HOUR]);
    });
  });

  test("groups: the largest first, a missing one has no name, and it says when some are left out", async () => {
    await using shop = await Shop.after([200, 200, 200, 404, 404, 500, undefined].map((status) => ({ at: "1h", method: "GET", status })));
    expect(await shop.data(requests.count().by("status").top(2))).toEqual({ shape: "groups", groups: [{ by: { status: "200" }, value: 3, of: 3 }, { by: { status: "404" }, value: 2, of: 2 }], more: true });
    const { groups, more } = await shop.data(requests.count().by("status").top(4));
    expect([groups.at(-1)!.by.status, more]).toEqual([null, false]);
  });

  test("a filter says the same thing in code, in an address and in the store", async () => {
    await using shop = await Shop.after([
      { at: "1h", method: "GET", "route.pattern": "/a", status: 200, durationMs: 10 },
      { at: "1h", method: "GET", "route.pattern": "/b", status: 404, durationMs: 3_000 },
      { at: "1h", method: "POST", "route.pattern": "/b/c", status: 500, outcome: "failed", reason: "it's \\ \"broken\"\n\there" },
      { at: "1h", method: "POST" },
    ]);
    const count = (filter: Parameters<typeof requests.where>[0]) => shop.value(requests.where(filter).count());
    expect(await count({ method: "GET" })).toBe(2);
    expect(await count({ route: ["/a", "/b"] })).toBe(2);
    expect(await count({ route: { startsWith: "/b" } })).toBe(2);
    expect(await count({ route: { contains: "c" } })).toBe(1);
    expect(await count({ route: { missing: true } })).toBe(1);
    // What was not sent is different from every value, and neither above nor below any.
    expect(await count({ route: { not: "/a" } })).toBe(3);
    expect(await count({ status: { not: [404, 500] } })).toBe(2);
    expect(await count({ status: { below: 500 } })).toBe(2);
    expect(await count({ status: { atLeast: 404, atMost: 500 } })).toBe(2);
    expect(await count({ duration: { above: "2s" } })).toBe(1);
    expect(await count({ reason: "it's \\ \"broken\"\n\there" })).toBe(1);
    expect(await count((f) => writtenBy`${f.status} % 100 = 4`)).toBe(1);
    // A percentage is of those that say.
    expect(await shop.data(requests.share({ status: { below: 500 } }))).toEqual({ shape: "one", value: expect.closeTo(200 / 3), of: 3 });
  });

  test("measured inside each request, then the highest is kept", async () => {
    const lookup = (trace: string, times: number) => Array.from({ length: times }, () => ({ at: "1h" as const, trace, ms: 2, "db.query.text": "SELECT 1", "http.route": "/orders" }));
    await using shop = await Shop.after([]);
    await shop.store.spans([...lookup("t1", 3), ...lookup("t2", 7), { at: "1h", trace: "t3", ms: 250, "server.address": "api.courier.example", "http.response.status_code": 503, failed: true }]);
    expect(await shop.data(statements.count().per("request"))).toEqual({ shape: "one", value: 7, of: 10 });
    expect(await shop.groups(statements.count().per("request").by("route"))).toEqual({ "/orders": 7 });
    await shop.store.spans(lookup("", 5).map((span) => ({ ...span, at: "2d", "http.route": "/lost" })));
    const twoDaysAgo = { time: { ...shop.bounds().time, to: shop.store.now - DAY } };
    expect(await shop.ask(statements.count().per("request"), twoDaysAgo)).toMatchObject({ state: "no data", because: "not recorded" });
    expect(await shop.data(calls.rows("host", "status", "duration"))).toMatchObject({ rows: [{ host: "api.courier.example", status: 503, duration: 250, trace: "t3" }] });
  });

  test("a query and a call know the route or the job that made them", async () => {
    const query = { ms: 2, "db.query.text": "SELECT 1" };
    const call = { ms: 80, "server.address": "api.courier.example" };
    const inside = <Span extends object>(trace: string, times: number, what: Span) => Array.from({ length: times }, () => ({ at: "1h" as const, trace, ...what }));
    await using shop = await Shop.after([]);
    await shop.store.spans([
      { at: "1h", trace: "r1", ms: 90, "http.route": "/checkout" }, ...inside("r1", 6, query), ...inside("r1", 1, call),
      { at: "1h", trace: "r2", ms: 90, "http.route": "/cart" }, ...inside("r2", 2, query),
      { at: "1h", trace: "j1", ms: 90, "task.kind": "ship", "task.id": "t1" }, ...inside("j1", 3, call), ...inside("j1", 1, query),
    ]);
    expect(await shop.groups(statements.count().by("route"))).toEqual({ "/checkout": 6, "/cart": 2, all: 1 });
    expect(await shop.data(statements.where({ route: "/checkout" }).count().per("request"))).toEqual({ shape: "one", value: 6, of: 6 });
    expect(await shop.data(calls.where({ kind: "ship" }).count().per("task"))).toEqual({ shape: "one", value: 3, of: 3 });
    // The call of the request is in no job.
    expect(await shop.data(calls.count().per("task"))).toEqual({ shape: "one", value: 3, of: 3 });
    expect(await shop.data(statements.count())).toEqual({ shape: "one", value: 9, of: 9 });
  });

  test("a metric is read under the name it was sent with", async () => {
    await using shop = await Shop.after([]);
    await shop.store.gauges("memory.used", [{ at: "2h", value: 10, region: "eu" }, { at: "1h", value: 30, region: "eu" }, { at: "1h", value: 0, region: "us" }]);
    expect(await shop.groups(metric("memory.used", { region: field.text("region") }).avg("value").by("region"))).toEqual({ eu: 20, us: 0 });
    expect(await shop.ask(metric("memory.free").avg("value"))).toMatchObject({ state: "no data", because: "nothing matched" });
    // A level has no sum: an empty answer, and never a number that means nothing.
    expect(await shop.ask(metric("memory.used").sum("value"))).toMatchObject({ state: "no data", because: "not recorded" });
  });

  test("a number that is none is not measured, and the others are", async () => {
    await using shop = await Shop.after([]);
    const paid = signal("till.paid", { fields: { total: field.number("total") } });
    await shop.store.logs(["12", "NaN", "Infinity", "-inf", "8"].map((total, i) => ({ at: `${i + 1}h`, operation: "till.paid", total })));
    expect(await shop.data(paid.sum("total"))).toEqual({ shape: "one", value: 20, of: 2 });
    expect(await shop.data(paid.avg("total"))).toEqual({ shape: "one", value: 10, of: 2 });
    expect(await shop.data(paid.max("total"))).toEqual({ shape: "one", value: 12, of: 2 });
  });

  describe("what the reader may not see", () => {
    let shop: Shop;
    const mine: Bounds["reads"] = { project: { id: "1", dataKey: "shop" }, environments: null };
    beforeAll(async () => {
      const others = { project: "billing", "order.total": 9_000 };
      shop = await Shop.after([
        pay("a", "5h", { project: "shop" }), ship("a", "4h", { project: "shop" }),
        // Another project, with the same order, and the parcel of ours collected in its data.
        pay("a", "6h", others), pay("b", "5h", others), collect("a", "1h", others),
        pay("c", "5h", { environment: "TEST", project: "shop" }),
      ]);
    });
    afterAll(() => shop[Symbol.asyncDispose]());

    test("never counts, in any kind of question", async () => {
      expect(await shop.value(paid.count())).toBe(3);
      expect(await shop.value(paid.sum("total"), { reads: mine })).toBe(100);
      expect(await shop.data(paid.rows("order"), { reads: mine })).toMatchObject({ rows: [{ order: "a" }] });
      expect(await shop.groups(shipping.count().by("state"), { reads: mine })).toEqual({ running: 1 });
      expect(await shop.groups(shipping.count().by("state"))).toEqual({ done: 1, stuck: 1 });
      expect(await shop.data(writtenBy<{ n: number }>`SELECT count() AS n FROM ${paid}`, { reads: mine })).toMatchObject({ rows: [{ n: 1 }] });
    });

    test("and is not even said to exist", async () => {
      expect(await shop.ask(paid.count(), { reads: { project: { id: "2", dataKey: "nobody" }, environments: null } })).toMatchObject({ state: "no data", because: "silent" });
    });

    test("SQL that names a table is limited too, through a view, a join or a subquery", async () => {
      await shop.store.exec("CREATE VIEW events AS SELECT * FROM logs");
      const count = async (question: Question) => (await shop.data(question as ReturnType<typeof writtenBy<{ n: number }>>, { reads: mine })).rows[0]!.n;
      expect(await count(writtenBy`SELECT 7 AS n`)).toBe(7);
      expect(await count(writtenBy`SELECT count() AS n FROM logs`)).toBe(3);
      expect(await count(writtenBy`SELECT (SELECT count() FROM logs WHERE EventId IN (SELECT EventId FROM logs)) AS n`)).toBe(3);
      expect(await count(writtenBy`SELECT count() AS n FROM numbers(1) AS one JOIN logs AS l ON 1 = 1`)).toBe(3);
      expect(await count(writtenBy`SELECT count() AS n FROM events`)).toBe(3);
      expect(await count(writtenBy`SELECT sum(Requests) AS n FROM req_1m`)).toBe(2);
      expect(await count(qualified`SELECT count() AS n FROM ${shop.store.database}.logs`)).toBe(3);
    });

    test.each([
      ["a setting", writtenBy`SELECT n FROM (SELECT count() AS n FROM logs SETTINGS additional_table_filters = {}) AS a`, "SQL cannot change settings here."],
      ["a setting, in a union", writtenBy`SELECT 1 UNION ALL (SELECT count() FROM logs SETTINGS max_threads = 1)`, "SQL cannot change settings here."],
      ["a function that reads tables", writtenBy`SELECT count() FROM merge('^vigie', '^logs$')`, "SQL cannot read through merge() here."],
      ["the same, under a name on two lines", writtenBy`SELECT count() FROM merge('^vigie', '^logs$') AS "a\n numbers"`, "SQL cannot read through merge() here."],
      ["what fills a summary, which reads all of it", writtenBy`SELECT sum(Requests) FROM req_1m_mv`, "req_1m_mv is not for reading here."],
      ["a field with no signal", writtenBy`SELECT count() FROM ${{ field: "x" } as never}`, "A field has no meaning alone in SQL."],
      ["the tables of the store itself", writtenBy`SELECT name FROM system.tables`, "system.tables is not for reading here."],
      ["the same, under a name that lies", writtenBy`SELECT name FROM system.tables AS "x\nidentifier: ok"`, "system.tables is not for reading here."],
      ["a setting, after the format of the answer", writtenBy`SELECT count() AS n FROM logs FORMAT JSON SETTINGS additional_table_filters = {}, max_threads = 1`, "SQL cannot change settings here."],
      ["a setting, in an answer nobody can check", writtenBy`SELECT count() AS n FROM logs SETTINGS additional_table_filters = {}, max_threads = 1 FORMAT JSONCompact`, "SQL cannot change settings here."],
      ["a function, in an answer nobody can check", writtenBy`SELECT count() FROM merge('^vigie', '^logs$') FORMAT JSONCompact`, "SQL cannot choose its format here."],
      ["the tables of the store, in an answer nobody can check", writtenBy`SELECT name FROM system.tables FORMAT JSONCompact`, "SQL cannot choose its format here."],
      ["a condition that closes itself", paid.where(() => writtenBy`1) FORMAT JSON SETTINGS additional_table_filters = {}, max_threads = 1 --`).count(), "SQL cannot change settings here."],
      ["the same, disguised", writtenBy`SELECT name FROM \`sys\\x74em\`."tables"`, "system.tables is not for reading here."],
    ] as [string, Question, string][])("SQL that would step around it is refused: %s", async (_, question, says) => {
      expect(await shop.ask(question, { reads: mine })).toMatchObject({ state: "failed", problem: { says } });
      expect(await shop.ask(question)).toMatchObject({ state: "failed", problem: { says } }); // Reading everything is reading the telemetry, not the store.
    });
  });

  test("SQL reads no other database of the same store", async () => {
    await using shop = await Shop.after([pay("a", "3h")]);
    await using theirs = await Shop.after([pay("b", "3h")]);
    expect(await shop.ask(qualified`SELECT count() AS n FROM ${theirs.store.database}.logs`)).toMatchObject({ state: "failed", problem: { says: `The database ${theirs.store.database} is not for reading here.` } });
    expect(await shop.data(writtenBy<{ n: number }>`SELECT count() AS n FROM logs AS l WHERE l.Body != 'a.b'`)).toMatchObject({ rows: [{ n: 1 }] });
  });

  test("who people are is an alias, always the same, and still counts", async () => {
    await using shop = await Shop.after([pay("a", "3h", { "customer.email": "ann@shop.example" }), pay("b", "2h", { "customer.email": "ann@shop.example" }), pay("c", "1h", { "customer.email": "bob@shop.example" }), pay("d", "30m")]);
    const sees = { people: (value: string) => `person ${value.length}`, sql: false } as const;
    const { rows } = await shop.data(paid.rows("order", "email"), { sees });
    expect(rows.map(({ order, email }) => [order, email])).toEqual([["d", null], ["c", "person 16"], ["b", "person 16"], ["a", "person 16"]]);
    expect((await shop.data(paid.count().by("email"), { sees })).groups.map(({ by }) => by.email)).toEqual(["person 16", "person 16", null]);
    expect(await shop.value(paid.uniq("email"), { sees })).toBe(2);
    // The text of the question is shown too, and naming the lines it keeps takes the real values.
    const { cost } = (await shop.ask(paid.count().by("email").over("1h").top(1), { sees, ...shop.since(1) })) as { cost: { sql: string } };
    expect(cost.sql).toContain(" IN ({");
    expect(cost.sql).not.toContain("shop.example");
  });

  test("a monitor that has too little to go on says so", async () => {
    await using shop = await Shop.after([{ at: "1m", method: "GET", status: 500 }, { at: "2m", method: "GET", status: 200 }]);
    const errors = { watch: { from: "requests", measure: { share: { status: { atLeast: 500 } } } }, when: { above: 5, within: "5m" } } satisfies Pick<MonitorJson, "watch" | "when">;
    const { time: _, ...bounds } = shop.bounds();
    expect(await watch(errors, bounds, shop.store.now)).toMatchObject({ verdicts: [{ value: 50, is: "firing" }] });
    expect(await watch({ ...errors, when: { ...errors.when, atLeast: 10 } }, bounds, shop.store.now)).toMatchObject({ verdicts: [{ value: 50, is: "unmeasured" }] });
    expect(await watch({ ...errors, when: { above: 5, within: "30s" } }, bounds, shop.store.now)).toMatchObject({ state: "no data", because: "silent" });
  });

  test("tasks and logs are asked the same way", async () => {
    await using shop = await Shop.after([ship("a", "2h", { "task.attempt": 1 }), refuse("b", "1h"), { at: "1h", operation: "stock.counted", body: "42 left" }]);
    expect(await shop.groups(tasks.count().by("outcome"))).toEqual({ succeeded: 1, failed: 1 });
    expect(await shop.data(logs.where({ message: { contains: "left" } }).rows("event", "message", "level"))).toMatchObject({ rows: [{ event: "stock.counted", message: "42 left", level: "info" }] });
    expect(await shop.value(collected.count())).toBe(0);
    expect(ago("2h", shop.store.now)).toBe(shop.store.now - 7_200_000);
  });

  test("300,000 orders are followed in 150 MB", async () => {
    await using shop = await Shop.after([]);
    // The minute summaries are not what is tested, and filling them takes more than everything else here.
    for (const view of ["req_1m_mv", "task_1m_mv"]) await shop.store.exec(`DROP VIEW ${view}`);
    const from = shop.store.now - 30 * DAY;
    const row = (minutes: number, kind: string, attributes: string, where: string) => `INSERT INTO logs (Timestamp, TraceId, ServiceName, Environment, LogAttributes) SETTINGS max_threads = 1, max_block_size = 20000, min_insert_block_size_rows = 20000 SELECT fromUnixTimestamp64Milli(toInt64(${from} + 60000 + number * 8000 + ${minutes} * 60000)), hex(cityHash64(number, '${kind}')), 'shop-api', 'PRD', map(${attributes}) FROM numbers(300000) WHERE ${where}`;
    const id = (prefix: string) => `concat('${prefix}', toString(number))`;
    // One in 50 is never tried, one in 20 refused, one in 40 never collected. The rest is.
    await shop.store.exec(row(0, "paid", `'method', 'POST', 'route.pattern', '/orders/:id/pay', 'status', '201', 'order.id', ${id("ord_")}, 'order.total', '10', 'order.carrier', if(number % 10 < 3, 'norpost', 'parcelo')`, "1"));
    await shop.store.exec(row(2, "shipped", `'task.kind', 'courier.ship', 'outcome', if(number % 20 = 1, 'failed', 'succeeded'), 'order.id', ${id("ord_")}, 'parcel.id', if(number % 20 = 1, '', ${id("p_")})`, "number % 50 != 2"));
    await shop.store.exec(row(25, "collected", `'method', 'POST', 'route.pattern', '/webhooks/courier', 'status', '200', 'parcel.id', ${id("p_")}, 'parcel.status', 'collected'`, "number % 50 != 2 AND number % 20 != 1 AND number % 40 != 3"));
    const read: Bounds["read"] = (statement) => shop.store.read({ ...statement, settings: { ...statement.settings, max_memory_usage: "150000000" } });
    const states = await shop.groups(shipping.count().by("state"), { read });
    expect([states.done, states.failed, (states.stuck ?? 0) + (states.running ?? 0)]).toEqual([271_500, 15_000, 13_500]);
    expect(await shop.value(shipping.failed.sum("total"), { read })).toBe(150_000);
    expect((await shop.data(offTrack.rows("order", "carrier", "step", "why"), { read })).more).toBe(true);
  }, 60_000);
});

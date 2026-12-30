import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { z } from "zod";
import { bytes, cents, choice, count, counter, event, flag, gauge, histogram, money, ms, percent, seconds, span, text, vigie } from "../../sdk/index.ts";
import { ambient, carried, connect, pack, type Runtime, say, shared, traceAlone, unpack, whole, type Wire, within } from "../../sdk/runtime.ts";
import { open } from "../../sdk/start.ts";
import { carrier } from "../../sdk/work.ts";

type Heard = { id: string; fields: Wire; around: ReturnType<typeof ambient> };
let heard: Heard[] = [];
let stop = () => {};
const listener = (side: Runtime["side"] = "server"): Runtime => ({
  version: "2.0.0",
  side,
  emit: ({ id }, fields) => void heard.push({ id, fields, around: ambient() }),
  measure: ({ id }, fields) => void heard.push({ id, fields, around: ambient() }),
  begin: ({ id }) => ({ within: (work) => work(), step: (_, work) => work(), end: (fields, error) => void heard.push({ id, fields: { ...fields, ...(error && { failed: String(error.is) }) }, around: ambient() }) }),
});
const warned = spyOn(console, "warn").mockImplementation(() => {});
const failed = spyOn(console, "error").mockImplementation(() => {});
beforeEach(() => {
  heard = [];
  shared().contexts.clear();
  shared().carried.clear();
  stop = connect(listener(), true);
});
afterEach(() => {
  stop();
  warned.mockClear();
  failed.mockClear();
});

const checkout = vigie.events("checkout", {
  paid: event({ order: z.string(), total: cents("EUR"), took: seconds().optional(), coupon: text().optional() }),
  charge: span({ order: text(), answer: ms().optional(), result: choice(["accepted", "refused"]).optional() }),
  tried: counter({ method: text() }),
  waiting: gauge({ orders: count() }),
  size: histogram({ weight: bytes() }),
  opened: event({ from: text().optional() }, { client: true }),
  spent: event({ total: money("EUR", "USD") }),
});

test("an event leaves in the units of Vigie, with nothing that was not declared", () => {
  checkout.paid.emit({ order: "o_1", total: 4250, took: 1.5, card: "4242" } as never);
  checkout.spent.emit({ total: { amount: 12, currency: "USD" } });
  expect(heard.map(({ id, fields }) => [id, fields])).toEqual([
    ["checkout.paid", { order: "o_1", total: 42.5, "total.currency": "EUR", took: 1500 }],
    ["checkout.spent", { total: 12, "total.currency": "USD" }],
  ]);
});

test("a wrong value is left out and said once, and the rest is sent", () => {
  for (const _ of [1, 2]) checkout.paid.emit({ order: 7, total: 100 } as never);
  expect(heard.map(({ fields }) => fields)).toEqual([{ total: 1, "total.currency": "EUR" }, { total: 1, "total.currency": "EUR" }]);
  expect(warned.mock.calls.filter(([text]) => String(text).includes('checkout.paid: "order" is left out.'))).toHaveLength(1);
});

test("a span gives back what the work gives, keeps what it learned, and notes what it threw", async () => {
  expect(checkout.charge.run({ order: "o_1" }, (span) => { span.set({ result: "accepted" }); return span.step("answer", () => 7); })).toBe(7);
  await expect(checkout.charge.run({ order: "o_2" }, async () => { throw new Error("no bank"); })).rejects.toThrow("no bank");
  {
    using open = checkout.charge.start({ order: "o_3" });
    open.set({ result: "refused" });
  }
  expect(heard.map(({ fields }) => fields)).toEqual([{ order: "o_1", result: "accepted", answer: expect.any(Number) }, { order: "o_2", failed: "Error: no bank" }, { order: "o_3", result: "refused" }]);
});

test("what is said before the start waits for it, and knows where it was said", () => {
  stop();
  within({ user: "ada" }, () => checkout.opened.emit());
  expect(heard).toEqual([]);
  stop = connect(listener());
  expect(heard).toEqual([{ id: "checkout.opened", fields: {}, around: expect.objectContaining({ user: "ada" }) }]);
});

test("what only the server may say is not sent from a page", () => {
  stop();
  stop = connect(listener("client"), true);
  checkout.paid.emit({ order: "o_1", total: 1 });
  checkout.opened.emit({ from: "cart" });
  expect(heard.map(({ id }) => id)).toEqual(["checkout.opened"]);
  expect(String(failed.mock.calls[0])).toContain("Only the server sends checkout.paid");
});

test("two versions that cannot talk say so, once", () => {
  stop();
  const everyone = (globalThis as Record<symbol, unknown>)[Symbol.for("vigie")] as { connected: object[] };
  everyone.connected.push({ protocol: 9, version: "3.0.0" });
  for (const _ of [1, 2]) checkout.opened.emit();
  everyone.connected.pop();
  expect(failed.mock.calls.map(String)).toEqual([expect.stringContaining("connects with 3.0.0. Keep one")]);
  expect(heard).toEqual([]);
});

test("a context is known by all that runs in one request, and by no other", async () => {
  const customer = vigie.context({ customerId: text(), plan: choice(["free", "team"]) });
  const { asked } = vigie.events("ctx", { asked: event({ ...customer.fields, n: count() }) });
  await Promise.all(Array.from({ length: 50 }, (_, i) => within({ request: `r${i}` }, async () => {
    customer.set({ customerId: `c${i}` });
    await Bun.sleep(i % 5);
    customer.set({ plan: i % 2 ? "free" : "team" });
    await Bun.sleep(1);
    asked.emit({ n: i });
    expect(carried()).toEqual({ customerId: `c${i}`, plan: i % 2 ? "free" : "team" });
  })));
  expect(heard).toHaveLength(50);
  for (const { fields, around } of heard) expect(fields).toEqual({ n: Number(around.request!.slice(1)), customerId: `c${fields.n}`, plan: Number(fields.n) % 2 ? "free" : "team" });
  expect(carried()).toEqual({});
});

test("what goes with a job into its queue comes back as its cause, and the first one is never lost", () => {
  const customer = vigie.context({ customerId: text() });
  const first = within({ trace: "t1", request: "r1", user: "ada" }, () => { customer.set({ customerId: "c1" }); return pack(); });
  const second = within({ ...unpack(first), trace: "t2" }, () => {
    expect(ambient()).toMatchObject({ trace: "t2", cause: "t1", root: "t1", user: "ada" });
    expect(carried()).toEqual({ customerId: "c1" });
    return pack();
  });
  expect(unpack(second)).toEqual({ cause: "t2", root: "t1", user: "ada", context: { customerId: "c1" }, said: { customerId: "c1" } });
  expect(unpack("not json")).toEqual({});
  expect(unpack(undefined)).toEqual({});
});

test("what is kept with a job knows the customer by an id, and never by a name or an e-mail", () => {
  const who = vigie.context({ customerId: text(), account_id: z.string(), plan: choice(["free", "team"]), mode: z.enum(["live", "test"]), trial: flag(), email: text(), company: text(), paid: text(), contactId: text(), seats: count() });
  const said = { customerId: "c1", account_id: "a1", plan: "team", mode: "live", trial: true, email: "ada@shop.example", company: "Ada & Co", paid: "Ada", contactId: "ada@shop.example", seats: 4 } as const;
  const kept = { customerId: "c1", account_id: "a1", plan: "team", mode: "live", trial: true };
  const packed = within({ trace: "t1", request: "r1", user: "ada@shop.example" }, () => (who.set(said), carrier()));
  expect(JSON.parse(packed!)).toEqual({ trace: "t1", root: "t1", context: kept, said: kept });
  expect(unpack(packed)).toMatchObject({ cause: "t1", context: kept, said: kept });
  // What goes on in this process leaves it nowhere, and stays whole.
  expect(within({ trace: "t1", request: "r1" }, () => (who.set(said), JSON.parse(whole()!).context))).toEqual(said);
  // To another company, only which request it was.
  expect(within({ trace: "t2", root: "t1", request: "r1", user: "u_1" }, () => (who.set(said), traceAlone()))).toBe('{"trace":"t2","root":"t1"}');
  expect([within({ user: "ada@shop.example" }, carrier), within({ user: "u_1" }, traceAlone)]).toEqual([undefined, undefined]);
});

test("a test hears what was said, as it was given", () => {
  stop();
  {
    using telemetry = vigie.test();
    checkout.paid.emit({ order: "o_1", total: 4250 });
    expect(telemetry.of(checkout.paid)).toEqual([{ order: "o_1", total: 4250 }]);
    telemetry.clear();
    expect(telemetry.of(checkout.paid)).toEqual([]);
    // What the event does not declare never leaves, so a test does not see it.
    const order = { order: "o_1", total: 4250, email: "lea@acme.example" };
    checkout.paid.emit(order);
    expect(telemetry.of(checkout.paid)).toEqual([{ order: "o_1", total: 4250 }]);
  }
  expect(shared().runtime).toBeUndefined();
});

test("a process sends its events, its counts and what they mean, and waits while Vigie is away", async () => {
  stop();
  const got: { path: string; body: any; key: string | null }[] = [];
  let away = true;
  using server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    if (away) return new Response("", { status: 503 });
    got.push({ path: new URL(request.url).pathname, body: await request.json(), key: request.headers.get("authorization") });
    return Response.json({});
  } });
  const started = open({ service: "api", url: `${server.url}vigie/`, key: "k", release: "1.2", environment: "staging", user: () => "ada" });
  checkout.paid.emit({ order: "o_1", total: 100 });
  await started.flush();
  expect(got).toEqual([]);
  away = false;
  within({ trace: "t2", cause: "t1", root: "t0", run: { kind: "SendInvoice", id: "7", attempt: 2, queue: "mail" }, user: "ines" }, () => checkout.opened.emit());
  for (const method of ["card", "card", "wallet"]) checkout.tried.add({ method });
  checkout.waiting.set({ orders: 3 });
  checkout.size.record({ weight: 900 });
  await started.flush();
  started.stop();
  const of = (path: string) => got.filter((one) => one.path === `/vigie/v1/${path}`);
  expect(of("events").flatMap(({ body }) => body)).toEqual([
    expect.objectContaining({ operation: "checkout.paid", order: "o_1", total: 1, service: "api", release: "1.2", environment: "staging", "user.id": "ada" }),
    expect.objectContaining({ operation: "checkout.opened", trace_id: "t2", "cause.trace_id": "t1", "cause.root_id": "t0", "vigie.is": "event", "run.kind": "SendInvoice", "run.id": "7", "run.attempt": 2, "run.queue": "mail", "user.id": "ines" }),
  ]);
  expect(new Set(got.map(({ key }) => key))).toEqual(new Set(["Bearer k"]));
  const { metrics } = of("metrics")[0]!.body.resourceMetrics[0].scopeMetrics[0];
  expect(metrics.map(({ name }: { name: string }) => name)).toEqual(["checkout.tried", "checkout.waiting.orders", "checkout.size.weight"]);
  expect(metrics[0].sum.dataPoints.map(({ asDouble }: { asDouble: number }) => asDouble)).toEqual([2, 1]);
  const told = of("definitions").flatMap(({ body }) => body.definitions);
  expect(told.find(({ id }: { id: string }) => id === "checkout.paid").fields).toEqual({ order: { kind: "text" }, total: { kind: "money", unit: "EUR" }, took: { kind: "ms" }, coupon: { kind: "text" } });
});

test("a percentage has an average, and its name is never said twice", () => {
  const { battery } = vigie.events("fleet", { battery: gauge({ left: percent() }) });
  battery.set({ left: 12 });
  expect(heard).toEqual([{ id: "fleet.battery", fields: { left: 12 }, around: expect.anything() }]);
  say("only once, please");
  say("only once, please");
  expect(warned.mock.calls.filter(([text]) => String(text).includes("only once, please"))).toHaveLength(1);
});

test("who takes the place of the app gives it back, unless the app has ended", () => {
  const theirs: string[] = [];
  const end = connect({ ...listener(), emit: ({ id }) => void theirs.push(id) }, true);
  checkout.opened.emit();
  end();
  checkout.opened.emit();
  expect([theirs, heard.map(({ id }) => id)]).toEqual([["checkout.opened"], ["checkout.opened"]]);
  const last = connect(listener(), true);
  stop();
  last();
  checkout.opened.emit();
  expect(heard).toHaveLength(1);
  expect(failed).not.toHaveBeenCalled();
});

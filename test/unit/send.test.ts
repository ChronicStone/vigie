import { expect, test } from "bun:test";
import { pick, refusedBy, wantedOf } from "../../sdk/send.ts";
import { cents, job, money, route, text, defineEntity, defineError, defineFlow, defineJob, defineRoute } from "../../sdk/index.ts";
import { defined } from "../support/defined.ts";

class SendInvoice {
  constructor(readonly payload: { orderId: string; amount: number; email: string }) {}
  async execute() {}
}
const wanted = (write: () => void) => {
  const { app, fields } = defined(write);
  return wantedOf(app, fields);
};
const GIVEN = { orderId: "o_1", amount: 4200, email: "ines@example.com" };

test("only the job that a definition speaks of sends what it names", () => {
  const { payload } = wanted(() => {
    defineJob(SendInvoice, { title: (run) => `${run.payload.amount} EUR` });
    defineJob("Other", { owner: "shop" });
  });
  expect(payload("SendInvoice", GIVEN)).toEqual({ amount: 4200 });
  expect(payload("Other", GIVEN)).toBeUndefined();
  expect(payload("Unheard", GIVEN)).toBeUndefined();
});

test("a field that says its unit leaves in the one Vigie keeps, and one that is wrong stays", () => {
  const { payload, params, body } = wanted(() => {
    defineJob(SendInvoice, { fields: { amount: cents("EUR") } });
    defineRoute("orders.pay", { fields: { method: text(), total: money("EUR", "USD") } });
  });
  expect(payload("SendInvoice", GIVEN)).toEqual({ amount: 42, "amount.currency": "EUR" });
  expect(payload("SendInvoice", { amount: "much" })).toBeUndefined();
  expect(body(["orders.pay"], { method: "card", total: { amount: 12, currency: "USD" }, card: "4242" })).toEqual({ method: "card", total: 12, "total.currency": "USD" });
  expect(params(["orders.pay"], { id: "o_1" })).toBeUndefined();
});

test("a step of a flow sends the id it is found by, from where it is", () => {
  const { params, body, payload } = wanted(() => void defineFlow("shipping", { steps: {
    paid: { on: route("orders.pay"), id: ({ params }) => params.id },
    back: { on: route("carriers.webhook"), id: ({ body }) => body.order.number },
    told: { on: job("order.paid"), id: ({ payload }) => payload.orderId },
    billed: { on: SendInvoice, id: ({ payload }) => payload.orderId },
  } }));
  expect(params(["orders.pay"], { id: "o_1", token: "t" })).toEqual({ id: "o_1" });
  expect(body(["carriers.webhook"], { order: { number: 7, name: "Inès" } })).toEqual({ order: { number: 7 } });
  expect(payload("order.paid", GIVEN)).toEqual({ orderId: "o_1" });
  expect(payload("SendInvoice", GIVEN)).toEqual({ orderId: "o_1" });
});

test("the id of a thing is sent by every job and in every address", () => {
  const { payload, params } = wanted(() => void defineEntity("order", { ids: ["order.id", "orderId", "task.payload.key"] }));
  expect(payload("Anything", { ...GIVEN, key: "k" })).toEqual({ orderId: "o_1", key: "k" });
  expect(params(["orders.pay"], { orderId: "o_1", other: 1 })).toEqual({ orderId: "o_1" });
});

test("a run says which thing it is about, from the id in its payload", () => {
  const { key } = wanted(() => { defineEntity("order", {}); defineEntity("customer", {}); });
  expect(key("Any", { orderId: "o_1" })).toBe("order:o_1");
  expect(key("Any", { order: { id: 7 } })).toBe("order:7");
  expect(key("Any", { customer_id: "c_1" })).toBe("customer:c_1");
  // Two things, and nothing says which one it follows.
  expect(key("Any", { orderId: "o_1", customerId: "c_1" })).toBeUndefined();
  for (const none of [undefined, null, "o_1", {}, { orderId: "" }, { orderId: null }, { orderId: { long: 1 } }]) expect(key("Any", none)).toBeUndefined();
});

test("a step of a flow is about what the flow follows", () => {
  const { key } = wanted(() => {
    defineEntity("customer", {});
    const order = defineEntity("order", {});
    defineFlow("shipping", { follow: order, steps: { invoice: SendInvoice, label: { on: class ShipParcel { constructor(readonly payload: { number: string }) {} async execute() {} }, id: ({ payload }) => `o_${payload.number}` } } });
  });
  expect(key("SendInvoice", { orderId: "o_1", customerId: "c_1" })).toBe("order:o_1");
  expect(key("ShipParcel", { customerId: "c_1", number: 7 })).toBe("order:o_7");
  expect(key("Other", { customerId: "c_1", orderId: "o_1" })).toBeUndefined();
});

test("an error sends its own fields, by its class or by its code", () => {
  class PaymentRefused extends Error {
    bank = "Nord";
  }
  const { error, knows } = wanted(() => {
    defineError(PaymentRefused, { why: ({ error }) => `${error.bank}: ${error.message}` });
    defineError("card_*", { fix: "Ask for another card." });
  });
  expect(error(["PaymentRefused"], new PaymentRefused("no"))).toEqual({ bank: "Nord" });
  expect([knows(["PaymentRefused"]), knows(["Error", "card_expired"]), knows(["Error"])]).toEqual([true, true, false]);
});

test("a picked value keeps its place, and an object is cut", () => {
  expect(pick(["order.id", "missing", "big"], { order: { id: 1n, email: "someone" }, big: { long: "x".repeat(5000) } })).toEqual({ order: { id: "1" }, big: `{"long":"${"x".repeat(1966)}… [cut, 5,011 characters]` });
  expect(pick(["missing"], {})).toBeUndefined();
  expect(pick(["__proto__.polluted"], { ["__proto__"]: { polluted: 1 } })).toBeUndefined();
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

test("a value that cannot be written is left out, and the app goes on", () => {
  // As axios does: the answer an error keeps knows its request, which knows its answer.
  const response: Record<string, unknown> = { status: 502 };
  response.request = { response };
  const closed = { get body() { throw new Error("already read"); } };
  expect(pick(["response", "response.status", "closed.body", "lines"], { response, closed, lines: { count: 3n } })).toEqual({ response: { status: 502 }, lines: '{"count":"3"}' });
  expect(pick(["note", "at"], { note: response, at: new Date(NaN) })).toBeUndefined();
});

test("a text that is cut says so where it stops, and how long it was", () => {
  const note = (text: unknown) => pick(["note"], { note: text })!.note as string;
  expect(note("a".repeat(2_000))).toBe("a".repeat(2_000));
  const cut = note("a".repeat(5_312));
  expect(cut).toHaveLength(2_000);
  expect(cut).toEndWith("aaa… [cut, 5,312 characters]");
  expect(note({ lines: Array.from({ length: 900 }, (_, n) => n) })).toMatch(/^\{"lines":\[0,1,.*… \[cut, 3,\d{3} characters\]$/);
  expect(note("🙂".repeat(1_500)).isWellFormed()).toBe(true);
  expect(note(`a${"🙂".repeat(1_500)}`).isWellFormed()).toBe(true);
});

test("a refused form says which fields and which rules, never what was typed", () => {
  const vine = Object.assign(new Error("Validation failure"), { status: 422, messages: [{ field: "email", rule: "required", message: "The email is needed" }, { field: "lines.0.count", rule: "min", message: "0 is too few" }] });
  expect(refusedBy(vine)).toEqual(["email (required)", "lines.0.count (min)"]);
  const zod = Object.assign(new Error("[…]"), { issues: [{ path: ["customer", "email"], code: "invalid_format", input: "ines@", message: "ines@ is no e-mail" }] });
  expect(refusedBy(zod)).toEqual(["customer.email (invalid_format)"]);
  const nest = (response: unknown) => Object.assign(new Error("Bad Request Exception"), { getResponse: () => response });
  expect(refusedBy(nest({ message: ["email must be an email"], statusCode: 400 }))).toEqual(["email must be an email"]);
  expect(refusedBy(nest({ message: [{ property: "email", value: "ines@", constraints: { isEmail: "email must be an email" } }] }))).toEqual(["email (isEmail)"]);
  expect(refusedBy(nest({ message: Array.from({ length: 30 }, (_, i) => `f${i} is wrong`) }))).toHaveLength(8);
  for (const other of [undefined, "no", new Error("no"), nest("Forbidden"), nest({ message: "Forbidden" }), new AggregateError([new Error("a")]), { messages: [null, 3, {}] }]) expect(refusedBy(other)).toBeUndefined();
});

test("an id that is of one kind only when something beside it says so", () => {
  const { key, payload } = wanted(() => {
    defineEntity("order", { ids: [{ in: "subject.id", when: { "subject.type": "order" } }, { in: "task.key", as: "order:*" }] });
    defineEntity("customer", { ids: [{ in: "subject.id", when: { "subject.type": "customer" } }, { in: "task.key", as: "customer:*" }] });
  });
  expect(key("Any", { subject: { type: "order", id: "o_1" } })).toBe("order:o_1");
  expect(key("Any", { subject: { type: "customer", id: "c_1" } })).toBe("customer:c_1");
  expect(key("Any", { subject: { type: "van", id: "v_1" } })).toBeUndefined();
  expect(key("Any", { subject: { id: "o_1" } })).toBeUndefined();
  // The key says it: nothing of the payload has to leave.
  expect(payload("Any", { subject: { type: "order", id: "o_1" } })).toBeUndefined();
});

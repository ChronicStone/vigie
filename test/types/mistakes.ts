// Each of these must not compile, and the sentence of the compiler says what to write instead.
import { defineAction, defineAlert, defineEntity, defineFlow, defineJob, vigie, address, call, click, event, field, gauge, count, metric, ms, page, route, text, type Icon } from "@vigiejs/sdk";
import { z } from "zod";
import { SendInvoice, ShipParcel } from "./shop/app.ts";
import { order } from "./shop/vigie.ts";
import { TakePayment } from "./checkout/app.ts";
import { bank } from "./checkout/events.ts";
import { payment } from "./checkout/vigie.ts";
import { customer } from "./features/events.ts";
import { exported } from "./features/vigie.ts";
import type { Kind, OwnKind } from "../../web/src/kit/pixel.tsx";

class Cart { total() {} }
const { carts } = vigie.events("x", { carts: gauge({ waiting: count() }) });

// @ts-expect-error
page("/basket");
// @ts-expect-error
route("orders.pays");
// @ts-expect-error
route([Cart, "totl"]);
// @ts-expect-error
click("Pay now", { page: "/basket" });
// @ts-expect-error
defineFlow("a", { steps: { paid: { on: route("orders.pay"), id: ({ params }) => params.orderId } } });
// @ts-expect-error
defineFlow("z", { steps: { cart: { on: page("/thanks/:id"), id: ({ params }) => params.id } } });
// @ts-expect-error
defineFlow("b", { steps: { invoiced: { on: SendInvoice, id: ({ payload }) => payload.order } } });
// @ts-expect-error
defineFlow("c", { steps: { paid: route("orders.pay"), shipped: { on: ShipParcel, within: "2 days" } } });
// @ts-expect-error
defineFlow("d", { steps: { paid: route("orders.pay"), cart: Cart } });
// @ts-expect-error a flow follows an entity, a visit or a person
defineFlow("d2", { follow: "order", steps: { paid: route("orders.pay") } });
// @ts-expect-error an event has no outcome, so `keep` needs to know of what
defineAlert("k1", { on: bank.answered, keep: 99 });
// @ts-expect-error a page is not in a request
defineAlert("k2", { on: "queries", per: "page", above: 50 });
// @ts-expect-error every minute is "1m"
address("https://shop.example", { every: "1 minute" });
// @ts-expect-error
defineFlow("e", { steps: { paid: route("orders.pay"), full: carts } });
// @ts-expect-error
defineFlow("f", { steps: { paid: { on: route("orders.pay"), where: { outcome: "ok" } } } });
// @ts-expect-error
defineFlow("g", { steps: { paid: { on: route("orders.pay"), whithin: "2d" } } });
// @ts-expect-error
defineAlert("h", { on: order, where: { step: "payed" }, above: 0 });
// @ts-expect-error
defineAlert("i", { on: page("/cart"), p75: "lpc", above: "2.5s" });
// @ts-expect-error the second one is a page, which has no `lpc`
defineAlert("i2", { on: page("/cart"), dividedBy: { on: page("/pay"), p75: "lpc" }, above: 2 });
// @ts-expect-error
defineAlert("i3", { on: "jobs", dividedBy: { on: "requests", where: { rout: "/pay" } }, above: "5%" });
// @ts-expect-error divided or less, not both
defineAlert("i4", { on: "jobs", dividedBy: { on: "requests" }, minus: { on: "requests" }, above: 5 });
defineAlert("i5", { on: "jobs", where: { outcome: "failed" }, dividedBy: { on: "requests", where: { route: "/pay" }, avg: "duration" }, above: "5%" });
// @ts-expect-error
defineAlert("j", { on: call("api.stripe.com"), p95: "duration", above: "25%" });
// @ts-expect-error
vigie.events("page", { a: event({ n: count() }) });
// @ts-expect-error
vigie.events("k", { a: event({ n: count() }, { icon: "cart" }) });
// @ts-expect-error
field(z.enum(["new", "old"]), { values: { new: "New", odl: "Old" } });
// @ts-expect-error
field(ms(), { good: "less" });
// @ts-expect-error
field(ms(), { owner: "Ada" });

// ── In an app: a payment, a customer, a level ────────────────────────────────────────────────────────────────────────

// @ts-expect-error a value that the schema does not know
bank.answered.emit({ orderId: "o_1", bank: "Nord", result: "refuse" });
// @ts-expect-error a field is missing
bank.answered.emit({ orderId: "o_1", result: "refused" });
// @ts-expect-error a plan nobody has
customer.set({ customerId: "c_1", plan: "pro" });
// @ts-expect-error the payload has `orderId`
defineJob(TakePayment, { title: ({ payload }) => `Payment of ${payload.order}` });
// @ts-expect-error a country does not add up
defineAlert("a", { on: payment, sum: "country", above: 10 });
// @ts-expect-error no limit
defineAlert("b", { on: payment, sum: "total" });
// @ts-expect-error a percentage of an amount means nothing
defineAlert("c", { on: payment, sum: "total", above: "10%" });
// @ts-expect-error nobody pays with cash
defineAlert("d", { on: payment, where: { method: "cash" }, above: 10 });
// @ts-expect-error the field is `customerId`
defineAlert("e", { on: exported, unique: "customer", below: 5 });
// @ts-expect-error an event has no duration
defineAlert("g", { on: bank.answered, p95: "duration", above: "2s" });
// @ts-expect-error a level of nothing
vigie.events("pool", { size: gauge({ worker: text() }) });
// @ts-expect-error who may press it?
defineAction("refund", { handler: () => "Done" });
// @ts-expect-error a unit belongs to the field, not to the words around it
vigie.events("a", { b: event({ n: field(count(), { unit: "rows" }) }) });

// @ts-expect-error a day of the month is a number
defineJob("monthly", { at: "08:00", monthDay: "last" });
// @ts-expect-error what must be beside an id is a field and its value
defineEntity("parcel", { ids: [{ in: "subject.id", when: "parcel" }] });
// @ts-expect-error what was asked of a provider is its operation
defineAlert("bad", { on: "calls", where: { action: "send" }, above: 1, over: "1h" });
// @ts-expect-error one limit
defineAlert("two", { on: "requests", p95: "duration", above: "2s", below: "1s" });
// @ts-expect-error one limit, and a promise is one
defineAlert("three", { on: "requests", keep: 99, above: 3 });
// @ts-expect-error only a job waits
defineAlert("wait", { on: route("orders.pay"), waiting: "oldest", above: "15m" });
// @ts-expect-error what waits is its oldest, or how many
defineAlert("wait2", { on: "jobs", waiting: "longest", above: "15m" });
// @ts-expect-error how many is a number
defineAlert("wait3", { on: "jobs", waiting: "count", above: "15m" });
// @ts-expect-error it measures one thing
defineAlert("wait4", { on: "jobs", waiting: "oldest", p95: "duration", above: "15m" });
// @ts-expect-error a queue does not say the reason
defineAlert("wait5", { on: "jobs", waiting: "oldest", by: "reason", above: "15m" });
// @ts-expect-error a job is in no step
defineAlert("stuck", { on: "jobs", where: { transition: "stuck" }, above: 0 });
// @ts-expect-error of what became so, only "stuck" is known
defineAlert("stuck2", { on: order, where: { transition: "done" }, above: 0 });
// @ts-expect-error a step says what does it
defineFlow("i", { steps: { paid: route("orders.pay"), sent: { on: [] } } });
// @ts-expect-error what ends it has a word
defineFlow("j", { steps: { paid: route("orders.pay") }, ends: [{ on: route("orders.pay") }] });
// @ts-expect-error a level ends nothing
defineFlow("k", { steps: { paid: route("orders.pay") }, ends: [{ on: carts, as: "Full" }] });
// @ts-expect-error the amount of a metric is its value
defineAlert("heap", { on: metric("process.memory.usage"), max: "bytes", above: "410MiB" });
// @ts-expect-error what a metric was sent with starts with @
defineAlert("pool", { on: metric("db.pool.used"), where: { pool: "main" }, max: "value", above: 5 });
// @ts-expect-error a level is no step
defineFlow("h", { steps: { paid: route("orders.pay"), full: metric("db.pool.used") } });
// @ts-expect-error Vigie says the service of every event
vigie.events("c", { d: event({ service: text() }) });

/** Each drawing has its name in the SDK, and each name its drawing, but for those Vigie keeps for itself. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
export const own: OwnKind extends Kind ? true : never = true;
export const drawn: Same<Icon, Exclude<Kind, OwnKind>> = true;

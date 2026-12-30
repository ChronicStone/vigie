/** An app that writes its own declarations, as NestJS does unless told otherwise: each type the SDK gives back has to have a name that can be written. */
import { address, bytes, call, cents, choice, click, count, counter, event, field, flag, gauge, histogram, job, measure, money, ms, page, percent, route, seconds, span, text, defineAction, defineAlert, defineEntity, defineError, defineEvent, defineFlow, defineJob, defineProject, defineRoute, defineScreen, link, vigie } from "@vigiejs/sdk";

export class SendInvoice {
  constructor(readonly payload: { orderId: string }) {}
  async execute() {}
}
export const all = vigie.events("all", { one: event({ a: text(), b: flag(), c: choice(["x"]), d: cents("EUR"), e: money(), f: field(text(), { label: "F" }) }), two: span({ a: ms(), b: seconds() }), three: gauge({ a: percent(), b: measure("dB") }), four: counter({ a: count() }), five: histogram({ a: bytes() }) });
export const customer = vigie.context({ id: text(), plan: choice(["free"]) });
export const order = defineEntity("order", { of: {} as { id: string }, label: "Orders" });
export const invoice = defineJob(SendInvoice, { fields: { total: money("EUR") } });
export const paying = defineRoute("orders.pay", { fields: { note: text() } });
export const said = defineEvent(all.one, { title: "One" });
export const refused = defineError("card_*", {});
export const flow = defineFlow("order", { follow: order, steps: { a: route("orders.pay"), b: SendInvoice } });
export const alert = defineAlert("a", { on: flow, above: 1 });
export const again = defineAction("again", { permission: "tasks:act", input: { order: text() }, handler: () => "Done." });
export const button = again.button({ order: "1" });
export const card = order.card("1");
export const menu = defineScreen("sidebar", (all) => [...all]);
export const out = link("Out", "https://example.com");
export const shop = defineProject("shop", {});
export const things = [address("https://a.example"), call("a"), click("a"), job("a"), page("/"), route("orders.pay")] as const;
export const draft = event({ a: text() });
export const open = all.two.start({ a: 1, b: 1 });
export const telemetry = vigie.test();
export const started = vigie.start({ service: "a", url: "http://a" });

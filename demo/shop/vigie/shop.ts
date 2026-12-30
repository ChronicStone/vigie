import { defineAction, defineEntity, defineError, defineFlow, defineJob, defineProject, defineRoute, defineScreen, link, click, field, job, money, page, text } from "@vigiejs/sdk";
import { findOrder, type Order } from "./orders.ts";

defineProject("comptoir-lune", {
  app: { development: "http://127.0.0.1:5399" },
  names: {
    "api.parcelo.example": "Parcelo",
    "api.parcelo.example:443": "Parcelo",
    "api.paynest.example": "Paynest",
    "api.tallio.example": "Tallio",
    "api.postwing.example": "Postwing",
    "api.pipedeck.example": "Pipedeck",
    "api.taxbox.example": "Taxbox",
    "api.registry.example": "Company register",
  },
  // Webhook and receipt links carry their secret in the path.
  redact: { paths: ["parcelo/webhooks", "receipt-links"] },
});

// ── Entities ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Everything that carries its id is on its page: `order.id` in a job, "order:o_1" as its key. */
export const order = defineEntity("order", {
  label: "Orders",
  of: {} as Order,
  title: ({ number }) => `Order ${number}`,
  columns: ({ total, status, items, customer, paidAt }) => ({ Total: total, Status: status, Articles: items, Customer: customer, Paid: paidAt }),
  fields: { total: money("EUR"), customer: field(text(), { personal: true }), email: field(text(), { personal: true }) },
  link: ({ id }) => `https://admin.comptoir-lune.example/orders/${id}`,
  load: findOrder,
});
export const parcel = defineEntity("parcel", { label: "Parcels" });
export const invoice = defineEntity("invoice", { label: "Invoices" });

// ── What people do ───────────────────────────────────────────────────────────────────────────────────────────────────

export const sendAgain = defineAction("send-receipt-again", {
  label: "Send the receipt again",
  input: { order: text() },
  permission: "tasks:act",
  confirm: "The customer gets the e-mail a second time.",
  handler: async ({ input }) => `The receipt of ${input.order} is on its way.`,
});

// ── Names: what Vigie sees, in our words ────────────────────────────────────────────────────────────────────────────────────

/** Each time an order was paid. */
export const payments = defineJob("paynest.payment.ingest", {
  label: "Orders paid", owner: "Checkout", good: "up", within: "1800ms",
  fields: { "order.id": text(), "order.total": money("EUR"), "paymentIngest.result": text() },
  title: (run) => `Payment of ${run["order.id"]}`,
  columns: (run) => ({ Total: run["order.total"], Paynest: run["paymentIngest.result"] }),
  show: (page, run) => [order.card(run["order.id"]), sendAgain.button({ order: run["order.id"] }), ...page],
});
/** Each time an e-mail to a customer was tried. */
export const receipts = defineJob("receipts.email", { label: "Receipts sent", owner: "Shop", issue: { after: 3 }, fields: { "workspace.accountId": text() } });
export const parcels = defineJob("parcelo.ship", { label: "Parcels shipped", owner: "Logistics", within: "20s" });
export const checkout = defineRoute("POST /v1/orders/:id/checkout", { owner: "Checkout", within: "400ms" });
defineError("CardDeclined", {
  why: "The bank refused the card.",
  fix: "The checkout should ask for another card.",
  show: (page) => [link("Card codes at Paynest", "https://docs.paynest.example/declines"), ...page],
});

// ── What should happen ───────────────────────────────────────────────────────────────────────────────────────────────

export const receipting = defineFlow("receipting", {
  label: "From payment to receipt", follow: order,
  steps: { paid: payments, receipt: { on: job("receipts.render"), within: "10m" } },
});
/** From a payment to a parcel on its way. */
export const fulfilment = defineFlow("order-fulfilment", {
  label: "Order", follow: order, within: "4h",
  steps: {
    paid: { on: payments, within: "30m" },
    receipt: { on: job("receipts.render"), within: "10m", optional: true },
    email: { on: receipts, label: "E-mail", within: "1h", optional: true, beside: true },
    label: { on: job("parcelo.ship"), within: "15m", optional: true, beside: true },
    tax: { on: job("tax.declare"), within: "24h", optional: true, beside: true },
  },
});
export const accounting = defineFlow("billing-sync", {
  label: "Invoice", follow: invoice,
  steps: {
    client: { on: job("tallio.customer.sync"), label: "Client in Tallio", within: "1h" },
    invoice: { on: job("tallio.invoices.sync"), label: "Invoice in Tallio", within: "1h" },
  },
});
/** Where a visit of the shop stops before it pays. */
export const buying = defineFlow("buying", {
  label: "Buying", follow: "visit", within: "1h",
  steps: {
    product: page("/products/:slug"),
    add: { on: click("Add to basket"), label: "Add to basket" },
    basket: page("/basket"),
    pay: { on: click("Pay") },
    paid: checkout,
  },
});

defineScreen("sidebar", (menu) => [menu.home, { Shop: [order, parcel] }, ...menu]);

import { defineAlert, defineFlow, defineJob, click, page, route } from "@vigiejs/sdk";
import { SendInvoice, ShipParcel } from "./app.ts";

/** Many begin, fewer finish. */
export const buying = defineFlow("buying", {
  follow: "visit",
  label: "From product to paid", owner: "Discovery",
  steps: {
    product: page("/products/:slug"),
    basket: click("Add to basket"),
    pay: click("Pay now", { page: "/cart" }),
    paid: { on: route("orders.pay"), where: { outcome: "succeeded" } },
  },
  within: "1h",
});

/** Each order, from paid to delivered. One line per order. */
// The route puts the invoice in a queue, and the invoice the parcel: they are found by themselves. */
export const order = defineFlow("order", {
  label: "Orders", owner: "Payments",
  steps: {
    paid: { on: route("orders.pay"), id: ({ params }) => params.id },
    invoiced: { on: SendInvoice, within: "5m" },
    shipped: { on: ShipParcel, within: "2d" },
    // The carrier calls us back two days later, and nothing links that call to the order but its number.
    delivered: { on: route("carriers.webhook"), id: ({ params }) => params.orderId, within: "5d" },
  },
});

/** A job of the queue, seen without a word. These are for who has never read the code. */
export const parcels = defineJob(ShipParcel, { label: "Parcels sent", description: "The carrier takes the parcel. Once per order.", icon: "queue", good: "up" });

defineAlert("orders-stuck", { label: "Orders that wait", on: order, where: { state: "stuck" }, above: 0, by: "step" });
defineAlert("fewer-buy", { on: buying, share: { reached: "paid" }, below: "2%", over: "1d", atLeast: 500 });
defineAlert("cart-is-slow", { on: page("/cart"), p75: "lcp", above: "2.5s", over: "1h" });

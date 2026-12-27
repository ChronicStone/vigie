/**
 * The case the definitions were designed on. A customer pays, a worker books a courier, the courier collects the parcel.
 * Two ids, and one deadline per courier. The shop is invented.
 */
import { action, dashboard, field, flow, monitor, panel, requests, signal, sql, tasks } from "../../server/builder/index.ts";

export const paid = signal("order.paid", {
  from: requests.where({ route: "/orders/:id/pay", status: { below: 400 } }),
  fields: {
    order: field.id("order.id"),
    total: field.money("order.total", "EUR"),
    carrier: field.choice("order.carrier", ["parcelo", "norpost"]),
    plan: field.choice("customer.plan", ["standard", "vip"]),
    email: field.text("customer.email").personal(),
  },
});
export const shipped = signal("order.shipped", {
  from: tasks.where({ kind: "courier.ship" }),
  fields: { order: field.id("order.id"), parcel: field.id("parcel.id") },
});
/** The courier knows only its parcel. `shipped` carries both ids, so Vigie can walk from one to the other. */
export const collected = signal("parcel.collected", {
  from: requests.where({ route: "/webhooks/courier" }),
  fields: { parcel: field.id("parcel.id"), status: field.text("parcel.status") },
});

export const shipping = flow("shipping", {
  by: "order",
  start: paid,
  steps: {
    shipped: { on: shipped, within: "15m" },
    collected: { on: collected.where({ status: "collected" }), within: { by: "carrier", default: "48h", is: { norpost: "96h" } } },
  },
});
export const offTrack = shipping.where({ state: ["stuck", "failed"] });

export const late = monitor("orders-not-shipped", offTrack.count().by("carrier"), { above: 5, within: "1d", notify: "logistics" });
export const held = monitor("money-held", shipping.stuck.sum("total").by("carrier"), { above: 1000, within: "7d", notify: "logistics" });
export const promise = monitor("shipped-in-a-day", shipping.share({ took: { below: "24h" } }), { keep: 98, over: "30d" });

export const shipAgain = action("ship-again", {
  with: { order: field.id("order.id") },
  ask: { carrier: field.choice("carrier", ["parcelo", "norpost"]) },
  needs: "tasks:act",
  run: async ({ order, carrier }) => {
    const { ok } = await fetch(`https://api.shop.example/admin/orders/${order}/ship`, { method: "POST", body: JSON.stringify({ carrier }) });
    return { ok };
  },
});

export default dashboard("orders", [
  [paid.count(), paid.sum("total"), shipping.stuck.sum("total")],
  shipping,
  [offTrack.count().by("carrier"), panel(paid.sum("total").over(), { as: "area", title: "Paid, in euros" })],
  panel(offTrack.rows("order", "carrier", "total", "step", "why"), { title: "Paid, not on their way", each: ({ order }) => [shipAgain.with({ order })] }),
]);

export const refusals = sql<{ release: string; carrier: string; refused: number }>`
  SELECT release, carrier, countIf(outcome = 'failed') AS refused
  FROM ${shipped} INNER JOIN (SELECT \`order\`, carrier FROM ${paid}) AS p USING (\`order\`)
  GROUP BY release, carrier ORDER BY refused DESC LIMIT 20`;

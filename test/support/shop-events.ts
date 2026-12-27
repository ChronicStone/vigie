/** What the shop of `shop.ts` sends. Each function is one thing that happened. */
import { type Happened } from "./store.ts";

type When = Happened["at"];
type More = Omit<Happened, "at">;
export const pay = (order: string, at: When, more: More = {}): Happened => ({ at, method: "POST", "route.pattern": "/orders/:id/pay", status: 201, durationMs: 50, outcome: "succeeded", "order.id": order, "order.total": 100, "order.carrier": "parcelo", "customer.plan": "standard", ...more });
export const ship = (order: string, at: When, more: More = {}): Happened => ({ at, "task.kind": "courier.ship", outcome: "succeeded", durationMs: 900, "order.id": order, "parcel.id": `p_${order}`, ...more });
export const refuse = (order: string, at: When, reason = "ADDRESS_REFUSED"): Happened => ship(order, at, { outcome: "failed", reason, "parcel.id": undefined });
export const collect = (order: string, at: When, more: More = {}): Happened => ({ at, method: "POST", "route.pattern": "/webhooks/courier", status: 200, durationMs: 12, "parcel.id": `p_${order}`, "parcel.status": "collected", ...more });

const MINUTE = 60_000;

/** 240 orders of one day. The courier refuses some of them, nearly all of them from one carrier. Always the same ones. */
export function aDayOfOrders(now: number) {
  let seed = 7;
  const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  const orders = Array.from({ length: 240 }, (_, i) => {
    const at = now - Math.round(random() * 23 * 60) * MINUTE - 40 * MINUTE;
    const total = Math.round(20 + random() * 400);
    const carrier = random() < 0.3 ? "norpost" : "parcelo";
    const plan = random() < 0.1 ? "vip" : "standard";
    const answeredIn = Math.round(40 + random() * 200);
    const refused = random() < (carrier === "norpost" ? 0.18 : 0.02);
    const shippedIn = refused ? 900 : Math.round(200 + random() * 900);
    return { order: `ord_${1000 + i}`, at, total, carrier, plan, answeredIn, refused, shippedIn };
  });
  const events = orders.flatMap(({ order, at, refused, shippedIn, ...paid }) => {
    const first = pay(order, at, { "order.total": paid.total, "order.carrier": paid.carrier, "customer.plan": paid.plan, durationMs: paid.answeredIn });
    return refused ? [first, refuse(order, at + 2 * MINUTE)] : [first, ship(order, at + 2 * MINUTE, { durationMs: shippedIn }), collect(order, at + 25 * MINUTE)];
  });
  return { orders, events };
}

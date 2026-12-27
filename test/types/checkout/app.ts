import { bank } from "./events.ts";
type Money = { amount: number; currency: "EUR" | "USD" };
declare const paynest: { authorise(order: string): Promise<{ bank: string; result: "accepted" | "refused" | "needs_3ds" }>; capture(order: string): Promise<void> };

export class TakePayment {
  constructor(readonly payload: { orderId: string; country: string; method: "card" | "transfer" | "wallet"; total: Money; coupon?: string }) {}
  async execute() {
    const { orderId } = this.payload;
    const answer = await paynest.authorise(orderId);
    bank.answered.emit({ orderId, ...answer }); // The only line of Vigie in this app.
    if (answer.result === "accepted") await paynest.capture(orderId);
  }
}
export class Refund { constructor(readonly payload: { orderId: string; total: Money; why: "asked" | "broken" | "fraud" }) {} async execute() {} }

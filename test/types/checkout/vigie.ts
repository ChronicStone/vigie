import { vigie, choice, field, money, text } from "@vigiejs/sdk";
import { Refund, TakePayment } from "./app.ts";
import { bank } from "./events.ts";

/** An order is paid. Its amount is in the payload already: it is named here, not sent again. */
export const payment = vigie.job(TakePayment, {
  label: "Orders paid", good: "up", owner: "Payments", within: "30s",
  fields: { total: money("EUR", "USD"), country: text(), method: choice(["card", "transfer", "wallet"]), coupon: text().optional() },
  title: ({ payload }) => `Payment of ${payload.orderId}`,
  columns: ({ payload }) => ({ Total: payload.total.amount, Method: payload.method }),
});
export const refund = vigie.job(Refund, { label: "Refunds", good: "down", fields: { total: money("EUR", "USD"), why: field(choice(["asked", "broken", "fraud"]), { was: "reason", values: { asked: "The customer asked", broken: "It arrived broken", fraud: { label: "Fraud", good: "down" } } }) } });

vigie.alert("nobody-pays", { on: payment, where: { outcome: "succeeded" }, below: 1, over: "30m" });
vigie.alert("bank-refuses", { on: bank.answered, share: { result: "refused" }, above: "25%", over: "15m", atLeast: 20, by: "bank" });
vigie.alert("refunds-of-fraud", { on: refund, where: { why: "fraud" }, above: "usual", over: "1d" });

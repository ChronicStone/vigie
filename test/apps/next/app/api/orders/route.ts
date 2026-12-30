import { cookies } from "next/headers";
import { log, useLogger, withEvlog } from "@/evlog";
import { checkout, customer } from "@/events";
import { inngest } from "@/inngest/client";

export const POST = withEvlog(async (_: Request) => {
  customer.set({ customerId: (await cookies()).get("customer")?.value });
  const order = crypto.randomUUID();
  checkout.paid.emit({ order, total: 42 });
  await inngest.send({ name: "shop/order.paid", data: { order } });
  useLogger().set({ basket: { cups: 2 } });
  log.info({ message: "an order is taken", order });
  return Response.json({ order }, { status: 201 });
});

import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { checkout, customer } from "./events.ts";
import { addJob } from "./jobs.ts";
import { logger } from "./logger.ts";

export const app = new Hono();

app.use(async (c, next) => {
  const customerId = getCookie(c, "customer");
  if (customerId) customer.set({ customerId });
  await next();
});

app.post("/orders", (c) => {
  const order = crypto.randomUUID();
  checkout.paid.emit({ order, total: 42 });
  addJob(order);
  logger.info("an order is taken", { order });
  return c.json({ order }, 201);
});

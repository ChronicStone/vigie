import { vigieHono } from "@vigiejs/sdk/hono";
import { vigie } from "@vigiejs/sdk/worker";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { checkout, customer } from "./events.ts";
import { collect, ship } from "./parcelo.ts";

type Parcel = { order: string; from?: string };
export type Env = { PARCELS: Queue<Parcel>; PARCELO_URL: string; VIGIE_URL: string; VIGIE_KEY?: string };

const app = new Hono<{ Bindings: Env }>();

app.use(vigieHono());
app.use(async (c, next) => {
  const customerId = getCookie(c, "customer");
  if (customerId) customer.set({ customerId });
  await next();
});

app.post("/orders", async (c) => {
  const order = crypto.randomUUID();
  checkout.paid.emit({ order, total: 42 });
  await c.env.PARCELS.send({ order, from: vigie.carrier() });
  vigie.drain({ level: "info", message: "an order is taken", fields: { order } });
  return c.json({ order }, 201);
});

const handlers = {
  fetch: app.fetch,
  async queue(batch, env) {
    for (const message of batch.messages) {
      const { order } = message.body;
      try {
        await vigie.run("parcels.ship", { id: message.id, about: `order:${order}` }, () => ship(env, order));
        message.ack();
      } catch {
        message.retry();
      }
    }
  },
  async scheduled(_controller, env) {
    await vigie.run("parcels.collect", { is: "cron" }, () => collect(env));
  },
} satisfies ExportedHandler<Env, Parcel>;

export default vigie.worker(handlers, (env) => ({ service: "shop-workers", url: env.VIGIE_URL, key: env.VIGIE_KEY }));

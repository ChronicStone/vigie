import "./probe.mjs";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import pino from "pino";

const log = pino(pino.destination(2));
const app = new Hono();
app.get("/orders/:id", async (c) => {
  await shop.wait();
  log.info({ order: c.req.param("id"), items: 3 }, "order read");
  return c.json({ id: c.req.param("id"), rows: shop.rows });
});
// A page that asks its database and its cache for as much as it is told: what one more query costs is what most of an app pays.
if (process.env.SQL_PORT) {
  const [{ default: pg }, { Redis }] = [await import("pg"), await import("ioredis")];
  const [host, options] = ["127.0.0.1", { enableReadyCheck: false }];
  const [sql, redis] = [new pg.Pool({ host, port: Number(process.env.SQL_PORT), user: "shop", database: "shop", max: 4 }), new Redis({ host, port: Number(process.env.REDIS_PORT), ...options })];
  // Bun tells nobody what it loads.
  if (process.env.WITH === "vigie" && process.versions.bun) (await import("@vigiejs/sdk")).vigie.start({ service: "budget", follow: { pg, redis: Redis } });
  app.get("/lines/:sql/:redis", async (c) => {
    for (let i = 0; i < Number(c.req.param("sql")); i++) await sql.query(`select "lines"."id", "lines"."name", "lines"."price", "lines"."sent_at" from "lines" inner join "orders" on "orders"."id" = "lines"."order_id" where "orders"."customer_id" = $1 and "lines"."sort" = ${i % 5} and "lines"."deleted_at" is null order by "lines"."sort" asc limit $2`, [7, 20]);
    for (let i = 0; i < Number(c.req.param("redis")); i++) await redis.get(`shop:orders:${i}:lines:8f2c11d0aa42b7e9`);
    return c.json({ ok: true });
  });
}
if (process.versions.bun) isHere(Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch }).port);
else serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, ({ port }) => isHere(port));

/**
 * One shop that uses as much as one process can: five servers, three ways to a database, two to Redis, three to call somebody
 * else, a queue, and what the app says with OpenTelemetry itself. Some of it is imported and some is required, since a library
 * is followed in both. Nothing here is of Vigie, but the lines of `@vigiejs/sdk` that an app has.
 */
import { createRequire } from "node:module";
import http from "node:http";
import { AsyncResource } from "node:async_hooks";
import { context, metrics, propagation, SpanKind, SpanStatusCode, trace, ROOT_CONTEXT } from "@opentelemetry/api";
import { event, text, vigie } from "@vigiejs/sdk";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import Fastify from "fastify";
import pg from "pg";
import pino from "pino";
import { createClient } from "redis";
import { Queue, Worker } from "bullmq";
import { request as undiciRequest } from "undici";

const require = createRequire(import.meta.url);
const express = require("express");
const Koa = require("koa");
const Redis = require("ioredis");
const knex = require("knex");
const { graphql, buildSchema } = require("graphql");
const DataLoader = require("dataloader");
const { createPool } = require("generic-pool");

const { DATABASE_URL, REDIS_URL, CARRIER_URL } = process.env;
const log = pino({ name: "orders" });
// Open before anything is asked: a request that opens one has one step more, and which one does is chance.
const db = new pg.Pool({ connectionString: DATABASE_URL, max: 2, idleTimeoutMillis: 0 });
await Promise.all([db.query("SELECT pg_sleep(0.1)"), db.query("SELECT pg_sleep(0.1)")]);
const redis = new Redis(REDIS_URL);
const cache = await createClient({ url: REDIS_URL }).connect();
const sql = knex({ client: "pg", connection: DATABASE_URL, pool: { min: 1, max: 1 } });
await sql.raw("SELECT 1");
const { host, port, pathname } = new URL(REDIS_URL);
const connection = { host: host.split(":")[0], port: Number(port), maxRetriesPerRequest: null, db: Number(pathname.slice(1)) };

const orders = vigie.events("orders", { taken: event({ order: text() }) });

// ── What the app says with OpenTelemetry itself ─────────────────────────────────────────────────────────────────────
const tracer = trace.getTracer("shop", "1.4.2");
const meter = metrics.getMeter("shop", "1.4.2");
const sold = meter.createCounter("shop.sold", { description: "What was sold", unit: "{cup}" });
const waiting = meter.createUpDownCounter("shop.waiting", { description: "Orders that wait" });
const weight = meter.createHistogram("shop.weight", { description: "Of a parcel", unit: "g", advice: { explicitBucketBoundaries: [100, 500, 1000] } });
const plain = meter.createHistogram("shop.plain");
const shelf = meter.createGauge("shop.shelf", { unit: "{cup}" });
meter.createObservableGauge("shop.temperature", { unit: "Cel" }).addCallback((result) => result.observe(21.5, { room: "store" }));
meter.createObservableCounter("shop.visits").addCallback((result) => result.observe(7));
meter.createObservableUpDownCounter("shop.balance").addCallback((result) => result.observe(-3, { till: "one" }));

class CardRefused extends Error {
  name = "CardRefused";
  code = "card_refused";
}

async function said() {
  return tracer.startActiveSpan("wrap the cup", { kind: SpanKind.INTERNAL, attributes: { cups: 2, gift: true, words: ["for", "ann"], weight: 1.5, nothing: undefined } }, async (span) => {
    span.setAttribute("paper", "blue").setAttributes({ ribbon: false, sizes: [1, 2, 3] });
    span.addEvent("folded", { times: 3 });
    span.addEvent("bare");
    span.addLink?.({ context: { traceId: "0af7651916cd43dd8448eb211c80319c", spanId: "b7ad6b7169203331", traceFlags: 1 }, attributes: { why: "the same customer" } });
    const child = tracer.startSpan("tie the ribbon", { links: [{ context: span.spanContext(), attributes: { of: "wrap" } }] });
    child.recordException(new CardRefused("No stock"));
    child.setStatus({ code: SpanStatusCode.ERROR, message: "No stock" });
    child.updateName("tie the red ribbon");
    child.end();
    child.setAttribute("too", "late");
    tracer.startSpan("on its own", { root: true, kind: SpanKind.PRODUCER }).end();
    tracer.startSpan("quoted", { startTime: new Date(Date.now() - 50) }).setStatus({ code: SpanStatusCode.OK }).end(new Date());
    await context.with(context.active().setValue(Symbol.for("shop"), 1), () => new Promise((next) => setTimeout(next, 5)));
    const known = trace.getActiveSpan() === span;
    span.setAttribute("still", known);
    sold.add(2, { cup: "blue" });
    sold.add(1, { cup: "red" });
    sold.add(3, { cup: "blue" });
    waiting.add(4);
    waiting.add(-1);
    for (const one of [50, 100, 700, 5000]) weight.record(one, { by: "post" });
    for (const one of [0, 3, 80, 12000]) plain.record(one);
    shelf.record(12, { cup: "blue" });
    shelf.record(9, { cup: "blue" });
    span.end();
    return { known, sampled: span.spanContext().traceFlags, recording: span.isRecording() };
  });
}

const { logs } = await import("@opentelemetry/api").catch(() => ({}));
function logged() {
  const own = logs?.getLogger("shop", "1.4.2");
  own?.emit({ severityNumber: 9, severityText: "INFO", body: "a cup is wrapped", attributes: { cups: 2, size: { wide: 3, tall: [1, 2] } } });
  own?.emit({ severityNumber: 17, severityText: "ERROR", body: { what: "a cup broke", count: 1 }, attributes: { "exception.type": "Error" }, eventName: "cup.broke" });
}

// ── What each address does ──────────────────────────────────────────────────────────────────────────────────────────
const schema = buildSchema("type Query { cup(id: Int): Cup } type Cup { id: Int name: String }");
const get = (url, options = {}) => new Promise((done, failed) => http.get(url, options, (answer) => answer.resume().on("end", () => done(answer.statusCode))).on("error", failed));
const does = {
  async sql() {
    await db.query("SELECT 1 AS one");
    await db.query("SELECT $1::text AS name", ["ann"]);
    const client = await db.connect();
    await client.query({ name: "cups", text: "SELECT $1::int + 1 AS cups", values: [4] });
    // Not by the pool, which closes a connection that had an error.
    const wrong = await client.query("SELECT * FROM nowhere").catch((error) => error.code);
    client.release();
    return wrong;
  },
  async knex() {
    const rows = await sql.select(sql.raw("? as cup", ["blue"]));
    return rows[0].cup;
  },
  async redis() {
    await redis.set("session:8f2c", "ann");
    await redis.multi().get("session:8f2c").incr("visits").exec();
    await cache.set("cart:1", "2");
    await cache.multi().get("cart:1").exec();
    return redis.call("NOPE").catch((error) => error.name);
  },
  async calls() {
    const answers = [];
    answers.push((await fetch(`${CARRIER_URL}/labels/7?key=s3cret`)).status);
    answers.push((await fetch(`${CARRIER_URL}/refused`, { method: "POST", body: "{}" })).status);
    answers.push((await fetch(`${CARRIER_URL}/broken`)).status);
    answers.push(await fetch("http://127.0.0.1:50009/away").catch((error) => error.cause?.code ?? error.code));
    answers.push(await get(`${CARRIER_URL}/labels/8`));
    answers.push(await get(`${CARRIER_URL}/broken`));
    answers.push(await get("http://127.0.0.1:50009/away").catch((error) => error.code));
    const { statusCode, body } = await undiciRequest(`${CARRIER_URL}/labels/9`);
    await body.dump();
    return [...answers, statusCode];
  },
  async graphql() {
    return (await graphql({ schema, source: "query Cup { cup(id: 3) { id name } }", rootValue: { cup: ({ id }) => ({ id, name: "blue" }) } })).data;
  },
  async pools() {
    const loader = new DataLoader(async (ids) => ids.map((id) => id * 2));
    const pool = createPool({ create: async () => ({}), destroy: async () => {} }, { max: 1 });
    pool.release(await pool.acquire());
    await pool.drain();
    return loader.loadMany([1, 2]);
  },
  said,
  async logs() {
    log.info({ order: 7 }, "an order is read");
    log.error({ err: new CardRefused("The card is refused") }, "it was not paid");
    orders.taken.emit({ order: "o_7" });
    logged();
    return "logged";
  },
  async carried() {
    const to = {};
    propagation.inject(context.active(), to);
    const back = propagation.extract(ROOT_CONTEXT, to);
    const bound = AsyncResource.bind(() => trace.getActiveSpan()?.spanContext().spanId);
    return { keys: Object.keys(to).sort(), same: trace.getSpanContext(back)?.spanId === trace.getActiveSpan()?.spanContext().spanId, bound: bound() === trace.getActiveSpan()?.spanContext().spanId, baggage: propagation.getActiveBaggage()?.getAllEntries().map(([name, { value }]) => `${name}=${value}`) };
  },
  async queue() {
    const done = new Promise((next) => worker.once("completed", next));
    await queue.add("ship", { order: 7 }, { removeOnComplete: true });
    await done;
    return "shipped";
  },
  async fails() {
    throw new CardRefused("The bank does not answer");
  },
};
const run = (name) => does[name]();

const queue = new Queue("parcels", { connection });
const worker = new Worker("parcels", async (job) => vigie.run("parcels.ship", { id: job.id, queue: "parcels", attempt: 1 }, async () => void (await db.query("SELECT 2 AS shipped"))), { connection });

// ── Five servers ────────────────────────────────────────────────────────────────────────────────────────────────────
const web = express();
web.get("/does/:what", async (request, response) => response.json(await run(request.params.what)));
web.use((error, _request, response, _next) => response.status(500).json({ error: error.message }));

const fast = Fastify();
fast.get("/does/:what", async ({ params }) => run(params.what));

const koa = new Koa();
koa.silent = true;
koa.use(async function asks(ctx) {
  ctx.body = await run(ctx.path.split("/")[2]);
});

const hono = new Hono();
hono.get("/does/:what", async (c) => c.json(await run(c.req.param("what"))));

const bare = http.createServer((request, response) => {
  if (request.url === "/health") return void response.end("ok");
  if (request.url === "/thrown") throw new CardRefused("Thrown in the handler");
  if (request.url === "/late") {
    let body = "";
    request.on("data", (part) => (body += part));
    return void request.on("end", () => response.end(JSON.stringify({ size: body.length, inside: Boolean(trace.getActiveSpan()) })));
  }
  if (request.url === "/refused") return void response.writeHead(422).end("no");
  run(request.url.split("/")[2]).then((answer) => response.end(JSON.stringify(answer)), (error) => response.writeHead(500).end(error.message));
});
process.on("uncaughtException", (error) => error instanceof CardRefused || (console.error(error), process.exit(1)));

const listens = (server) => new Promise((done) => server.once("listening", () => done(server.address().port)));
// A worker that does not listen yet hears of a job some seconds later.
await worker.waitUntilReady();
const ports = {
  express: await listens(web.listen(0, "127.0.0.1")),
  fastify: Number(new URL(await fast.listen({ port: 0, host: "127.0.0.1" })).port),
  koa: await listens(koa.listen(0, "127.0.0.1")),
  hono: await listens(serve({ fetch: hono.fetch, port: 0, hostname: "127.0.0.1" })),
  bare: await listens(bare.listen(0, "127.0.0.1")),
};
console.log(`HERE ${JSON.stringify(ports)}`);

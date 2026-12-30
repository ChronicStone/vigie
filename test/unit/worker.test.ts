/** A Worker as Cloudflare calls it. The real one, with its queue and its clock, is `test/apps/workers`. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Hono } from "hono";
import { vigieHono } from "../../sdk/in-hono.ts";
import { connect, type Wire } from "../../sdk/runtime.ts";
import { vigie } from "../../sdk/worker.ts";
import { standIn } from "../fixtures/traces.ts";

type Line = Record<string, any>;
let lines: Line[] = [];
let stop = () => {};
const listen = () => connect({ version: "test", side: "server", emit() {}, begin: () => ({ within: (work) => work(), step: (_, work) => work(), end() {} }), measure() {}, record: (event: Wire) => void lines.push(event) }, true);
beforeEach(() => {
  lines = [];
  stop = listen();
});
afterEach(() => stop());
const ended = () => lines.filter(({ action, span }) => action !== "task.started" && !span);

const env = { URL: "" };
const context = () => {
  const left: Promise<unknown>[] = [];
  return { left, waitUntil: (promise: Promise<unknown>) => void left.push(promise) };
};
const said: string[] = [];
const messages = (...all: { id: string; body?: object; attempts?: number }[]) => ({
  queue: "parcels",
  messages: all.map(({ id, body = {}, attempts = 1 }) => ({ id, body, attempts, ack: () => void said.push(`ack ${id}`), retry: () => void said.push(`retry ${id}`) })),
  ackAll: () => void said.push("ack all"),
  retryAll: () => void said.push("retry all"),
});
type Batch = ReturnType<typeof messages>;
const queue = (work: (batch: Batch) => unknown) => vigie.worker({ queue: async (batch: Batch, _env: typeof env, _context: unknown) => void (await work(batch)) }, () => ({ service: "shop" })).queue;

test("only what a Worker has is followed, and the rest is as it was", () => {
  const email = () => {};
  const all = vigie.worker({ fetch: () => new Response(), email }, () => ({ service: "shop" }));
  expect(Object.keys(all)).toEqual(["fetch", "email"]);
  expect(all.email).toBe(email);
});

test("a request says its route and what it was answered, and keeps nothing of its address without one", async () => {
  const app = new Hono();
  app.use(vigieHono());
  app.get("/orders/:id", (c) => c.text("ok"));
  app.get("/broken/:id", () => { throw new TypeError("it broke"); });
  app.onError((_, c) => c.text("no", 500));
  const { fetch } = vigie.worker({ fetch: (request: Request) => app.fetch(request) }, () => ({ service: "shop" })) as { fetch: (...given: unknown[]) => Promise<Response> };
  const ask = (path: string) => fetch(new Request(`https://shop.example${path}`, { headers: { traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01` } }), env, context()).then(({ status }) => status);
  expect([await ask("/orders/7"), await ask("/broken/7"), await ask("/nobody/ada@shop.example")]).toEqual([200, 500, 404]);
  expect(lines.map(({ operation, status, error, trace_id: trace }) => [operation, status, error?.message, trace])).toEqual([
    ["GET /orders/:id", 200, undefined, "a".repeat(32)],
    ["GET /broken/:id", 500, "it broke", "a".repeat(32)],
    [undefined, 404, undefined, "a".repeat(32)],
  ]);
  expect(JSON.stringify(lines)).not.toContain("ada@");
});

test("what a Worker throws is what its caller gets, and the request is a failure", async () => {
  const mine = new Error("no database");
  const { fetch } = vigie.worker({ fetch: async (_: Request, __: typeof env, ___: unknown): Promise<Response> => { throw mine; } }, () => ({ service: "shop" }));
  await expect(fetch(new Request("https://shop.example/"), env, context())).rejects.toBe(mine);
  expect(lines[0]).toMatchObject({ status: 500, outcome: "failed", error: { message: "no database" } });
});

test("each message of a batch is a run with its own try, its own time and who asked for it", async () => {
  let from: string | undefined;
  vigie.run("orders.pay", () => void (from = vigie.carrier()));
  const { trace_id: asker } = ended()[0]!;
  said.length = lines.length = 0;
  await queue(async (batch) => {
    for (const message of batch.messages) {
      const work = async () => { if (message.id === "m2") throw new Error("Busy"); };
      await vigie.run("parcels.ship", { id: message.id }, work).then(message.ack, message.retry);
    }
  })(messages({ id: "m1", body: { order: "o1", from } }, { id: "m2", attempts: 2 }), env, context());
  expect(said).toEqual(["ack m1", "retry m2"]);
  expect(ended().map(({ operation, task, outcome, taskOutcome, cause }) => [operation, task.id, task.attempt, task.queue, outcome, taskOutcome?.last, cause?.trace_id])).toEqual([
    ["parcels.ship", "m1", 1, "parcels", "succeeded", undefined, asker],
    // Whether it was the last time, its queue does not say.
    ["parcels.ship", "m2", 2, "parcels", "failed", "unknown", undefined],
  ]);
  expect(ended()[1]!.error).toMatchObject({ message: "Busy" });
  expect(ended().every(({ durationMs }) => typeof durationMs === "number")).toBe(true);
});

test("without a word of the app, a message ends as its queue takes it, and the time of a batch is that of none", async () => {
  said.length = 0;
  await queue((batch) => (batch.messages[0]!.retry(), batch.retryAll(), batch.ackAll()))(messages({ id: "m1" }, { id: "m2" }), env, context());
  await queue(() => {})(messages({ id: "m3" }), env, context());
  const mine = new RangeError("the batch broke");
  await expect(queue((batch) => { batch.messages[0]!.ack(); throw mine; })(messages({ id: "m4" }, { id: "m5" }), env, context())).rejects.toBe(mine);
  expect(said).toEqual(["retry m1", "retry all", "ack all", "ack m4"]);
  expect(ended().map(({ task, outcome, durationMs }) => [task.id, outcome, typeof durationMs])).toEqual([["m1", "retry", "object"], ["m2", "retry", "object"], ["m3", "succeeded", "number"], ["m4", "succeeded", "object"], ["m5", "failed", "object"]]);
});

test("a cron has the name that the app gives it, and is one run", async () => {
  const { scheduled } = vigie.worker({ scheduled: async (_: { cron: string }, __: typeof env, ___: unknown) => vigie.run("reports.nightly", { is: "cron" }, async () => {}) }, () => ({ service: "shop" }));
  await scheduled({ cron: "0 6 * * *" }, env, context());
  expect(ended().map(({ operation, outcome }) => [operation, outcome])).toEqual([["reports.nightly", "succeeded"]]);
});

test("each request sends what was said in it, and what is said after its answer, with no timer", async () => {
  stop();
  const vigieThere = standIn();
  const timer = globalThis.setTimeout;
  let timers = 0;
  globalThis.setTimeout = ((...given: Parameters<typeof timer>) => (timers++, timer(...given))) as never;
  try {
    const { fetch } = vigie.worker({ async fetch(_: Request, __: typeof env, here: ReturnType<typeof context>) { here.waitUntil(Bun.sleep(20).then(() => vigie.run("mails.send", () => {}))); return new Response("ok"); } }, (of) => ({ service: "shop", url: of.URL }));
    const here = context();
    await fetch(new Request("https://shop.example/"), { URL: vigieThere.url }, here);
    await Promise.all(here.left);
    expect(vigieThere.events.map((event) => (event as Line).operation ?? (event as Line).method)).toEqual(["GET", "mails.send"]);
    expect(timers).toBe(0);
  } finally {
    globalThis.setTimeout = timer;
    await vigieThere.stop();
    stop = () => {};
  }
});

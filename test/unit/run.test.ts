import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { choice, vigie } from "../../sdk/index.ts";
import { noteStep } from "../../sdk/calls.ts";
import { defineAdapter } from "../../sdk/host.ts";
import { weFollow } from "../../sdk/place.ts";
import { openLog } from "../../sdk/recorder.ts";
import { connect, shared, type Wire } from "../../sdk/runtime.ts";

const customer = vigie.context({ tier: choice(["free", "team"]) });
let lines: Record<string, any>[] = [];
let stop = () => {};
beforeEach(() => {
  lines = [];
  stop = connect({ version: "test", side: "server", emit() {}, begin: () => ({ within: (work) => work(), step: (_, work) => work(), end() {} }), measure() {}, record: (event: Wire) => void lines.push(event) }, true);
});
afterEach(() => stop());
const ended = () => lines.filter(({ action }) => action !== "task.started");

test("run gives back what the work gives, at once or later, and throws what it throws", async () => {
  expect(vigie.run("a", () => 7)).toBe(7);
  expect(await vigie.run("a", { is: "cron" }, async () => 8)).toBe(8);
  const mine = Object.assign(new Error("closed"), { code: "E_CLOSED" });
  expect(() => vigie.run("a", () => { throw mine; })).toThrow(mine);
  await expect(vigie.run("a", async () => { throw mine; })).rejects.toBe(mine);
  expect(ended().map(({ outcome }) => outcome)).toEqual(["succeeded", "succeeded", "failed", "failed"]);
  // Nobody said that it was the last try.
  expect(ended()[2]!.taskOutcome).toMatchObject({ code: "E_CLOSED", last: "unknown" });
});

test("a run inside another one is a run, and what it says is its own", async () => {
  await vigie.run("outer", { id: "1" }, async () => {
    await vigie.run("inner", { id: "2" }, async () => {});
    await vigie.run("broken", { id: "3" }, () => Promise.reject(new Error("no"))).catch(() => {});
  });
  expect(ended().map(({ operation, task, outcome }) => [operation, task.id, outcome])).toEqual([["inner", "2", "succeeded"], ["broken", "3", "failed"], ["outer", "1", "succeeded"]]);
});

test("a promise that the app keeps is given back itself, and a query that begins when it is waited for runs once", async () => {
  const mine = Object.assign(Promise.resolve(7), { cancel() {} });
  expect(vigie.run("a", () => mine)).toBe(mine);
  expect(vigie.call("Mail", { operation: "send" }, () => mine)).toBe(mine);
  let times = 0;
  // oxlint-disable-next-line unicorn/no-thenable -- As Drizzle and Knex have it.
  const query = { then: (...how: Parameters<Promise<number[]>["then"]>) => (times++, Promise.resolve([1]).then(...how)) };
  expect(await vigie.run("a", () => query)).toEqual([1]);
  expect(times).toBe(1);
});

test("a message of a queue that nothing follows says its try, who asked, and what the app did with it", async () => {
  let from: string | undefined;
  vigie.run("orders.pay", { id: "r1" }, () => { customer.set({ tier: "team" }); from = vigie.carrier(); });
  const message = { queue: "shipping", id: "p1", attempt: 2, about: "order:7781", from, last: true };
  const at = new Date("2027-01-04T06:00:00Z");
  await vigie.run("parcels.ship", message, async (run) => run.retry("CARRIER_CLOSED", { at }));
  await vigie.run("parcels.ship", message, async (run) => run.skip("PICKED_UP"));
  await vigie.run("parcels.ship", message, () => Promise.reject(new Error("no"))).catch(() => {});
  const [pay, later, skipped, failed] = ended();
  expect(later).toMatchObject({ operation: "parcels.ship", outcome: "retry", tier: "team", cause: { trace_id: pay!.trace_id }, task: { id: "p1", attempt: 2, queue: "shipping", key: "order:7781", retryAt: at.toISOString() }, taskOutcome: { type: "RETRY", code: "CARRIER_CLOSED" } });
  expect(skipped).toMatchObject({ outcome: "skipped", taskOutcome: { code: "PICKED_UP" } });
  expect(failed!.taskOutcome).toEqual({ type: "FAILED", code: "Error", reason: "no" });
});

test("a worker that never reads the definition of a context still says it of its jobs, and of the jobs that those ask for", () => {
  let from: string | undefined;
  vigie.run("orders.pay", { id: "r1" }, () => { customer.set({ tier: "team" }); from = vigie.carrier(); });
  // The worker is another process, and nothing in it reads the file where this is defined.
  const { carried } = shared();
  const defined = [...carried];
  carried.clear();
  vigie.run("parcels.ship", { id: "p1", from }, () => { from = vigie.carrier(); });
  vigie.run("parcels.tell", { id: "t1", from }, () => {});
  for (const [name, read] of defined) carried.set(name, read);
  expect(ended().map(({ operation, tier }) => [operation, tier])).toEqual([["orders.pay", "team"], ["parcels.ship", "team"], ["parcels.tell", "team"]]);
});

test("one inside another is a run of its own, for the same customer and in the same trace", () => {
  vigie.run("outer", { is: "command" }, () => {
    customer.set({ tier: "free" });
    vigie.run("inner", { id: "i" }, () => {});
  });
  const [inner, outer] = ended();
  expect(outer).toMatchObject({ operation: "command.run", tier: "free" });
  expect(inner).toMatchObject({ operation: "inner", tier: "free", trace_id: outer!.trace_id });
  expect(inner).not.toHaveProperty("cause");
});

test("in a job whose queue is followed, it says more of that run and makes no second one", () => {
  const queue = defineAdapter({ name: "press-queue", version: 1 });
  const job = queue.run({ name: "SendInvoice", id: "s1", attempt: 1 });
  job.within(() => {
    vigie.run("invoices.send", { about: "order:1" }, (run) => run.skip("PAID_ALREADY"));
    // The next one in it is something else.
    vigie.run("invoices.archive", () => {});
  });
  job.done();
  expect(ended()).toMatchObject([{ operation: "invoices.archive" }, { operation: "invoices.send", outcome: "skipped", task: { kind: "invoices.send", id: "s1", attempt: 1, key: "order:1" }, taskOutcome: { code: "PAID_ALREADY" } }]);
});

test("what was refused says so, by itself and in a job whose queue is followed, and what is thrown goes on", () => {
  const mine = new Error("Another account");
  const refused = () => vigie.run("results.store", { id: "r1", last: true }, (run) => { run.deny("ACCOUNT_MISMATCH"); throw mine; });
  expect(refused).toThrow(mine);
  const job = defineAdapter({ name: "press-queue", version: 1 }).run({ name: "StoreResult", id: "s1", attempt: 1 });
  expect(() => job.within(refused)).toThrow(mine);
  job.failed(mine, { last: true });
  const quiet = defineAdapter({ name: "press-queue", version: 1 }).run({ name: "StoreResult", id: "s2", attempt: 1 });
  quiet.within(() => vigie.run("results.store", (run) => run.deny("ACCOUNT_MISMATCH")));
  quiet.done();
  const said = { operation: "results.store", outcome: "denied", reason: "ACCOUNT_MISMATCH" };
  expect(ended()).toMatchObject([{ ...said, level: "warn", taskOutcome: { type: "FAILED", code: "ACCOUNT_MISMATCH" } }, { ...said, level: "warn", task: { id: "s1" }, taskOutcome: { type: "FAILED", code: "ACCOUNT_MISMATCH" } }, { ...said, taskOutcome: { type: "SUCCEEDED" } }]);
  for (const one of ended()) expect(one).not.toHaveProperty("error");
});

test("call gives back what the work gives, and says what the app made of the answer", async () => {
  const sent = await vigie.call("Mail", { operation: "send", outcome: ({ accepted }) => (accepted.length ? "ok" : { failed: "REFUSED" }) }, async () => ({ accepted: ["x"] }));
  expect(sent).toEqual({ accepted: ["x"] });
  vigie.call("Mail", { operation: "send", outcome: () => ({ failed: "REFUSED" }) }, () => 1);
  // One that throws is as one that is not there.
  expect(vigie.call("Mail", { operation: "send", outcome: () => { throw new Error("mine"); } }, () => 2)).toBe(2);
  expect(() => vigie.call("Mail", { operation: "send" }, () => { throw new TypeError("no socket"); })).toThrow("no socket");
  vigie.call("Mail", { operation: "send", status: 250, durationMs: 40 });
  expect(lines.map((line) => [line["provider.answer"], line["error.type"], line.failed])).toEqual([["ok", undefined, false], ["failed", "REFUSED", true], ["answered", undefined, false], ["failed", "TypeError", true], [undefined, undefined, false]]);
  expect(lines[4]).toMatchObject({ span: "Mail send", durationMs: 40, "http.response.status_code": 250 });
});

test("an answer that the app waits for is no failure, thrown or not, and keeps its status", async () => {
  const answers = (status: number) => () => { throw Object.assign(new Error("Not ready"), { response: { status } }); };
  const read = { operation: "insights.get", expected: [404] };
  expect(() => vigie.call("Mail", read, answers(404))).toThrow("Not ready");
  expect(() => vigie.call("Mail", read, answers(500))).toThrow("Not ready");
  // The app has the last word on an answer that it has read.
  vigie.call("Mail", { ...read, outcome: () => ({ failed: "EMPTY" }) }, () => null);
  vigie.call("Mail", { ...read, status: 404, durationMs: 4 });
  vigie.call("Mail", { ...read, status: 410, durationMs: 4 });
  expect(lines.map((line) => [line["http.response.status_code"], line["provider.answer"], line["error.type"], line.failed])).toEqual([[404, "ok", undefined, false], [500, undefined, "Error", true], [undefined, "failed", "EMPTY", true], [404, "ok", undefined, false], [410, undefined, undefined, true]]);
});

test("the event of the work counts its calls", () => {
  vigie.run("a", () => {
    vigie.call("Parcelo", { operation: "labels.create", status: 201, durationMs: 40 });
    vigie.call("Parcelo", { operation: "labels.void", status: 404, durationMs: 2 });
  });
  expect(ended().at(-1)).toMatchObject({ Parcelo: { remote: { requestCount: 2, durationMs: 42, lastOperation: "labels.void", lastStatus: 404 } } });
});

const sent = new InMemorySpanExporter();
afterAll(() => { weFollow(false); for (const each of [context, trace]) each.disable(); });
test("with a host, a call that was seen by itself is named, and the token before it stays its own", async () => {
  for (const each of [context, trace]) each.disable();
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [{ onStart: (span, around) => noteStep(span, openLog(), around), onEnd() {}, forceFlush: async () => {}, shutdown: async () => {} }, new SimpleSpanProcessor({ exporter: sent })] }));
  weFollow(true);
  const host = "api.parcelo.example";
  /** What follows `fetch` by itself makes of one. */
  const ask = async (method: string, status = 200) => {
    const span = trace.getTracer("undici").startSpan(method, { kind: 2, attributes: { "http.request.method": method, "server.address": host } });
    await Bun.sleep(1);
    span.setAttribute("http.response.status_code", status);
    span.end();
  };
  const label = () => vigie.call("Parcelo", { operation: "labels.create", host }, async () => { await ask("POST token"); await ask("POST label", 201); });
  await vigie.run("ship", { id: "1" }, () => Promise.all([label(), label()]));
  expect(sent.getFinishedSpans().map(({ name }) => name).toSorted()).toEqual(["POST token", "POST token", "Parcelo labels.create", "Parcelo labels.create", "task ship"]);
  sent.reset();
  // Nothing saw this one, and this one has no host.
  vigie.call("Parcelo", { operation: "track", host }, () => 1);
  await vigie.call("Parcelo", { operation: "track" }, () => ask("GET"));
  const [first, inside, second] = sent.getFinishedSpans();
  expect([first!.name, inside!.name, second!.name]).toEqual(["Parcelo track", "GET", "Parcelo track"]);
  expect(inside!.parentSpanContext!.spanId).toBe(second!.spanContext().spanId);
});

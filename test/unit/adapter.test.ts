import { afterEach, beforeEach, expect, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { carrier, closed, connectApp, type Emit, opened, type Started } from "../../sdk/app.ts";
import { choice, event, money, ms, span, text, vigie } from "../../sdk/index.ts";
import { shared } from "../../sdk/runtime.ts";

/** An event of a request or a run, as evlog keeps it. */
function logOf(fields: Record<string, unknown>) {
  let all = fields;
  return { getContext: () => all, set: (more: Record<string, unknown>) => void (all = { ...all, ...more }) };
}
const storage = new AsyncLocalStorage<ReturnType<typeof logOf>>();
const sent: Parameters<Emit>[] = [];
let trace: string | undefined;
let app: Started;
beforeEach(() => {
  shared().contexts.clear();
  shared().carried.clear();
  shared().held.length = 0;
  sent.length = 0;
  trace = undefined;
  app = connectApp({ service: "api", current: () => storage.getStore(), traced: () => (trace ? { traceId: trace, spanId: "s1" } : {}), emit: (...one) => void sent.push(one) });
});
afterEach(() => app.stop());

const bank = vigie.events("bank", { answered: event({ order: text() }), charge: span({ total: money("EUR"), answer: ms().optional() }) });

test("an event knows the request it is in, and the run and who asked for that run, in another process and days later", async () => {
  const customer = vigie.context({ customerId: text(), plan: choice(["free", "team"]) });
  const request = logOf({ requestId: "r1", user: { id: 7 }, plan: "written by the app" });
  let packed: string | undefined;
  trace = "t1";
  await storage.run(request, async () => {
    customer.set({ customerId: "c1", plan: "team" });
    await Bun.sleep(1);
    bank.answered.emit({ order: "o_1" });
    packed = carrier();
  });
  closed(request);
  // What the app wrote itself on its event is not written over.
  expect(request.getContext()).toEqual({ requestId: "r1", user: { id: 7 }, plan: "written by the app", customerId: "c1" });

  const job = logOf({ task: { kind: "SendInvoice", id: "42", attempt: 2, queue: "mail" } });
  opened(job, packed);
  trace = "t2";
  let second: string | undefined;
  storage.run(job, () => { bank.answered.emit({ order: "o_2" }); second = carrier(); });
  closed(job);
  expect(job.getContext()).toMatchObject({ cause: { trace_id: "t1", root_id: "t1" }, user: { id: "7" }, customerId: "c1", plan: "team" });
  // The first request is still known two jobs further.
  const last = logOf({ task: { kind: "Archive", id: "1" } });
  opened(last, second);
  expect(last.getContext()).toMatchObject({ cause: { trace_id: "t2", root_id: "t1" }, user: { id: "7" } });

  expect(sent.map(([one]) => one)).toEqual([
    { operation: "bank.answered", "vigie.is": "event", order: "o_1", "user.id": "7", "request.id": "r1", traceId: "t1", spanId: "s1" },
    { operation: "bank.answered", "vigie.is": "event", order: "o_2", "user.id": "7", "run.kind": "SendInvoice", "run.id": "42", "run.attempt": 2, "run.queue": "mail", "cause.trace_id": "t1", "cause.root_id": "t1", traceId: "t2", spanId: "s1" },
  ]);
});

test("a queue that keeps only the trace still says who caused the run, and a run of a clock has no cause", () => {
  const job = logOf({ task: { kind: "a" } });
  opened(job, undefined, "t1");
  expect(job.getContext().cause).toEqual({ trace_id: "t1", root_id: "t1" });
  const clock = logOf({ task: { kind: "a" } });
  opened(clock, undefined, null);
  closed(clock);
  expect(clock.getContext()).toEqual({ task: { kind: "a" } });
});

test("a hundred requests at once keep their own customer", async () => {
  const customer = vigie.context({ customerId: text() });
  const all = await Promise.all(Array.from({ length: 100 }, (_, i) => {
    const log = logOf({ requestId: `r${i}` });
    return storage.run(log, async () => {
      await Bun.sleep(i % 7);
      customer.set({ customerId: `c${i}` });
      await Bun.sleep(i % 5);
      closed(log);
      return log.getContext();
    });
  }));
  expect(all).toEqual(all.map((_, i) => ({ requestId: `r${i}`, customerId: `c${i}` })));
});

test("a span says how long it took and what it threw, and outside everything an event is only itself", async () => {
  await expect(bank.charge.run({ total: 12 }, () => Promise.reject(new Error("no bank")))).rejects.toThrow("no bank");
  bank.answered.emit({ order: "o_1" });
  const [[charge, how], [alone]] = sent as [Parameters<Emit>, Parameters<Emit>];
  expect(charge).toMatchObject({ operation: "bank.charge", total: 12, "total.currency": "EUR", outcome: "failed", error: { message: "no bank" } });
  expect(how).toEqual({ level: "error", durationMs: expect.any(Number) });
  expect(alone).toEqual({ operation: "bank.answered", "vigie.is": "event", order: "o_1" });
});

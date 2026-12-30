import { expect, test } from "bun:test";
import { count, event, vigie } from "../../sdk/index.ts";
import { defineAdapter, logOf, lose } from "../../sdk/host.ts";
import { outageOf } from "../../sdk/losses.ts";
import { connect } from "../../sdk/runtime.ts";

const cart = vigie.events("cart", { opened: event({ items: count() }) });
const host = defineAdapter({ name: "shop-queue", version: 1 });

test("vigie.test() hears the runs, the calls and the requests beside the events", async () => {
  using telemetry = vigie.test();
  const request = host.request({ method: "POST", headers: new Headers() });
  await request.within(async () => {
    cart.opened.emit({ items: 2 });
    await vigie.call("Mail", { operation: "send", outcome: () => ({ failed: "NO_SUCH_BOX" }) }, async () => {});
  });
  request.end({ route: "/orders", status: 201 });
  await expect(vigie.run("parcels.ship", { queue: "shipping", id: "p_1", attempt: 2, last: true }, () => Promise.reject(Object.assign(new RangeError("Closed"), { code: "E_CLOSED" })))).rejects.toThrow("Closed");
  vigie.run("reports.nightly", { is: "cron" }, (run) => run.skip("NOTHING_NEW"));

  expect(telemetry.of(cart.opened)).toEqual([{ items: 2 }]);
  expect(telemetry.requests).toMatchObject([{ method: "POST", route: "/orders", status: 201, event: { outcome: "succeeded" } }]);
  expect(telemetry.calls).toMatchObject([{ provider: "Mail", operation: "send", outcome: "failed", reason: "NO_SUCH_BOX" }]);
  expect(telemetry.runs).toMatchObject([
    { is: "job", name: "parcels.ship", id: "p_1", queue: "shipping", attempt: 2, outcome: "failed", last: true, event: { error: { name: "RangeError", message: "Closed", code: "E_CLOSED", stack: expect.stringContaining("listened.test.ts") } } },
    { is: "cron", name: "reports.nightly", outcome: "skipped", reason: "NOTHING_NEW" },
  ]);
  telemetry.clear();
  expect([telemetry.runs, telemetry.calls, telemetry.requests, telemetry.of(cart.opened)]).toEqual([[], [], [], []]);
});

test("an event says its level, as the one that is sent does", () => {
  using telemetry = vigie.test();
  const [fine, slow] = [host.run({ name: "mail.send" }), host.run({ name: "mail.send" })];
  fine.done();
  logOf(slow)!.setLevel("warn");
  slow.done();
  host.run({ name: "mail.send" }).failed(new Error("Closed"));
  const request = host.request({ method: "GET", headers: new Headers() });
  request.end({ route: "/", status: 500, error: new Error("Closed") });
  expect(telemetry.runs.map(({ event }) => event.level)).toEqual(["info", "warn", "error"]);
  expect(telemetry.requests.map(({ event }) => event.level)).toEqual(["error"]);
  expect(telemetry.lines).toEqual([]);
});

test("what is neither a run, a request nor a call is a line: a job that was lost, a queue that is down and back", () => {
  using telemetry = vigie.test();
  const lost = host.run({ name: "mail.send", id: "m_1" });
  lose(lost, "somebody else has it now");
  lost.done();
  const outage = outageOf("The queue mail", { queue: "mail", saysStart: true });
  outage.fails("ECONNREFUSED");
  outage.works();
  expect(telemetry.runs).toEqual([]);
  expect(telemetry.lines).toMatchObject([
    { level: "warn", message: "mail.send ended and its result was not kept: somebody else has it now", event: { action: "task.lost", lost: { task: "m_1", why: "somebody else has it now" } } },
    { level: "error", event: { action: "queue.down", queue: "mail", outage: { why: "ECONNREFUSED" } } },
    { level: "info", event: { action: "queue.back", queue: "mail" } },
  ]);
  telemetry.clear();
  expect(telemetry.lines).toEqual([]);
});

test("a queue is not asked how it stands when there is no Vigie to tell, nor has a job anything of ours", async () => {
  let reads = 0;
  const stop = connect({ version: "2", side: "server", url: undefined, emit() {}, measure() {}, begin: () => ({ within: (work) => work(), step: (_, work) => work(), end() {} }) }, true);
  try {
    host.queue(async () => (reads++, []));
    expect(vigie.run("orders.pay", () => host.carrier())).toBeUndefined();
    using _ = vigie.test();
    expect(vigie.run("orders.pay", () => host.carrier())).toContain("trace");
    await Bun.sleep(1_100);
  } finally {
    stop();
  }
  expect(reads).toBe(0);
});

test("requests at once inside one test each keep their own", async () => {
  using telemetry = vigie.test();
  const customer = vigie.context({ id: count() });
  await Promise.all([1, 2, 3].map(async (id) => {
    const request = host.request({ method: "GET", headers: new Headers() });
    await request.within(async () => {
      customer.set({ id });
      await Bun.sleep(3 - id);
    });
    request.end({ route: `/of/${id}`, status: 200 });
  }));
  expect(telemetry.requests.map(({ route, event }) => [route, event.id]).toSorted()).toEqual([["/of/1", 1], ["/of/2", 2], ["/of/3", 3]]);
});

test("a second one that overlaps is refused, and says where the first is", () => {
  const first = vigie.test();
  expect(() => vigie.test()).toThrow(/Another vigie\.test\(\) is open.*listened\.test/);
  first[Symbol.dispose]();
  vigie.test()[Symbol.dispose]();
});

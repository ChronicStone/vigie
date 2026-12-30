/** What `useLogger()` gave in 2.3, when it was the logger of evlog: an app that calls one of these goes on, for all of 2.x. */
import { afterAll, beforeEach, expect, test } from "bun:test";
import { executing, requestLog } from "../../sdk/execution.ts";
import { hearEvents, openOutlet } from "../../sdk/outlet.ts";

const PLACE = Symbol.for("vigie@1.outlet");
const here = globalThis as Record<symbol, unknown>;
const before = here[PLACE];
const left: Record<string, unknown>[] = [];
const { useLogger, storage } = executing("A request opens one");
beforeEach(() => {
  left.length = 0;
  delete here[PLACE];
  openOutlet({ service: "shop", environment: "production", pretty: false });
  hearEvents((event) => void left.push(event));
});
afterAll(() => void (here[PLACE] = before));

/** One request, whose route does this. */
async function asked(work: () => unknown, status = 200) {
  const { log, finish } = requestLog({ method: "POST", path: "/orders/7/refund", requestId: "r_1" });
  await storage.run(log, async () => void (await work()));
  finish({ status });
  return left.find(({ method }) => method);
}

test("audit() is on the event of its request", async () => {
  const event = await asked(() => useLogger().audit({ action: "order.refund", actor: { type: "user", id: "u_1", email: "ada@shop.example" }, target: { type: "order", id: "7" } }));
  expect(event).toMatchObject({ level: "info", audit: { action: "order.refund", outcome: "success", actor: { type: "user", id: "u_1", email: "a***@***.example" }, target: { type: "order", id: "7" } } });
  left.length = 0;
  expect(await asked(() => useLogger().audit.deny("Not the owner", { action: "order.refund" }), 403)).toMatchObject({ audit: { action: "order.refund", outcome: "denied", reason: "Not the owner" } });
});

test("fatal() is an error, of the level fatal, with where it was said", async () => {
  const event = await asked(() => useLogger().fatal("The safe is open", { safe: 2 }), 500);
  expect(event).toMatchObject({ level: "fatal", safe: 2, error: { name: "Error", message: "The safe is open", stack: expect.stringContaining("event-kept.test.ts") } });
});

test("trace() is a line in it that makes nothing worse", async () => {
  expect(await asked(() => useLogger().trace("Read from the copy", { copy: true }))).toMatchObject({ level: "info", copy: true, requestLogs: [{ level: "debug", message: "Read from the copy" }] });
});

test("discard() leaves what Vigie counts and nothing else, and hides no failure and no audit", async () => {
  const quiet = await asked(() => (useLogger().set({ shelf: "north" }), useLogger().discard()));
  expect(quiet).toMatchObject({ method: "POST", path: "/orders/7/refund", status: 200, "vigie.counted": true });
  expect(quiet).not.toHaveProperty("shelf");
  left.length = 0;
  expect(await asked(() => (useLogger().set({ shelf: "north" }), useLogger().discard()), 500)).toMatchObject({ level: "error", shelf: "north" });
  left.length = 0;
  expect(await asked(() => (useLogger().discard(), useLogger().audit({ action: "order.refund" })))).toMatchObject({ audit: { action: "order.refund" } });
});

test("fork() has an event of its own, tied to its request, and never breaks it", async () => {
  const done = Promise.withResolvers<void>();
  let gave: unknown;
  const event = await asked(() => {
    gave = useLogger().fork("order.print", async () => {
      await Bun.sleep(5);
      useLogger().set({ printer: "p_1" });
      done.resolve();
    });
  });
  await done.promise;
  expect(await (gave as Promise<unknown>)).toBeUndefined();
  expect(event).not.toHaveProperty("printer");
  expect(left.at(-1)).toMatchObject({ operation: "order.print", requestId: "r_1", printer: "p_1", level: "info", durationMs: expect.any(Number) });
  left.length = 0;
  await asked(async () => void (await useLogger().fork("order.print", () => Promise.reject(new RangeError("No paper")))));
  expect(left[0]).toMatchObject({ operation: "order.print", requestId: "r_1", level: "error", error: { name: "RangeError", message: "No paper" } });
  expect(left[1]).toMatchObject({ method: "POST", level: "info" });
});

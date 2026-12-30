import { afterEach, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";
import { atLast, enough, pause, sendBeforeLeaving, waits } from "../../sdk/leaving.ts";

/** One for the process: each test begins with all of it. */
const END = Symbol.for("vigie@1.end");
afterEach(() => void delete (globalThis as Record<symbol, unknown>)[END]);

test("an error that waits for the answer of its request is sent when the app stops before it", async () => {
  const vigie = standIn();
  const app = Bun.spawn(["node", "--import", "@vigiejs/sdk/register", join(import.meta.dir, "../fixtures/stopped.mjs")], { cwd: join(import.meta.dir, "../.."), env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: vigie.url }, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  const wrong = await new Response(app.stderr).text();
  await app.exited;
  await vigie.stop();
  expect({ signal: app.signalCode, wrong }).toEqual({ signal: "SIGTERM", wrong: "" });
  expect(vigie.events).toContainEqual(expect.objectContaining({ message: "not paid", level: "error", "exception.message": "No stock" }));
}, 20_000);

test("the SDK is asked for the last time once the traces have ended, also when they could not", async () => {
  const [order, gone] = [[] as string[], Promise.withResolvers<void>()];
  const flush = async () => void order.push("what the SDK holds");
  waits().add(flush);
  const app = Object.assign(new EventEmitter(), { pid: 1, exit() {}, kill: () => gone.resolve() });
  sendBeforeLeaving({ flush: async () => {}, shutdown: async () => (order.push("the traces"), Promise.reject(new Error("away"))) }, app as never);
  app.emit("SIGTERM");
  await gone.promise;
  waits().delete(flush);
  expect(order).toEqual(["the traces", "what the SDK holds"]);
});

test("all that is sent last shares two seconds, and nothing waits once they are spent", async () => {
  const from = performance.now();
  const [open, late] = [enough(10_000), pause(5_000)];
  const never = () => new Promise(() => {});
  // The one that waited to try again tries now.
  const first = atLast(never, 300);
  expect(await late).toBe(true);
  expect([await first, open.aborted]).toEqual([false, false]);
  expect(await atLast(async () => {})).toBe(true);
  expect(await pause(1)).toBe(false);
  expect([await atLast(never), open.aborted, enough(10_000).aborted]).toEqual([false, true, true]);
  const ms = performance.now() - from;
  expect(ms).toBeGreaterThan(1_900);
  expect(ms).toBeLessThan(2_300);
  await atLast(never);
  expect(performance.now() - from - ms).toBeLessThan(100);
});

test("once Vigie did not answer, what sends goes on with nothing else, or an app that has closed would never end", async () => {
  const opened: number[] = [];
  const from = performance.now();
  const ask = (signal: AbortSignal) => signal.aborted || new Promise((over) => (opened.push(performance.now() - from), signal.addEventListener("abort", over)));
  // The counts, then the events, then the lines: each waits for the one before.
  const flush = async () => {
    for (const _ of ["counts", "events", "lines"]) await ask(enough(10_000));
  };
  const app = Object.assign(new EventEmitter(), { pid: 1, exit() {}, kill() {} });
  app.on("SIGTERM", () => {});
  sendBeforeLeaving({ flush, shutdown: async () => {} }, app as never);
  app.emit("SIGTERM");
  await Bun.sleep(1_500);
  expect(opened).toHaveLength(1);
  // A second later it tries again: the app may have work that goes on for long.
  await Bun.sleep(800);
  expect(opened).toHaveLength(2);
  app.emit("beforeExit");
});

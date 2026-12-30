/** What the logger of an app says of a request at its very end is on the request, whoever listened first, and also when its caller did not wait. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { standIn } from "../../../test/fixtures/traces.ts";

test("answered, in pieces, left in the middle, left before the answer, never answered, and with events that go on", async () => {
  const vigie = standIn();
  const app = Bun.spawn(["node", join(import.meta.dir, "fixtures/ends.mjs")], { env: { PATH: process.env.PATH, VIGIE: vigie.url }, stdout: "ignore", stderr: "pipe" });
  const problem = await new Response(app.stderr).text();
  await vigie.stop();
  expect(problem).toBe("");
  const requests = vigie.events.filter(({ method }) => method).toSorted((a, b) => Number(a["order.id"]) - Number(b["order.id"]));
  expect(requests.map((one) => one["order.id"])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  // How long its caller waited, and not how long the shop went on without it.
  for (const { durationMs } of requests.slice(3, 5)) expect(durationMs).toBeLessThan(100);
  expect(requests[5]!.durationMs).toBeGreaterThan(80);
  // To its last byte.
  expect(requests[9]!.durationMs).toBeGreaterThan(55);
  expect(Object.keys(requests[5]!).filter((name) => name.startsWith("ssr."))).toEqual([]);
});

test("a server that ends in the millisecond in which it is told to stop: what its logger and its last request said arrives, once", async () => {
  const vigie = standIn();
  const app = Bun.spawn([process.execPath, join(import.meta.dir, "fixtures/next-stops.ts")], { env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: vigie.url }, stdout: "ignore", stderr: "pipe" });
  expect([await new Response(app.stderr).text(), await app.exited]).toEqual(["", 143]);
  await Bun.sleep(100);
  await vigie.stop();
  expect(vigie.events.map(({ message }) => message).toSorted()).toEqual(["an order is taken", "the last request"]);
});

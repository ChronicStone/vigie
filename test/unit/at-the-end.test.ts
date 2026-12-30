/** A request is open until its answer has ended, or its caller has left, and what a logger says of it at that same moment is on it. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Sent, standIn } from "../fixtures/traces.ts";

const root = new URL("../..", import.meta.url).pathname;
const shop = mkdtempSync(join(tmpdir(), "vigie-shop-"));
beforeAll(async () => {
  symlinkSync(join(root, "node_modules"), join(shop, "node_modules"));
  await Bun.write(join(shop, "package.json"), JSON.stringify({ name: "shop", version: "1.0.0", dependencies: { evlog: "*" } }));
});
afterAll(() => rmSync(shop, { recursive: true }));

/** What each request has, by its address, and the lines beside them. */
async function served(server: string, logger: string, by = "node") {
  const vigie = standIn();
  try {
    const run = Bun.spawn([by, by === "node" ? "--import" : "--preload", "@vigiejs/sdk/register", join(root, `test/fixtures/at-the-end${by === "node" ? "" : "-bun"}.mjs`)], { cwd: shop, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: vigie.url, SERVER: server, LOGGER: logger }, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
    const errors = await new Response(run.stderr).text();
    await run.exited;
    if (run.signalCode !== "SIGTERM") throw new Error(errors);
    const requests = vigie.spans.filter(({ kind }) => kind === 2);
    const said = <What,>(what: (one: Sent) => What) => Object.fromEntries(requests.map((one) => [one.attributes["url.path"], what(one)]));
    return { orders: said(({ attributes }) => attributes["order.id"]), lasted: said(({ ms }) => ms), lines: vigie.events.map(({ message }) => message) };
  } finally {
    await vigie.stop();
  }
}

const orders = { "/pay": "1", "/left": "2", "/pieces": "3", "/half": "4" };
for (const server of ["http", "express", "fastify"])
  describe.concurrent(server, () => {
    test("evlog, bound to the response: answered, left before, in pieces, and left in the middle", async () => {
      const { lasted, ...said } = await served(server, "evlog");
      expect(said).toEqual({ orders, lines: [] });
      expect(lasted["/pieces"]).toBeGreaterThan(100);
    });
    test("pino-http: what the app puts on the last line of a request is on the request", async () => {
      const { orders: said, lines } = await served(server, "pino");
      expect(said).toEqual(orders);
      // The line of a request that ended says nothing more, and one that its caller left does.
      expect(new Set(lines)).toEqual(new Set(["request aborted"]));
    });
  });
for (const server of ["hono", "elysia"])
  test.concurrent(`${server} on Bun: a request whose answer goes on is as long as that answer`, async () => {
    const { lasted, ...said } = await served(server, "evlog", "bun");
    expect(said).toEqual({ orders, lines: [] });
    expect(lasted["/pieces"]).toBeGreaterThan(60);
  });

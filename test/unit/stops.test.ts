import { expect, test } from "bun:test";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

test.each([["development", 1], ["production", 0]])("in %s, a trace that stops at a host nobody named is said %i time", async (NODE_ENV, times) => {
  const vigie = standIn();
  const app = Bun.spawn(["node", "--import", "@vigiejs/sdk/register", join(import.meta.dir, "../fixtures/stops.mjs")], { cwd: join(import.meta.dir, "../.."), env: { PATH: process.env.PATH, NODE_ENV, VIGIE_URL: vigie.url }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [got, said] = await Promise.all([new Response(app.stdout).text(), new Response(app.stderr).text()]);
  await vigie.stop();
  expect(JSON.parse(got.trim().split("\n").at(-1)!)).toEqual([["api.shop.example", false], ["api.shop.example", false], ["orders.shop.example", true], ["api.courier.example", false], ["localhost", true]]);
  const line = 'A trace stops at api.shop.example. If it is a service of yours, let it go on there: own: ["api.shop.example"].';
  expect(`${got}${said}`.split("A trace stops").length - 1).toBe(times);
  if (times) expect(`${got}${said}`).toContain(line);
}, 20_000);

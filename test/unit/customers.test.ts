/** On `@vigiejs/sdk/register`, what one request says of its customer is on that request and on its events, and on no other. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
test.each([["node", "--import"], ["bun", "--preload"]])("on %s, a customer is on their request alone", async (runs, first) => {
  const vigie = standIn();
  await using app = Bun.spawn([runs, first, "@vigiejs/sdk/register", join(root, "test/fixtures/customers.mjs")], { cwd: root, env: { PATH: process.env.PATH, VIGIE_URL: vigie.url, OTEL_BSP_SCHEDULE_DELAY: "100", OTEL_BLRP_SCHEDULE_DELAY: "100" }, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  let port: string | undefined;
  for await (const chunk of app.stdout) if ((port = /port (\d+)/.exec(new TextDecoder().decode(chunk))?.[1])) break;
  const call = (query: string) => fetch(`http://127.0.0.1:${port}/?${query}`);
  await Promise.all([call("id=slow&wait=300"), call("id=quick&wait=50"), Bun.sleep(100).then(() => call("wait=1"))]);
  const requests = await vigie.until(({ kind }) => kind === 2, 3);
  expect(requests.map(({ attributes: { customerId, plan, "vigie.says": says } }) => [customerId, plan, says])).toEqual([["quick", "team", "customerId,plan"], [undefined, undefined, undefined], ["slow", "team", "customerId,plan"]]);
  for (let i = 0; i < 200 && vigie.events.length < 2; i++) await Bun.sleep(25);
  expect(vigie.events.map(({ orderId, customerId }) => [orderId, customerId])).toEqual([["o_quick", "quick"], ["o_slow", "slow"]]);
  // Said in no request, once some were answered: it is on none of those that follow.
  await call("id=alone&wait=1");
  await call("wait=1");
  expect((await vigie.until(({ kind }) => kind === 2, 5)).map(({ attributes: { customerId } }) => customerId)).toEqual(["quick", undefined, "slow", "alone", undefined]);
  for (let i = 0; i < 200 && vigie.events.length < 4; i++) await Bun.sleep(25);
  expect(vigie.events.slice(2).map(({ orderId, customerId }) => [orderId, customerId])).toEqual([["o_message", "of a message"], ["o_alone", "alone"]]);
  await vigie.stop();
}, 20_000);

test("the SDK says its own version", async () => {
  const [{ VERSION }, { version }] = await Promise.all([import("../../sdk/runtime.ts"), Bun.file(join(root, "packages/sdk/package.json")).json()]);
  expect(VERSION).toBe(version);
});

/** On `@vigiejs/sdk/register`, what one request says of its customer is on that request and on its events, and on no other. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const RUNS = [["node", "--import"], ["bun", "--preload"]] as const;
test.each(RUNS.flatMap(([runs, first]) => [[runs, first, "at the top"], [runs, first, "in-a-run"]] as const))("on %s, a customer is on their request alone, with a server that starts %3$s", async (runs, first, where) => {
  const vigie = standIn();
  await using app = Bun.spawn([runs, first, "@vigiejs/sdk/register", join(root, "test/fixtures/customers.mjs"), where], { cwd: root, env: { PATH: process.env.PATH, VIGIE_URL: vigie.url, OTEL_BSP_SCHEDULE_DELAY: "100", OTEL_BLRP_SCHEDULE_DELAY: "100" }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  let port: string | undefined;
  for await (const chunk of app.stdout) if ((port = /port (\d+)/.exec(new TextDecoder().decode(chunk))?.[1])) break;
  const call = (query: string) => fetch(`http://127.0.0.1:${port}/?${query}`);
  await call("wait=1");
  await Promise.all([call("id=slow&wait=300"), call("id=quick&wait=50"), Bun.sleep(100).then(() => call("wait=1"))]);
  await call("wait=1");
  const requests = await vigie.until(({ kind }) => kind === 2, 5);
  expect(requests.map(({ attributes: { customerId, plan, engine, "vigie.says": says } }) => [customerId, plan, engine, says])).toEqual([undefined, "quick", undefined, "slow", undefined].map((id) => (id ? [id, "team", "v2", "customerId,plan,engine"] : [undefined, undefined, "v2", "engine"])));
  const said = (what: string) => vigie.events.filter(({ orderId }) => String(orderId).startsWith(what)).map(({ orderId, customerId }) => [orderId, customerId]);
  for (let i = 0; i < 200 && (said("o_").length < 5 || said("g_").length < 2); i++) await Bun.sleep(25);
  expect(said("o_")).toEqual([["o_null", undefined], ["o_quick", "quick"], ["o_null", undefined], ["o_slow", "slow"], ["o_null", undefined]]);
  expect(said("g_")).toEqual([["g_quick", "guest of quick"], ["g_slow", "guest of slow"]]);
  expect(said("m_").length).toBeGreaterThan(1);
  expect(new Set(said("m_").map(([, id]) => id))).toEqual(new Set(["of a message"]));
  app.kill();
  expect(await new Response(app.stderr).text()).toContain('"customerId,plan" was set outside of any request or job');
  await vigie.stop();
}, 20_000);

test("the SDK says its own version", async () => {
  const [{ VERSION }, { version }] = await Promise.all([import("../../sdk/runtime.ts"), Bun.file(join(root, "packages/sdk/package.json")).json()]);
  expect(VERSION).toBe(version);
});

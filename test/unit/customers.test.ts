/** On `@vigiejs/sdk/register`, what one request says of its customer is on that request and on its events, and on no other. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { saidIn } from "../../sdk/contexts.ts";
import { SPAN } from "../../sdk/requests.ts";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const RUNS = [["node", "--import"], ["bun", "--preload"]] as const;
const PLACES = ["at the top", "in-a-run", "in-a-span"] as const;
async function shop(runs: string, first: string, where: string, env: Record<string, string> = {}) {
  const vigie = standIn();
  const app = Bun.spawn([runs, first, "@vigiejs/sdk/register", join(root, "test/fixtures/customers.mjs"), where], { cwd: root, env: { PATH: process.env.PATH, VIGIE_URL: vigie.url, OTEL_BSP_SCHEDULE_DELAY: "100", OTEL_BLRP_SCHEDULE_DELAY: "100", ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  let port: string | undefined;
  for await (const chunk of app.stdout) if ((port = /port (\d+)/.exec(new TextDecoder().decode(chunk))?.[1])) break;
  const call = (query: string) => fetch(`http://127.0.0.1:${port}/?${query}`);
  await call("wait=1");
  await Promise.all([call("id=slow&wait=1200"), call("id=quick&wait=20"), Bun.sleep(600).then(() => call("wait=1"))]);
  await call("wait=1");
  if (runs === "bun") for (const id of ["ann", "null"]) await new Promise((done, lost) => { const socket = new WebSocket(`ws://127.0.0.1:${port}/`); socket.onopen = () => socket.send(id); socket.onmessage = () => { socket.close(); done(true); }; socket.onerror = lost; });
  const said = (what: string) => vigie.events.filter(({ orderId }) => String(orderId).startsWith(what)).map(({ orderId, customerId }) => [orderId, customerId]);
  for (let i = 0; i < 200 && (said("o_").length < 5 || said("g_").length < 2 || (runs === "bun" && said("w_").length < 2)); i++) await Bun.sleep(25);
  return { vigie, said, end: async () => { app.kill(); await vigie.stop(); return new Response(app.stderr).text(); } };
}
test.concurrent.each(RUNS.flatMap(([runs, first]) => PLACES.map((where) => [runs, first, where] as const)))("on %s, a customer is on their request alone, with a server that starts %3$s", async (runs, first, where) => {
  const { vigie, said, end } = await shop(runs, first, where);
  const requests = (await vigie.until(({ kind }) => kind === 2, runs === "bun" ? 7 : 5)).slice(0, 5);
  expect(requests.map(({ attributes: { customerId, plan, engine, "vigie.says": says } }) => [customerId, plan, engine, says])).toEqual([undefined, "quick", undefined, "slow", undefined].map((id) => (id ? [id, "team", "v2", "customerId,plan,engine"] : [undefined, undefined, "v2", "engine"])));
  expect(said("o_")).toEqual([["o_null", undefined], ["o_quick", "quick"], ["o_null", undefined], ["o_slow", "slow"], ["o_null", undefined]]);
  expect(said("g_")).toEqual([["g_quick", "guest of quick"], ["g_slow", "guest of slow"]]);
  expect(said("j_").slice(0, 3)).toEqual([["j_1", "of a job"], ["j_2", "learned"], ["j_3", "of a job"]]);
  expect(said("j_later").length).toBeGreaterThan(1);
  expect(new Set(said("j_later").map(([, id]) => id))).toEqual(new Set([undefined]));
  expect(said("c_")).toEqual([["c_1", "of the clock"]]);
  // A message is in no request: what its server was opened with is all that is known.
  if (runs === "bun") expect(said("w_").map(([, id]) => id)).toEqual(Array(2).fill(where === "in-a-run" ? "who opened" : undefined));
  expect(said("m_").length).toBeGreaterThan(1);
  expect(new Set(said("m_").map(([, id]) => id))).toEqual(new Set(["of a message"]));
  expect(await end()).toContain('"customerId,plan" was set outside of any request or job');
}, 20_000);

test.concurrent.each(RUNS.flatMap(([runs, first]) => PLACES.map((where) => [runs, first, where] as const)))("on %s, a request that is not sampled has its customer too, with a server that starts %3$s", async (runs, first, where) => {
  const { said, end } = await shop(runs, first, where, { OTEL_TRACES_SAMPLER: "always_off" });
  expect(said("o_")).toEqual([["o_null", undefined], ["o_quick", "quick"], ["o_null", undefined], ["o_slow", "slow"], ["o_null", undefined]]);
  expect(said("g_")).toEqual([["g_quick", "guest of quick"], ["g_slow", "guest of slow"]]);
  if (runs === "bun") expect(said("w_").map(([, id]) => id)).toEqual(Array(2).fill(where === "in-a-run" ? "who opened" : undefined));
  // Outside of a request nobody says when such a step ends: a `run` is all that counts, and the console says it.
  expect(said("j_").slice(0, 3)).toEqual([["j_1", "of a job"], ["j_2", "of a job"], ["j_3", "of a job"]]);
  expect(said("c_")).toEqual([["c_1", undefined]]);
  expect(await end()).toContain("was set outside of any request or job");
}, 20_000);

test.concurrent.each(RUNS.flatMap(([runs, first]) => PLACES.map((where) => [runs, first, where] as const)))("on %s, where no request is followed nobody has the customer of another, with a server that starts %3$s", async (runs, first, where) => {
  const { said, end } = await shop(runs, first, where, { VIGIE_TRACES_OFF: "1" });
  expect(new Set(said("o_").map(([, id]) => id))).toEqual(new Set([where === "in-a-run" ? "who opened" : undefined]));
  expect(said("g_")).toEqual([["g_quick", "guest of quick"], ["g_slow", "guest of slow"]]);
  expect(await end()).toContain('"customerId,plan" was set outside of any request or job');
}, 20_000);

test("beside another OpenTelemetry, a step is known while it goes on, and what still runs in it after that is nobody's", () => {
  let goesOn = true;
  const span = { kind: 0, attributes: {}, isRecording: () => goesOn };
  const at = { getValue: (key: symbol) => (key === SPAN ? span : undefined) };
  const { context, unit } = saidIn(at);
  expect(unit).toBe(context!);
  goesOn = false;
  expect(saidIn(at)).toEqual({ context });
  expect(saidIn({ getValue: (key: symbol) => (key === SPAN ? { isRecording: () => false } : undefined) })).toEqual({});
});

test("the SDK says its own version", async () => {
  const [{ VERSION }, { version }] = await Promise.all([import("../../sdk/runtime.ts"), Bun.file(join(root, "packages/sdk/package.json")).json()]);
  expect(VERSION).toBe(version);
});

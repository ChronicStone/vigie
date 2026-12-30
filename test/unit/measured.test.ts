import { expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import { postgres } from "../../packages/adonis/test/fixtures/shop/servers.ts";
import { inTime } from "../../sdk/leaving.ts";
import { MEASURED, standIn } from "../fixtures/traces.ts";

const app = join(import.meta.dir, "../fixtures/measured.mjs");
/** Bun gives what it calls and what it asks once the app gives them, in `follow`. Its loop is not measured: what it says of it is not true. */
const ways: [string, string[], (keyof typeof MEASURED)[]][] = [
  ["Node.js, by @vigiejs/sdk", ["node", "--import", "@vigiejs/sdk/register"], ["process", "loop", "heap", "requests", "calls", "queries"]],
  ["Node.js, by @vigiejs/nestjs", ["node", "--import", "@vigiejs/nestjs/register"], ["process", "loop", "heap", "requests", "calls", "queries"]],
  ["Bun, by @vigiejs/sdk", [process.execPath, "--preload", "@vigiejs/sdk/register"], ["process"]],
];
test.each(ways)("on %s, what is measured of an app arrives", async (_, command, measured) => {
  const vigie = standIn();
  try {
    const running = Bun.spawn([...command, app], { cwd: join(import.meta.dir, "../.."), stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", VIGIE_URL: vigie.url, PG_PORT: String(await postgres()) } });
    const wrong = new Response(running.stderr).text();
    let said = "";
    for await (const part of running.stdout) {
      said += Buffer.from(part);
      const port = /port (\d+)/.exec(said)?.[1];
      if (!port) continue;
      await (await fetch(`http://127.0.0.1:${port}/orders`)).text();
      // A loop is measured once it has turned for a while.
      await Bun.sleep(300);
      // They leave every thirty seconds, and as the app ends.
      running.kill("SIGTERM");
    }
    await running.exited;
    expect(await wrong).not.toContain("[vigie]");
    for (const each of measured) expect([...vigie.metrics.keys()], each).toEqual(expect.arrayContaining(MEASURED[each]));
    expect(vigie.metrics.get("process.memory.usage")).toBeGreaterThan(10_000_000);
  } finally {
    await vigie.stop();
  }
}, 30_000);

test("what goes wrong as OpenTelemetry hands over what it has is said, once, and it is told that it failed", () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const answers: { code: number; error?: Error }[] = [];
  const url = "http://vigie.example";
  let does: (done: (result: { code: number; error?: Error }) => void) => void = () => { throw new TypeError("all.map is not a function"); };
  const exporter = inTime({ export: (_: unknown, done: (typeof answers)["push"]) => does(done), _delegate: { _transport: { send: async () => ({ status: "success" }), _parameters: { url: `${url}/otlp/v1/metrics` } } } }, url);
  try {
    const twice = () => { for (let i = 0; i < 2; i++) exporter.export({}, (result) => answers.push(result)); };
    twice();
    expect(warn.mock.calls.map(String)).toEqual([expect.stringMatching(/^\[vigie\] What OpenTelemetry measured or followed could not be sent, and the app goes on: TypeError/)]);
    expect(answers).toMatchObject([{ code: 1, error: { name: "TypeError" } }, { code: 1 }]);
    does = (done) => done({ code: 1, error: Object.assign(new Error("Bad Request"), { code: 400 }) });
    twice();
    expect(warn.mock.calls.slice(1).map(String)).toEqual(["[vigie] What OpenTelemetry measured or followed could not be sent: Vigie answered 400."]);
    // One that is away or restarts is said where the events leave.
    for (const code of [401, 404, 429, 503, "ECONNREFUSED"]) { does = (done) => done({ code: 1, error: Object.assign(new Error("no"), { code }) }); twice(); }
    expect(warn).toHaveBeenCalledTimes(2);
  } finally {
    warn.mockRestore();
  }
});

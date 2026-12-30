import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const app = join(import.meta.dir, "../fixtures/outside.mjs");
const folder = mkdtempSync(join(tmpdir(), "vigie-outside-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
type Told = { patched: string[]; got: (string | null)[]; carried: object; spans: { name: string; kind: number; attributes: Record<string, unknown> }[]; measured: Record<string, [object, number][]> };

async function run(...command: string[]): Promise<Told> {
  // Elsewhere, so that a compiled file finds nothing of this repository beside it.
  const asked = Bun.spawn(command, { cwd: folder, stderr: "pipe", env: { ...process.env, NODE_ENV: "production", OTEL_SDK_DISABLED: "false" } });
  const [said, wrong] = await Promise.all([new Response(asked.stdout).text(), new Response(asked.stderr).text()]);
  if (await asked.exited) throw new Error(wrong);
  return JSON.parse(said.trim().split("\n").at(-1)!) as Told;
}

const ways: [string, () => Promise<string[]>][] = [
  ["under Node", async () => ["node", app]],
  ["under Bun", async () => [process.execPath, app]],
  ["compiled", async () => {
    const file = join(folder, "app");
    const made = Bun.spawnSync([process.execPath, "build", "--compile", app, "--outfile", file]);
    if (made.exitCode) throw new Error(made.stderr.toString());
    return [file];
  }],
];
test.each(ways)("%s, a trace has its requests, its queries and its calls, and says no address to anybody else", async (_, how) => {
  const { patched, got, carried, spans, measured } = await run(...(await how()));
  expect(patched).toEqual(["http", "https", "pg", "pg-pool"]);
  const of = (kind: number, has: string) => spans.filter((span) => span.kind === kind && has in span.attributes);
  expect(of(2, "db.query.text").map(({ attributes }) => attributes["db.query.text"])).toEqual(["select 1 where $1 = 1"]);
  expect(of(1, "http.response.status_code")).toHaveLength(3);
  const calls = of(2, "http.request.method").map(({ attributes }) => attributes);
  expect(calls.map((each) => [each["server.address"], each["http.response.status_code"], each["url.full"] !== undefined])).toEqual([["127.0.0.1", 200, false], ["127.0.0.1", 200, false], ["localhost", 200, true]]);
  // One's own service goes on with the trace, somebody else's never hears of it, and a job does.
  expect(got.map(Boolean)).toEqual([false, false, true]);
  expect(Object.keys(carried)).toEqual(["traceparent"]);
  expect(JSON.stringify(calls.slice(0, 2))).not.toMatch(/ann|t0ken|\/12/);
  expect(measured["process.cpu.time"]!.map(([state]) => state)).toEqual([{ "process.cpu.state": "user" }, { "process.cpu.state": "system" }]);
  // The connections are counted in `pg-pool`, which an app that gives `pg` does not have.
  expect(Object.keys(measured).filter((name) => name.startsWith("db.")).toSorted()).toEqual(["count", "max", "pending_requests"].map((name) => `db.client.connection.${name}`));
  expect(measured["process.memory.usage"]![0]![1]).toBeGreaterThan(10_000_000);
  const [[, share]] = measured["process.cpu.utilization"] as [[object, number]];
  expect(share).toBeGreaterThanOrEqual(0);
  expect(share).toBeLessThanOrEqual(1);
});

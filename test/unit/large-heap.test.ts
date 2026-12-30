/** How the process is, is read each half a minute, on the thread that answers: it must not depend on how much the app holds. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
async function reads(runs: string, first: string, held: number) {
  const vigie = standIn();
  const app = Bun.spawn([runs, first, "@vigiejs/sdk/register", join(root, "test/fixtures/large-heap.mjs"), String(held)], { cwd: root, env: { PATH: process.env.PATH, VIGIE_URL: vigie.url }, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  const { took } = JSON.parse(await new Response(app.stdout).text()) as { took: number[] };
  await vigie.stop();
  return { took: Math.min(...took), metrics: vigie.metrics };
}
test.each([["node", "--import"], ["bun", "--preload"]] as const)("on %s, reading the metrics of an app takes no longer when it holds a million objects", async (runs, first) => {
  const [few, many] = [await reads(runs, first, 1_000), await reads(runs, first, 1_000_000)];
  // On Node.js there is one for each space of the heap, and the last one is empty.
  if (runs === "bun") expect(many.metrics.get("v8js.memory.heap.used")).toBeGreaterThan(50_000_000);
  expect([...many.metrics.keys()]).toContain("v8js.memory.heap.used");
  // The walk takes 75 ms of CPU for so many.
  expect(many.took - few.took).toBeLessThan(5);
}, 60_000);

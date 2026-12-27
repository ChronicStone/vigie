import { expect, test } from "bun:test";
import { join } from "node:path";
import { early } from "../../server/lib/lost-read.ts";

const lib = join(import.meta.dir, "../../server/lib");
/** What a server does when a promise fails and nobody hears it. */
async function after(rejects: string) {
  const code = `import { outliveLostReads } from "${lib}/lost-read.ts"; import { ClickHouseError } from "${lib}/store-problem.ts"; outliveLostReads(); void Promise.reject(${rejects}); setTimeout(() => { console.log("still here"); }, 60);`;
  const child = Bun.spawn([process.execPath, "-e", code], { env: process.env, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code: await child.exited, out: out.trim(), err };
}

test("a read whose page was left never stops the server, and says nothing", async () => {
  expect(await after(`new ClickHouseError("left", "Nobody waits for this read any more.", "SELECT 1")`)).toEqual({ code: 0, out: "still here", err: "" });
});
test("a read that failed unheard is said, and the server goes on", async () => {
  const { code, out, err } = await after(`new ClickHouseError("busy", "Too many", "SELECT 2")`);
  expect([code, out]).toEqual([0, "still here"]);
  expect(err).toContain("SELECT 2");
});
test("any other failure that nobody caught stops it, as before", async () => {
  const { code, out } = await after(`new Error("a fault of ours")`);
  expect(code).not.toBe(0);
  expect(out).toBe("");
});
test("a read started early still tells its failure to who waits for it", async () => {
  await expect(early(Promise.reject(new Error("no")))).rejects.toThrow("no");
});

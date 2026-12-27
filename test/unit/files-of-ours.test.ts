import { expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);

test("the data folder and what vigie backup writes in it are read by nobody else on the machine", async () => {
  const dataDir = join(mkdtempSync(join(tmpdir(), "vigie-modes-")), "data");
  const env = { ...process.env, VIGIE_DATA_DIR: dataDir, VIGIE_MODE: "server", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test" };
  const run = async (...args: string[]) => {
    const child = Bun.spawn(["bun", ...args], { cwd: root, env, stdout: "pipe", stderr: "ignore" });
    return new Response(child.stdout).text();
  };
  await run("-e", 'await import("./server/state/db.ts"); await import("./server/state/auth-db.ts"); process.exit(0)');
  const said = await run("cli/vigie.ts", "backup");
  const copies = [...said.matchAll(/\S+\.db/g)].map(([path]) => path);
  expect(copies).toHaveLength(2);
  expect(mode(dataDir)).toBe("700");
  expect(mode(join(copies[0]!, ".."))).toBe("700");
  expect(copies.map(mode)).toEqual(["600", "600"]);
});

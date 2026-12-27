/** Code that is being written never opens the real files of whoever works on it: only a released Vigie has ~/.vigie as its default. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
let folder = "";
let home = "";
beforeAll(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "vigie-data-folder-")));
  home = join(folder, "home");
  mkdirSync(home);
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** Runs it as a person would, with a home of its own and nothing said of Vigie. */
async function run(command: string[], more: Record<string, string> = {}, cwd = root) {
  const ran = Bun.spawn([process.execPath, ...command], { cwd, env: { PATH: process.env.PATH!, HOME: home, ...more }, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(ran.stdout).text(), new Response(ran.stderr).text(), ran.exited]);
  return { said: out + err, code };
}

/** Five processes of their own: each is a test, so that a slow machine is slow on one and not on the sum. */
test.each([
  ["a script", ["-e", 'await import("./server/config.ts")']],
  ["a server module", ["-e", 'await import("./server/state/db.ts")']],
  ["doctor", ["cli/vigie.ts", "doctor"]],
  ["upgrade", ["cli/vigie.ts", "upgrade"]],
  ["the command line", ["cli/vigie.ts"]],
])("from a checkout, %s refuses the default folder, and says what to set", async (_, command) => {
  const { said, code } = await run(command);
  expect(code).not.toBe(0);
  expect(said).toContain("Set VIGIE_DATA_DIR to another folder");
  expect(existsSync(join(home, ".vigie"))).toBe(false);
}, 30_000);

test("from a checkout, the folder that is given is used", async () => {
  const mine = join(folder, "mine");
  expect(await run(["-e", 'console.log((await import("./server/config.ts")).config.dataDir)'], { VIGIE_DATA_DIR: mine })).toEqual({ said: `${mine}\n`, code: 0 });
});

test("a released package keeps its default, also inside the repository of an app", async () => {
  const app = join(folder, "app");
  const released = join(app, "node_modules/@vigiejs/cli");
  mkdirSync(join(released, "server"), { recursive: true });
  mkdirSync(join(app, ".git"));
  writeFileSync(join(app, "package.json"), "{}");
  writeFileSync(join(released, "package.json"), "{}");
  copyFileSync(join(root, "server/data-folder.ts"), join(released, "server/data-folder.ts"));
  expect(await run(["-e", `console.log((await import(${JSON.stringify(join(released, "server/data-folder.ts"))})).localDataFolder())`], {}, app)).toEqual({ said: `${join(home, ".vigie")}\n`, code: 0 });
});

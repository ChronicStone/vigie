import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, statSync } from "node:fs";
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

test("vigie backup copies vigie.db from where VIGIE_STATE_DB says, and fails when one of the two is missing", async () => {
  const folder = mkdtempSync(join(tmpdir(), "vigie-elsewhere-"));
  const [dataDir, state] = [join(folder, "data"), join(folder, "kept", "state.sqlite")];
  mkdirSync(join(folder, "kept"));
  const env = { ...process.env, VIGIE_DATA_DIR: dataDir, VIGIE_STATE_DB: state, VIGIE_MODE: "server", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test" };
  const run = async (more: object, ...args: string[]) => {
    const child = Bun.spawn(["bun", ...args], { cwd: root, env: { ...env, ...more }, stdout: "pipe", stderr: "ignore" });
    const said = await new Response(child.stdout).text();
    return { said, code: await child.exited };
  };
  await run({}, "-e", 'const { db } = await import("./server/state/db.ts"); await import("./server/state/auth-db.ts"); db.exec("CREATE TABLE mark (id)"); process.exit(0)');
  const { said, code } = await run({}, "cli/vigie.ts", "backup");
  const [copy] = said.match(/\S+vigie\.db/) ?? [];
  expect(code).toBe(0);
  expect(new Database(copy!, { readonly: true }).query("SELECT name FROM sqlite_master WHERE name = 'mark'").get()).toEqual({ name: "mark" });

  const before = readdirSync(join(dataDir, "backups"));
  const without = await run({ VIGIE_STATE_DB: join(folder, "nowhere.db") }, "cli/vigie.ts", "backup");
  expect([without.code, without.said.includes(`There is no ${join(folder, "nowhere.db")}.`)]).toEqual([1, true]);
  expect(readdirSync(join(dataDir, "backups"))).toEqual(before);
  // The rehearsal of an upgrade looks at the same file.
  expect((await run({}, "cli/vigie.ts", "migrate", "--check")).said).toContain("vigie.db is up to date");
}, 60_000);

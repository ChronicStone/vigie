import { afterAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const root = join(import.meta.dir, "../..");
const folder = mkdtempSync(join(tmpdir(), "vigie-built-"));
const [copy, home, temporary, looked] = ["copy", "home", "temporary", "looked"].map((name) => join(folder, name)) as [string, string, string, string];
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const environment = { ...process.env, HOME: home, TMPDIR: temporary, VIGIE_DATA_DIR: undefined, VIGIE_STATE_DB: undefined };

test("a build renders the page shell without opening a database, and never in the home of whoever builds", async () => {
  for (const each of [home, temporary, looked]) mkdirSync(each);
  // A copy, because a build writes in dist, where a server of this checkout may be reading.
  cpSync(root, copy, { recursive: true, filter: (path) => !["node_modules", "dist", "site", ".git"].includes(basename(path)) });
  symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
  const build = Bun.spawn(["bun", "run", "build"], { cwd: copy, env: environment, stdout: "pipe", stderr: "pipe" });
  const said = (await Promise.all([new Response(build.stdout).text(), new Response(build.stderr).text()])).join("");
  expect(await build.exited, said).toBe(0);
  expect(existsSync(join(copy, "dist/client/_shell.html"))).toBe(true);
  expect(existsSync(join(home, ".vigie"))).toBe(false);
  // Who wrote what is inside goes out with it.
  expect(await Bun.file(join(copy, "dist/client/third-party-notices.txt")).text()).toBe(await Bun.file(join(root, "THIRD_PARTY_NOTICES.md")).text());
  // This runs with NODE_ENV=test, and what it built is for production all the same: no code of React's development build.
  const scripts = await Promise.all([...new Bun.Glob("dist/{client,server}/**/*.js").scanSync({ cwd: copy, absolute: true })].map((path) => Bun.file(path).text()));
  expect(scripts.length).toBeGreaterThan(50);
  expect(scripts.filter((script) => script.includes("jsxDEV"))).toEqual([]);

  // The build deletes its own folder when it ends, so ask for the shell once more, as it does, and look.
  const shell = `const { default: app } = await import("./dist/server/server.js"); const answer = await app.fetch(new Request("http://localhost/", { headers: { "x-tss_shell": "true" } })); console.log(answer.status, (await answer.text()).includes('id="root"')); process.exit(0);`;
  const again = Bun.spawn(["bun", "-e", shell], { cwd: copy, env: { ...environment, VIGIE_DATA_DIR: looked }, stdout: "pipe", stderr: "inherit" });
  expect(await new Response(again.stdout).text()).toBe("200 true\n");
  expect(readdirSync(looked)).toEqual([]);
}, 120_000);

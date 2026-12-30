/** What `vigie update` writes in the files of a repository, and what it leaves. */
import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { update } from "../../cli/commands/update.ts";

const root = mkdtempSync(join(tmpdir(), "vigie-update-"));
let versions = ["2.2.1", "2.3.0", "2.10.0", "2.11.0-rc.1"];
let runs = "2.10.0";
const npm = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/@vigiejs%2fcli") return Response.json({ versions: Object.fromEntries(versions.map((version) => [version, {}])) });
    if (pathname !== "/mcp") return new Response("", { status: 404 });
    if (request.headers.get("authorization") !== "Bearer good") return new Response("", { status: 401 });
    return Response.json({ jsonrpc: "2.0", id: 1, result: { serverInfo: { name: "vigie", version: runs } } });
  },
});
const before = process.env.npm_config_registry;
process.env.npm_config_registry = `${npm.url}`;
let said: string[] = [];
const log = spyOn(console, "log").mockImplementation((line: string) => void said.push(Bun.stripANSI(String(line))));
beforeEach(() => {
  said = [];
  versions = ["2.2.1", "2.3.0", "2.10.0", "2.11.0-rc.1"];
});
afterAll(() => {
  log.mockRestore();
  void npm.stop(true);
  if (before === undefined) delete process.env.npm_config_registry;
  else process.env.npm_config_registry = before;
  rmSync(root, { recursive: true, force: true });
});

let count = 0;
function folder(files: Record<string, string>) {
  const at = join(root, String(count++));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(at, name)), { recursive: true });
    writeFileSync(join(at, name), content);
  }
  return { at, read: (name: string) => readFileSync(join(at, name), "utf8") };
}
const ran: string[] = [];
/** Writes in the lockfile, as an install does. */
const install = { install: (manager: string, where: string) => ran.push(`${manager} ${where}`) > 0, check: () => true };

test("every workspace is brought to one version, with its own way of asking for it, and nothing else moves", async () => {
  const api = `{\n    "name": "api",\n    "dependencies": { "@vigiejs/adonis": "^2.3.0", "zod": "^2.3.0" },\n    "devDependencies": { "@vigiejs/cli": "~2.2.1" }\n}\n`;
  const { at, read } = folder({
    "package.json": `{ "name": "shop", "private": true, "workspaces": ["apps/*", "packages/*"] }`,
    "package-lock.json": "{}",
    "apps/api/package.json": api,
    "apps/web/package.json": `{ "dependencies": { "@vigiejs/web": "2.3.0", "@vigiejs/sdk": "workspace:*" } }`,
    "packages/kit/package.json": `{ "peerDependencies": { "@vigiejs/sdk": "^2.0.0" }, "devDependencies": { "@vigiejs/sdk": "2.x" } }`,
  });
  // From inside one of them: the whole repository has one number.
  expect(await update(join(at, "apps/api"), {}, install)).toBe(0);
  expect(read("apps/api/package.json")).toBe(api.replace('"@vigiejs/adonis": "^2.3.0"', '"@vigiejs/adonis": "^2.10.0"').replace("~2.2.1", "~2.10.0"));
  expect(read("apps/web/package.json")).toBe(`{ "dependencies": { "@vigiejs/web": "2.10.0", "@vigiejs/sdk": "workspace:*" } }`);
  expect(read("packages/kit/package.json")).toBe(`{ "peerDependencies": { "@vigiejs/sdk": "^2.0.0" }, "devDependencies": { "@vigiejs/sdk": "2.10.0" } }`);
  expect(ran.splice(0)).toEqual([`npm ${at}`]);

  // Again: nothing to do, and nothing is installed.
  expect(await update(at, {}, install)).toBe(0);
  expect([ran, said.at(-1)]).toEqual([[], "✓ Every package is at 2.10.0"]);
});

test("a catalog is where the number is, in the file of each manager", async () => {
  const uses = `{ "dependencies": { "@vigiejs/sdk": "catalog:" } }`;
  const yaml = `packages:\n  - apps/*\ncatalog:\n  # ours\n  "@vigiejs/sdk": ^2.3.0 # the same everywhere\n  '@vigiejs/web': '2.3.0'\n  zod: ^2.3.0\n`;
  const pnpm = folder({ "package.json": "{}", "pnpm-lock.yaml": "", "pnpm-workspace.yaml": yaml, "apps/api/package.json": uses });
  await update(pnpm.at, {}, install);
  expect(pnpm.read("pnpm-workspace.yaml")).toBe(yaml.replace('"@vigiejs/sdk": ^2.3.0', '"@vigiejs/sdk": ^2.10.0').replace("'2.3.0'", "'2.10.0'"));
  expect(pnpm.read("apps/api/package.json")).toBe(uses);

  const yarn = folder({ "package.json": `{ "workspaces": ["apps/*"] }`, "yarn.lock": "", ".yarnrc.yml": `catalog:\n  "@vigiejs/sdk": "^2.3.0"\n`, "apps/api/package.json": uses });
  await update(yarn.at, {}, install);
  expect(yarn.read(".yarnrc.yml")).toBe(`catalog:\n  "@vigiejs/sdk": "^2.10.0"\n`);

  const bun = folder({ "package.json": `{ "workspaces": { "packages": ["apps/*"], "catalog": { "@vigiejs/sdk": "^2.3.0" } } }`, "bun.lock": "", "apps/api/package.json": uses });
  await update(bun.at, {}, install);
  expect(bun.read("package.json")).toContain(`"@vigiejs/sdk": "^2.10.0"`);
  expect(ran.splice(0)).toEqual([`pnpm ${pnpm.at}`, `yarn ${yarn.at}`, `bun ${bun.at}`]);
});

test("a new major version is said, and only taken by its number", async () => {
  versions.push("3.0.0");
  const { at, read } = folder({ "package.json": `{ "dependencies": { "@vigiejs/sdk": "^2.3.0" } }` });
  await update(at, {}, install);
  expect(read("package.json")).toContain("^2.10.0");
  expect(said.at(-1)).toMatch(/^3\.0\.0 is out too, a new major version: .+ update 3\.0\.0$/);
  await update(at, { version: "v3.0.0" }, install);
  expect(read("package.json")).toContain("^3.0.0");
  await expect(update(at, { version: "2.9.9" }, install)).rejects.toThrow("There is no version 2.9.9. The newest is 3.0.0.");
});

test("--check writes nothing, and a tag is left as it is, and said", async () => {
  const source = `{ "dependencies": { "@vigiejs/sdk": "^2.3.0", "@vigiejs/web": "latest" } }`;
  const { at, read } = folder({ "package.json": source });
  ran.length = 0;
  expect(await update(at, { check: true }, install)).toBe(0);
  expect([read("package.json"), ran]).toEqual([source, []]);
  expect(said.join("\n")).toContain("@vigiejs/sdk  ^2.3.0 → ^2.10.0  package.json\n  @vigiejs/web is \"latest\" in package.json, and stays so");
});

test("an install or a check that fails leaves the files as they were", async () => {
  const before = { "package.json": `{ "dependencies": { "@vigiejs/sdk": "^2.3.0" } }`, "package-lock.json": `{ "at": "2.3.0" }` };
  const { at, read } = folder(before);
  const writes = (works: boolean) => () => (writeFileSync(join(at, "package-lock.json"), `{ "at": "2.10.0" }`), works);
  const now = () => ({ "package.json": read("package.json"), "package-lock.json": read("package-lock.json") });
  expect(await update(at, {}, { install: writes(false) })).toBe(1);
  expect([now(), said.at(-1)]).toEqual([before, "\nnpm did not install 2.10.0. What is wrong is above. Your files are what they were."]);
  expect(await update(at, {}, { install: writes(true), check: () => false })).toBe(1);
  expect(said.at(-1)).toStartWith("\nYour definitions do not pass with 2.10.0.");
  expect(read("package.json")).toBe(before["package.json"]);
});

test("back undoes the last one, and keeps what was changed since", async () => {
  const { at, read } = folder({ "package.json": `{ "dependencies": { "@vigiejs/sdk": "^2.3.0" } }`, "package-lock.json": "old" });
  await expect(update(at, { version: "back" }, install)).rejects.toThrow("no update to undo");
  const writes = { install: () => (writeFileSync(join(at, "package-lock.json"), read("package.json").includes("2.10") ? "new" : read("package-lock.json")), true), check: () => true };
  await update(at, {}, writes);
  expect(read("package-lock.json")).toBe("new");
  expect(await update(at, { version: "back" }, writes)).toBe(0);
  expect([read("package.json"), read("package-lock.json"), said.at(-1)]).toEqual([`{ "dependencies": { "@vigiejs/sdk": "^2.3.0" } }`, "old", "✓ Every package is what it was before 2.10.0"]);

  await update(at, {}, writes);
  writeFileSync(join(at, "package.json"), read("package.json").replace(" } }", `, "zod": "4.0.0" } }`));
  await update(at, { version: "back" }, writes);
  expect(read("package.json")).toBe(`{ "dependencies": { "@vigiejs/sdk": "^2.3.0", "zod": "4.0.0" } }`);
});

test("the packages go no further than the server, and never back by themselves", async () => {
  versions = ["2.3.0", "2.4.0", "2.4.1", "2.5.0"];
  runs = "2.4.0";
  const { at, read } = folder({ "package.json": `{ "dependencies": { "@vigiejs/sdk": "^2.3.0" } }` });
  await update(at, { url: npm.url.origin, token: "good" }, install);
  expect(read("package.json")).toContain("^2.4.1");
  expect(said.join("\n")).toContain("2.5.0 is out, and your Vigie runs 2.4.0. Update the server first.");
  runs = "2.3.0";
  await update(at, { url: npm.url.origin, token: "good" }, install);
  expect(read("package.json")).toContain("^2.4.1");
});

test("nothing is written lower than it was, one that is not out or not on npm either, until somebody types the number", async () => {
  versions = ["2.3.0", "2.5.0", "2.6.0-rc.1"];
  const { at, read } = folder({ "package.json": `{ "dependencies": { "@vigiejs/sdk": "^2.6.0-rc.1", "@vigiejs/web": "^2.9.0", "@vigiejs/cli": "~2.3.0" } }` });
  expect(await update(at, {}, install)).toBe(0);
  expect(read("package.json")).toBe(`{ "dependencies": { "@vigiejs/sdk": "^2.6.0-rc.1", "@vigiejs/web": "^2.9.0", "@vigiejs/cli": "~2.5.0" } }`);
  expect(said.join("\n")).toContain("@vigiejs/web is ^2.9.0 in package.json, which is newer than 2.5.0, and stays so");
  await update(at, { version: "2.5.0" }, install);
  expect(read("package.json")).toBe(`{ "dependencies": { "@vigiejs/sdk": "^2.5.0", "@vigiejs/web": "^2.5.0", "@vigiejs/cli": "~2.5.0" } }`);
});

test("the server is compared with the packages, for who is signed in", async () => {
  const { at } = folder({ "package.json": `{ "dependencies": { "@vigiejs/sdk": "2.10.0" } }` });
  const says = async (version: string, token = "good") => {
    runs = version;
    await update(at, { url: npm.url.origin, token }, install);
    return said.at(-1)!;
  };
  expect(await says("2.9.0")).toBe("Your Vigie runs 2.9.0, which is older. On its server: deploy/update.sh");
  expect(await says("2.10.0")).toBe("✓ Your Vigie runs 2.10.0 too");
  expect(await says("2.12.0")).toBe("Your Vigie runs 2.12.0, which is newer");
  expect(await says("2.9.0", "")).toContain("It says its version to who is signed in: ");
  await update(at, { url: "http://127.0.0.1:1" }, install);
  expect(said.at(-1)).toBe("Your Vigie at http://127.0.0.1:1: It does not answer.");
});

test("where there is no package of Vigie, it says what to do instead", async () => {
  await expect(update(folder({ "package.json": "{}" }).at, {}, install)).rejects.toThrow("To connect an app: ");
  await expect(update(folder({ "a.txt": "" }).at, {}, install)).rejects.toThrow("deploy/update.sh");
});

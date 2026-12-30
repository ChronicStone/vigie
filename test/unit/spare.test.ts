import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { letGo, OTEL, spareIn } from "../../cli/spare.ts";

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })));
function folder(files: Record<string, string | object>) {
  const root = mkdtempSync(join(tmpdir(), "vigie-spare-"));
  folders.push(root);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), typeof text === "string" ? text : JSON.stringify(text));
  }
  return root;
}
const root = join(import.meta.dir, "../..");
const FOLLOWS = "@opentelemetry/auto-instrumentations-node";
const spare = (files: Record<string, string | object>) => spareIn(folder(files)).map(({ names, edits }) => ({ names, edits: Object.keys(edits) }));

test("what follows an app goes when Vigie follows it, and stays when the app asks for it", () => {
  const shop = { name: "shop", scripts: { start: "node --import @vigiejs/sdk/register server.js" }, dependencies: { express: "5", "@vigiejs/sdk": "2", [FOLLOWS]: "0.80" } };
  expect(spare({ "package.json": shop, "server.js": "" })).toEqual([{ names: [FOLLOWS], edits: [] }]);
  expect(spare({ "package.json": shop, "src/tracing.ts": `import "${FOLLOWS}/register";` })).toEqual([]);
  expect(spare({ "package.json": shop, Dockerfile: `CMD node --import ${FOLLOWS}/register server.js` })).toEqual([]);
  expect(spare({ "package.json": { ...shop, scripts: { start: `node --import ${FOLLOWS}/register server.js` } } })).toEqual([]);
  expect(spare({ "package.json": { ...shop, dependencies: { express: "5", [FOLLOWS]: "0.80" } } })).toEqual([]);
});

test("how an app starts is read wherever it is said, and another app that has the package speaks for itself", () => {
  const shop = { name: "shop", scripts: { start: "node server.js" }, dependencies: { express: "5", "@vigiejs/sdk": "2", [FOLLOWS]: "0.80" } };
  expect(spare({ "package.json": shop })).toHaveLength(1);
  const starts = `node --require ${FOLLOWS}/register server.js`;
  for (const file of ["api.Dockerfile", "fly.toml", "Makefile", "shop.service", "infra/main.tf", ".circleci/config.yml"]) expect([file, spare({ "package.json": shop, [file]: starts })]).toEqual([file, []]);
  const both = { "package.json": { name: "all", workspaces: ["apps/*"] }, "bun.lock": "", "apps/shop/package.json": shop, "apps/stock/package.json": { ...shop, name: "stock" } };
  expect(spare({ ...both, "apps/stock/start.sh": starts })).toEqual([{ names: [FOLLOWS], edits: [] }]);
  for (const file of ["k8s/shop.yaml", ".github/workflows/run.yml", "docker/shop/Dockerfile"]) expect([file, spare({ ...both, [file]: starts })]).toEqual([file, []]);
});

/** As 2.3 left an app: what its installer wrote, and what @adonisjs/otel wrote before it, passed through a formatter. */
const written = (file: string) => readFileSync(join(root, file), "utf8").replace(/^\{\{\{[\s\S]*?\}\}\}\n/, "");
const config = Bun.spawnSync(["git", "show", "v2.3.1:packages/adonis/stubs/config/otel.stub"], { cwd: root }).stdout.toString().replace(/^\{\{\{[\s\S]*?\}\}\}\n/, "");
const adonis = {
  "package.json": { name: "shop", dependencies: { "@adonisjs/core": "7", "@vigiejs/adonis": "2", "@adonisjs/otel": "2" } },
  "adonisrc.ts": "export default defineConfig({\n  providers: [\n    () => import('@adonisjs/core/providers/app_provider'),\n    () => import('@adonisjs/otel/otel_provider'),\n    () => import('@vigiejs/adonis/vigie_provider'),\n  ],\n})\n",
  "start/kernel.ts": "router.use([() => import('@adonisjs/otel/otel_middleware'), () => import('@adonisjs/core/bodyparser_middleware')])\n",
  "otel.ts": written("node_modules/@adonisjs/otel/build/stubs/otel.stub"),
  "config/otel.ts": config,
};

// A checkout of a CI has no tags.
test.skipIf(!config)("an app of Adonis lets go of what 2.3 had it install, when nobody wrote in it", () => {
  const at = folder({ ...adonis, "config/otel.ts": config.replaceAll("'", '"').replace(/^( +)/gm, "$1$1") });
  const [found] = spareIn(at);
  expect(found).toMatchObject({ names: ["@adonisjs/otel"] });
  expect(letGo(found!, () => false)).toBe(false);
  expect(readFileSync(join(at, "adonisrc.ts"), "utf8")).toBe(adonis["adonisrc.ts"]);
  expect(existsSync(join(at, "config/otel.ts"))).toBe(true);

  const asked: (readonly string[])[] = [];
  expect(letGo(found!, (_, names) => (asked.push(names), true))).toBe(true);
  expect(asked).toEqual([["@adonisjs/otel"]]);
  expect(existsSync(join(at, "config/otel.ts"))).toBe(false);
  expect(readFileSync(join(at, "otel.ts"), "utf8")).toBe(written("packages/adonis/stubs/otel.stub"));
  expect(readFileSync(join(at, "adonisrc.ts"), "utf8")).toBe(adonis["adonisrc.ts"].replace("    () => import('@adonisjs/otel/otel_provider'),\n", ""));
  expect(readFileSync(join(at, "start/kernel.ts"), "utf8")).toBe("router.use([() => import('@adonisjs/core/bodyparser_middleware')])\n");
});

test("one that somebody wrote in keeps all of it", () => {
  expect(spare({ ...adonis, "config/otel.ts": "export default defineConfig({ samplingRatio: 0.2 })" })).toEqual([]);
  expect(spare({ ...adonis, "config/otel.ts": "", "otel.ts": `import './secrets.js'\n${adonis["otel.ts"]}` })).toEqual([]);
});

test("one that begins as today lets go of what is still listed, and keeps what its code asks for", () => {
  const { "config/otel.ts": _, ...today } = { ...adonis, "otel.ts": OTEL };
  expect(spare(today)).toEqual([{ names: ["@adonisjs/otel"], edits: ["adonisrc.ts", "start/kernel.ts"] }]);
  expect(spare({ ...today, "app/services/orders.ts": "import { record } from '@adonisjs/otel/helpers'" })).toEqual([]);
});

test("check says it in one line, also to an app without definitions", async () => {
  const root = folder({ "package.json": { name: "shop", scripts: { start: "node server.js" }, dependencies: { express: "5.3.0", "@vigiejs/sdk": "2.3.1", "@opentelemetry/auto-instrumentations-node": "0.83.1" } } });
  const { stdout } = Bun.spawn([process.execPath, join(import.meta.dir, "../../cli/vigie.ts"), "check"], { cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME, VIGIE_DATA_DIR: join(root, "data") }, stdin: "ignore", stderr: "ignore" });
  expect(await new Response(stdout).text()).toMatch(/^! Vigie holds @opentelemetry\/auto-instrumentations-node itself now\. To take it out: .*vigie upgrade$/m);
});

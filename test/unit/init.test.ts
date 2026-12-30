/** What `vigie init` finds in a folder, and the one line it writes in a file of somebody else. */
import { afterAll, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { appsIn, managerOf } from "../../cli/apps.ts";
import { init } from "../../cli/commands/init.ts";
import { inAdonis, inNest, inNext, inNuxt, inScript, inVite } from "../../cli/edits.ts";

const root = mkdtempSync(join(tmpdir(), "vigie-init-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let count = 0;
function folder(files: Record<string, string | object>) {
  const at = join(root, String(count++));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(at, name)), { recursive: true });
    writeFileSync(join(at, name), typeof content === "string" ? content : JSON.stringify(content));
  }
  return at;
}
const found = (at: string) => appsIn(at).map((app) => `${app.at || "."} ${app.name} ${app.made}`);

test("each app of a repository is found, and a library is none", () => {
  const files = {
    "apps/api/package.json": { name: "@shop/api", dependencies: { "@adonisjs/core": "7" } },
    "apps/api/adonisrc.ts": "",
    "apps/api/.env.example": "PORT=3333\nAPP_NAME=shop-api # as in Vigie\n",
    "apps/web/package.json": { name: "@shop/web", dependencies: { react: "19" }, devDependencies: { vite: "8" } },
    "apps/web/vite.config.ts": "",
    "apps/web/index.html": "",
    "apps/mail/package.json": { name: "mail", scripts: { start: "node server.js" }, dependencies: { express: "5" } },
    "packages/ui/package.json": { name: "@shop/ui", devDependencies: { vite: "8", vue: "3" } },
    "packages/ui/vite.config.ts": "",
    "packages/nest-kit/package.json": { name: "nest-kit", dependencies: { "@nestjs/core": "12" } },
    "old/shop/package.json": { name: "old", scripts: { start: "node ." }, dependencies: { koa: "2" } },
  };
  const all = ["apps/api shop-api AdonisJS", "apps/mail mail Express", "apps/web web React"];
  expect(found(folder({ ...files, "package.json": { name: "shop", workspaces: ["apps/*", "packages/*"] } }))).toEqual(all);
  expect(found(folder({ ...files, "package.json": { name: "shop", workspaces: { packages: ["./apps/*/"] } } }))).toEqual(all);
  expect(found(folder({ ...files, "package.json": { name: "shop" }, "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n  - '!apps/mail'\n" }))).toEqual([all[0]!, all[2]!]);
});

test("an app alone is found by what makes it", () => {
  const made = (dependencies: object, files: Record<string, string> = {}, scripts = {}) => found(folder({ "package.json": { name: "one", dependencies, scripts }, ...files }))[0];
  expect(made({ "@nestjs/core": "12", express: "5" }, { "src/main.ts": "" })).toBe(". one NestJS");
  expect(made({ nuxt: "4", vue: "3" }, { "nuxt.config.ts": "" })).toBe(". one Nuxt");
  expect(made({ next: "16", react: "19" }, {}, { dev: "next dev" })).toBe(". one Next.js");
  expect(made({ "@sveltejs/kit": "3", svelte: "6", vite: "8" }, { "vite.config.js": "" })).toBe(". one SvelteKit");
  expect(made({ hono: "4" }, {}, { dev: "bun run --hot src/index.ts" })).toBe(". one Hono");
  expect(made({ lodash: "4" }, {}, { start: "node ." })).toBeUndefined();
  expect(appsIn(join(root, "nowhere"))).toEqual([]);
});

test("the lockfile says who installs, also from some folders up", () => {
  const at = folder({ "package.json": {}, "pnpm-lock.yaml": "", "apps/api/package.json": {} });
  expect(managerOf(join(at, "apps/api"))).toBe("pnpm");
  expect(managerOf(folder({ "package.json": {}, "yarn.lock": "" }))).toBe("yarn");
  mkdirSync(join(root, "bare/.git"), { recursive: true });
  expect(managerOf(join(root, "bare"))).toBe("npm");
});

test("the plugin comes after the others, in the hand of who wrote the file", () => {
  expect(inVite("import { defineConfig } from 'vite'\nimport react from '@vitejs/plugin-react'\n\nexport default defineConfig({\n  plugins: [react()],\n})\n")).toBe(
    "import { defineConfig } from 'vite'\nimport react from '@vitejs/plugin-react'\nimport { vigie } from '@vigiejs/web/vite'\n\nexport default defineConfig({\n  plugins: [react(), vigie({ texts: false })],\n})\n",
  );
  expect(inVite('import vue from "@vitejs/plugin-vue";\nexport default defineConfig(({ mode }) => {\n  return {\n    plugins: [\n      vue(),\n    ],\n  };\n});\n')).toContain('import { vigie } from "@vigiejs/web/vite";\nexport default defineConfig(({ mode }) => {\n  return {\n    plugins: [\n      vue(),\n      vigie({ texts: false }),\n    ],');
  expect(inVite("const config = { server: { port: 3000 } }\nmodule.exports = config\n")).toBe("const { vigie } = require('@vigiejs/web/vite')\nconst config = { plugins: [vigie({ texts: false })], server: { port: 3000 } }\nmodule.exports = config\n");
  expect(inNuxt("export default defineNuxtConfig({\n  modules: ['@nuxt/ui'],\n})\n")).toBe("export default defineNuxtConfig({\n  modules: ['@nuxt/ui', '@vigiejs/web/nuxt'],\n  vigie: { texts: false },\n})\n");
  expect(inNuxt("export default { ssr: true, vigie: { server: false } }")).toBe("export default { modules: ['@vigiejs/web/nuxt'], ssr: true, vigie: { server: false } }");
  expect(inNuxt("export default defineNuxtConfig({})")).toBe("export default defineNuxtConfig({ modules: ['@vigiejs/web/nuxt'], vigie: { texts: false } })");
  expect(inNext("import type { NextConfig } from 'next'\n\nconst config: NextConfig = {}\n\nexport default config\n")).toBe("import type { NextConfig } from 'next'\nimport { withVigie } from '@vigiejs/web/next'\n\nconst config: NextConfig = {}\n\nexport default withVigie(config, { texts: false })\n");
});

test("twice changes nothing more, and a file it cannot place it in is left alone", () => {
  for (const [edit, source] of [[inVite, "export default { plugins: [] }"], [inNuxt, "export default defineNuxtConfig({})"], [inNext, "export default {}"], [inNest, "VigieModule.forRoot()"], [inAdonis, "  // definitions: () => import('#vigie'),"]] as const) {
    const once = edit(source)!;
    expect(once).not.toBe(source);
    expect(edit(once)).toBe(once);
  }
  expect(inVite("export default defineConfig({ plugins: pluginsOf(mode) })")).toBeNull();
  expect(inVite("export default mergeConfig")).toBeNull();
  expect(inNest("VigieModule.forRoot({ service: 'shop' })")).toBeNull();
});

test("a script starts it first, and what is no start of the app stays", () => {
  expect(inScript("node server.js")).toBe("node --import @vigiejs/sdk/register server.js");
  expect(inScript("NODE_ENV=production node --enable-source-maps dist/main.js")).toBe("NODE_ENV=production node --import @vigiejs/sdk/register --enable-source-maps dist/main.js");
  expect(inScript("tsc && node dist/index.js")).toBe("tsc && node --import @vigiejs/sdk/register dist/index.js");
  expect(inScript("tsx watch src/index.ts")).toBe("tsx watch --import @vigiejs/sdk/register src/index.ts");
  expect(inScript("bun run --hot src/index.ts")).toBe("bun run --preload @vigiejs/sdk/register --hot src/index.ts");
  expect(inScript("node scripts/migrate.js && node .output/server/index.mjs")).toBe("node scripts/migrate.js && node --import @vigiejs/sdk/register .output/server/index.mjs");
  expect(inScript("node migrate.js; node server.js")).toBe("node migrate.js; node --import @vigiejs/sdk/register server.js");
  expect(inScript("node build")).toBe("node --import @vigiejs/sdk/register build");
  expect(inScript("bun server.ts")).toBe("bun --preload @vigiejs/sdk/register server.ts");
  for (const other of ["node scripts/icons.js && nuxt dev", "node --version", "bun install && vite", "bun run build", "bun run --filter ./apps/* dev", "vite", "bun test", "node --import @vigiejs/sdk/register server.js"]) expect(inScript(other)).toBe(other);
});

/** A Vigie on a server, where somebody says yes at once. */
function vigieThatAllows(asked: unknown[]) {
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const { pathname, origin } = new URL(request.url);
      if (pathname === "/health") return Response.json({ mode: "server" });
      if (pathname === "/api/link/secret") return Response.json({ status: "approved", key: "vk_server", pages: { "shop-web": "vb_page" }, environment: "STG" });
      if (pathname !== "/api/link") return Response.json({});
      asked.push(await request.json());
      return Response.json({ code: "AAAA-BBBB", url: `${origin}/link`, secret: "secret", expiresIn: 60 });
    },
  });
}
test("an app with pages gets its keys in the file that its starter keeps out of git", async () => {
  const has = { "@vigiejs/web": "2", "@vigiejs/sdk": "2" };
  const nuxt = { "package.json": { name: "shop-web", dependencies: { nuxt: "4", ...has } }, "nuxt.config.ts": "export default defineNuxtConfig({})\n", ".env": "SHOP=1\n" };
  const next = { "package.json": { name: "shop-web", scripts: { dev: "next dev" }, dependencies: { next: "16", ...has } }, "next.config.ts": "export default {}\n" };
  const vite = { "package.json": { name: "shop-web", dependencies: { react: "19", ...has }, devDependencies: { vite: "8" } }, "vite.config.ts": "export default { plugins: [] }\n", "index.html": "" };
  const asked: unknown[] = [];
  const said: string[] = [];
  const server = vigieThatAllows(asked);
  const listens = spyOn(console, "log").mockImplementation((line = "") => void said.push(String(line)));
  const url = `http://localhost:${server.port}`;
  try {
    const [inNuxtApp, inNextApp, inViteApp] = [folder(nuxt), folder(next), folder(vite)];
    expect(await Promise.all([inNuxtApp, inNextApp, inViteApp].map((at) => init(at, { url })))).toEqual([0, 0, 0]);
    const keys = `VIGIE_URL=${url}\nVIGIE_KEY=vk_server\nVIGIE_BROWSER_KEY=vb_page\n`;
    expect(readFileSync(join(inNuxtApp, ".env"), "utf8")).toBe(`SHOP=1\n${keys}`);
    expect(readFileSync(join(inNextApp, ".env.local"), "utf8")).toBe(keys);
    // Nothing of this one runs on a server.
    expect(readFileSync(join(inViteApp, ".env.local"), "utf8")).toBe(`VIGIE_URL=${url}\nVIGIE_BROWSER_KEY=vb_page\n`);
    // Adonis sends pages that Vite builds. Its package writes the key of the server, so here only that of the page is.
    const adonis = folder({ "package.json": { name: "shop-web", imports: {}, dependencies: { "@adonisjs/core": "7", "@vigiejs/adonis": "2", ...has }, devDependencies: { vite: "8" } }, "adonisrc.ts": "import { defineConfig } from '@adonisjs/core/app'\n", "config/vigie.ts": "  // definitions: () => import('#vigie'),\n", "ace.js": "", "vite.config.ts": "export default { plugins: [] }\n" });
    expect(await init(adonis, { url })).toBe(0);
    expect(readFileSync(join(adonis, "vite.config.ts"), "utf8")).toContain("plugins: [vigie({ texts: false })]");
    expect(readFileSync(join(adonis, ".env"), "utf8")).toBe(`VIGIE_URL=${url}\nVIGIE_BROWSER_KEY=vb_page\n`);
    // In their quotes, and without semicolons as they have none.
    expect(readFileSync(join(adonis, "vigie.ts"), "utf8")).toStartWith("import { defineAlert } from '@vigiejs/sdk'\n");
    expect(readFileSync(join(adonis, "vigie.ts"), "utf8")).not.toMatch(/"|;$/m);
    // Its build takes what is in src alone, and would stop at a file beside it.
    const api = folder({ "package.json": { name: "shop-api", scripts: { start: "node dist/index.js" }, dependencies: { hono: "5", ...has } }, "tsconfig.json": '{\n  // as the starter has it\n  "compilerOptions": {\n    "rootDir": "./src"\n  }\n}', "src/index.ts": "" });
    expect(await init(api, { url })).toBe(0);
    expect([existsSync(join(api, "src/vigie.ts")), existsSync(join(api, "vigie.ts"))]).toEqual([true, false]);
    // One with pages that asks its database itself starts with the SDK too. Without a start of its own, the line is said.
    const whole = (scripts: object) => folder({ ...nuxt, "package.json": { name: "shop-web", scripts, dependencies: { nuxt: "4", pg: "8", ...has } } });
    const [starts, previews] = [whole({ dev: "nuxt dev", start: "node .output/server/index.mjs" }), whole({ dev: "nuxt dev" })];
    expect([await init(starts, { url }), said.join("\n").includes(".output"), await init(previews, { url })]).toEqual([0, false, 0]);
    expect(JSON.parse(readFileSync(join(starts, "package.json"), "utf8")).scripts).toEqual({ dev: "nuxt dev", start: "node --import @vigiejs/sdk/register .output/server/index.mjs" });
    expect(said.join("\n")).toContain("node --import @vigiejs/sdk/register .output/server/index.mjs");
  } finally {
    listens.mockRestore();
    await server.stop(true);
  }
  const wants = { service: "shop-web", pages: ["shop-web"] };
  expect(asked).toHaveLength(7);
  expect(asked).toEqual(expect.arrayContaining([{ ...wants, server: true }, { ...wants, server: false }]));
  const text = said.join("\n");
  expect(text).toContain(`${url}/logs?live=true&env=STG`);
  // The address of a tunnel is of no use to a CI.
  expect(text).toContain("VIGIE_URL: https://vigie.example.com");
  expect(text).not.toContain("send nothing yet");
}, 20_000);

/** What the module asks of Nuxt, for an app that has a server, for one that has none, and while its pages are drawn. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import vigie, { type Options } from "../build/nuxt/index.js";

const SET = ["VIGIE_URL", "VIGIE_BROWSER_KEY", "VIGIE_DEPLOY_TOKEN", "VIGIE_KEY", "VIGIE_RELEASE", "APP_VERSION"];
const before = Object.fromEntries(SET.map((name) => [name, process.env[name]]));
beforeEach(() => SET.forEach((name) => delete process.env[name]));
afterEach(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });

async function added(options: Options, more: { ssr?: boolean; nitro?: { static?: boolean } } = {}) {
  const nuxt = { options: { rootDir: import.meta.dir, dev: false, sourcemap: {}, app: { baseURL: "/", buildAssetsDir: "/_nuxt/", head: {} as { script?: Record<string, unknown>[] } }, vite: {}, build: { transpile: [] }, plugins: [] as unknown[], ssr: true, tracingChannel: undefined as unknown, ...more, nitro: { ...more.nitro } as Record<string, unknown> }, hook: () => {} };
  await vigie({ url: "https://vigie.example.com", key: "vb_1", ...options }, nuxt as never);
  const { app: { head }, plugins, nitro, tracingChannel } = nuxt.options;
  return { pages: Boolean(head.script?.length && plugins.length), server: Boolean(nitro.plugins && tracingChannel), tag: String(head.script?.[0]?.["data-options"]) };
}

test("an app without a server has nothing in one", async () => {
  expect(await added({})).toMatchObject({ pages: true, server: true });
  for (const [options, more] of [[{}, { ssr: false }], [{}, { nitro: { static: true } }], [{ server: false }, {}]] as const) expect(await added(options, more)).toMatchObject({ pages: true, server: false });
  expect(await added({ server: true }, { ssr: false })).toMatchObject({ pages: true, server: true });
  // It is for the build, and no business of the page.
  expect((await added({ server: true })).tag).not.toContain("server");
});

test("without a key for its pages, they have nothing, and the server goes on", async () => {
  expect(await added({ key: undefined })).toMatchObject({ pages: false, server: true });
  for (const url of ["http://localhost:4310", "http://192.168.1.4:4310", "http://vigie:4310"]) expect(await added({ key: undefined, url })).toMatchObject({ pages: true, server: true });
});

/** The file that Nitro takes in, as it takes it in. */
async function onServer(prerender: boolean, env: Record<string, string> = {}) {
  const { outputs } = await Bun.build({
    entrypoints: [join(import.meta.dir, "../src/nuxt/server.ts")], target: "node", define: { "import.meta.prerender": String(prerender) },
    plugins: [{ name: "options", setup: (build) => { build.onResolve({ filter: /^#vigie$/ }, () => ({ path: "vigie", namespace: "options" })); build.onLoad({ filter: /.*/, namespace: "options" }, () => ({ contents: 'export default { service: "shop", url: "http://127.0.0.1:9" }', loader: "js" })); } }],
  });
  /** One call of the plugin and of its hook for a page, said as JSON. */
  const around = `const hooks = {}; const own = console.error; const run = (plugin) => { plugin({ hooks: { hook: (name, run) => (hooks[name] = run) } }); const page = { head: ['<title>Shop</title><script id="vigie" data-options="{&quot;url&quot;:&quot;https://vigie.example.com&quot;,&quot;key&quot;:&quot;vb_1&quot;,&quot;release&quot;:&quot;1&quot;}" src="/v.js"></script>'] }; hooks["render:html"]?.(page); process.stdout.write(JSON.stringify({ hooks: Object.keys(hooks), wrapped: console.error !== own, head: page.head[0] })); process.exit(0); };`;
  const { stdout, stderr } = Bun.spawnSync(["node", "--input-type=module", "-e", `${around}\n${(await outputs[0]!.text()).replace(/export\s*\{\s*(\w+) as default\s*\};?/, "run($1);")}`], { env: { PATH: process.env.PATH!, ...env } });
  if (!stdout.length) throw new Error(stderr.toString());
  return JSON.parse(stdout.toString()) as { hooks: string[]; wrapped: boolean; head: string };
}

test("while the build draws pages, nothing listens and nothing is sent", async () => {
  expect(await onServer(true, { VIGIE_BROWSER_KEY: "vb_2" })).toMatchObject({ hooks: [], wrapped: false });
  expect(await onServer(false)).toMatchObject({ hooks: ["request", "error"], wrapped: true });
});

test("what the server is told when it starts wins over the build, in the tag that it writes", async () => {
  const { head } = await onServer(false, { VIGIE_PAGE_URL: "https://staging.example.com/", VIGIE_BROWSER_KEY: "vb_2", VIGIE_ENVIRONMENT: "staging", APP_VERSION: "0.0.1", VIGIE_RELEASE: "abc" });
  expect(JSON.parse(/data-options="([^"]*)"/.exec(head)![1]!.replaceAll("&quot;", '"'))).toEqual({ url: "https://staging.example.com", key: "vb_2", environment: "staging", release: "abc" });
  // A name that is set to nothing says nothing.
  expect((await onServer(false, { VIGIE_BROWSER_KEY: "", APP_VERSION: "2" })).head).toContain("&quot;key&quot;:&quot;vb_1&quot;,&quot;release&quot;:&quot;2&quot;");
});

/** What the module asks of Nuxt, for an app that has a server, for one that has none, and while its pages are drawn. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { basename, join } from "node:path";
import vigie, { type Options } from "../build/nuxt/index.js";
import { tagOf } from "../build/plugin/tag.js";

const SET = ["VIGIE_URL", "VIGIE_BROWSER_KEY", "VIGIE_DEPLOY_TOKEN", "VIGIE_KEY", "VIGIE_RELEASE", "APP_VERSION"];
const before = Object.fromEntries(SET.map((name) => [name, process.env[name]]));
beforeEach(() => SET.forEach((name) => delete process.env[name]));
afterEach(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });

async function added(options: Options, more: { ssr?: boolean; nitro?: { static?: boolean } } = {}) {
  const nuxt = { options: { rootDir: import.meta.dir, dev: false, sourcemap: {}, app: { baseURL: "/", buildAssetsDir: "/_nuxt/" }, vite: {}, build: { transpile: [] }, plugins: [] as unknown[], ssr: true, tracingChannel: undefined as unknown, ...more, nitro: { ...more.nitro } as Record<string, unknown> }, hook: () => {} };
  await vigie({ url: "https://vigie.example.com", key: "vb_1", ...options }, nuxt as never);
  const { plugins, nitro, tracingChannel } = nuxt.options;
  const files = ((nitro.plugins ?? []) as string[]).map((file) => basename(file));
  // The head of the app is also in the browser, which would put back a tag that was taken away.
  expect(nuxt.options.app).toEqual({ baseURL: "/", buildAssetsDir: "/_nuxt/" });
  return { pages: files.includes("tag.js") && plugins.length === 2, server: Boolean(files.includes("server.js") && tracingChannel), tag: String((nitro.virtual as Record<string, () => string> | undefined)?.["#vigie-tag"]?.()) };
}

test("an app without a server has nothing in one", async () => {
  expect(await added({})).toMatchObject({ pages: true, server: true });
  for (const [options, more] of [[{}, { ssr: false }], [{}, { nitro: { static: true } }], [{ server: false }, {}]] as const) expect(await added(options, more)).toMatchObject({ pages: true, server: false });
  expect(await added({ server: true }, { ssr: false })).toMatchObject({ pages: true, server: true });
  // It is for the build, and no business of the page.
  expect((await added({ server: true })).tag).not.toContain("server&quot;");
});

test("without a key for its pages, they have nothing, and the server goes on", async () => {
  expect(await added({ key: undefined })).toMatchObject({ pages: false, server: true });
  for (const url of ["http://localhost:4310", "http://192.168.1.4:4310", "http://vigie:4310"]) expect(await added({ key: undefined, url })).toMatchObject({ pages: true, server: true });
});

test("a build that waits for its key: the server that has one writes it, and without one the page has nothing", async () => {
  expect(await added({ key: "later" })).toMatchObject({ pages: true, server: true });
  const later = { key: "later" };
  const without = await onServer("tag", false, {}, later);
  expect(without.head).toBe(HEAD.join(""));
  const given = (await onServer("tag", false, { VIGIE_BROWSER_KEY: "vb_2" }, later)).head;
  expect(optionsIn(given)).toMatchObject({ key: "vb_2" });
  expect(given).not.toContain("application/json");
  // The pages that the build draws keep the place of the key, for `vigie pages`.
  expect(optionsIn((await onServer("tag", true, { VIGIE_BROWSER_KEY: "vb_2" }, later)).head)).toMatchObject({ key: "later" });
});

test("a page that runs no script of its own HTML has only what it says in there, and the rest in its app", async () => {
  expect(await added({})).toMatchObject({ tag: expect.stringMatching(/data-src=.+vigie-[\da-f]{8}\.js\\">\(function/) });
  expect(await added({ inline: false })).toMatchObject({ tag: expect.stringMatching(/type=\\"application\/json\\".+vigie-[\da-f]{8}\.js\\"><\/script>/) });
});

const HEAD = ['<meta charset="utf-8"><title>Shop</title>', '<style nonce="n1">p{}</style>'];
/** The files that Nitro takes in, as it takes them in. */
async function onServer(file: "server" | "tag", prerender: boolean, env: Record<string, string> = {}, more: { hides?: boolean; route?: object; key?: string } = {}) {
  const tag = tagOf({ service: "shop", url: "https://vigie.example.com", key: more.key ?? "vb_1", environment: "test", release: "1" }, "/v.js");
  const reads = { server: 'export default { service: "shop", url: "http://127.0.0.1:9" };', tag: `export const tag = ${JSON.stringify(tag)}, isPublic = true, hides = ${Boolean(more.hides)};` };
  const { outputs } = await Bun.build({
    entrypoints: [join(import.meta.dir, `../src/nuxt/${file}.ts`)], target: "node", define: { "import.meta.prerender": String(prerender) },
    plugins: [{ name: "options", setup: (build) => { build.onResolve({ filter: /^#vigie-/ }, ({ path }) => ({ path, namespace: "options" })); build.onLoad({ filter: /.*/, namespace: "options" }, () => ({ contents: reads[file], loader: "js" })); } }],
  });
  /** One call of the plugin and of its hook for a page, said as JSON. */
  const around = `const hooks = {}; const own = console.error; const run = (plugin) => { plugin({ hooks: { hook: (name, run) => (hooks[name] = run) } }); const page = { head: ${JSON.stringify(HEAD)} }; hooks["render:html"]?.(page, { event: { context: { vigie: () => (${JSON.stringify(more.route)}) } } }); process.stdout.write(JSON.stringify({ hooks: Object.keys(hooks), wrapped: console.error !== own, head: page.head.join("") })); process.exit(0); };`;
  const { stdout, stderr } = Bun.spawnSync(["node", "--input-type=module", "-e", `${around}\n${(await outputs[0]!.text()).replace(/export\s*\{\s*(\w+) as default\s*\};?/, "run($1);")}`], { env: { PATH: process.env.PATH!, ...env } });
  if (!stdout.length) throw new Error(stderr.toString());
  return JSON.parse(stdout.toString()) as { hooks: string[]; wrapped: boolean; head: string };
}

test("the server says what the page is called, and that nothing may be said of one that stays out", async () => {
  const said = async (route?: object, hides = false) => / id="vigie"( data-(?:route|apart)\S*)? data-options/.exec((await onServer("tag", false, {}, { route, hides })).head)?.[1]?.trim();
  expect(await said({ path: "/orders/7781", matched: [{ path: "/orders/:id()" }] }, true)).toBe('data-route="/orders/:id"');
  // One route takes every address of a public site.
  expect(await said({ path: "/guides/first-order", matched: [{ path: "/:slug(.*)*" }] })).toBe('data-route="/guides/first-order"');
  expect(await said({ path: "/reset", matched: [{ path: "/reset" }], meta: { vigie: false } })).toBe("data-apart");
  // Without a server nobody knows it yet. It matters when some page stays out.
  expect(await said()).toBeUndefined();
  expect(await said(undefined, true)).toBe("data-apart");
});

const optionsIn = (head: string) => JSON.parse(/data-options="([^"]*)"/.exec(head)![1]!.replaceAll("&quot;", '"'));

test("while the build draws pages, nothing listens and nothing is sent", async () => {
  expect(await onServer("server", true, { VIGIE_BROWSER_KEY: "vb_2" })).toMatchObject({ hooks: [], wrapped: false });
  expect(await onServer("server", false)).toMatchObject({ hooks: ["request", "error"], wrapped: true });
});

test("the tag is written in the HTML, after its letters and before its styles, with the nonce of the page", async () => {
  const { head, hooks } = await onServer("tag", false);
  expect(hooks).toEqual(["render:html"]);
  expect(head).toMatch(/^<meta charset="utf-8"><script nonce="n1" id="vigie" data-options="[^"]+" data-src="\/v\.js">.+<\/script><title>Shop<\/title><style nonce="n1">p\{\}<\/style>$/);
});

test("what the server is told when it starts wins over the build, but not for the pages that a build draws", async () => {
  const env = { VIGIE_PAGE_URL: "https://staging.example.com/", VIGIE_BROWSER_KEY: "vb_2", VIGIE_ENVIRONMENT: "staging", APP_VERSION: "0.0.1", VIGIE_RELEASE: "abc" };
  expect(optionsIn((await onServer("tag", false, env)).head)).toEqual({ service: "shop", url: "https://staging.example.com", key: "vb_2", environment: "staging", release: "abc" });
  expect(optionsIn((await onServer("tag", true, env)).head)).toMatchObject({ key: "vb_1", environment: "test" });
  // A name that is set to nothing says nothing.
  expect(optionsIn((await onServer("tag", false, { VIGIE_BROWSER_KEY: "", APP_VERSION: "2" })).head)).toMatchObject({ key: "vb_1", release: "1" });
});

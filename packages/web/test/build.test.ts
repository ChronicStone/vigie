/** Real builds of a small React app with the package as it is published: what comes out, what is sent, and what an app without a Vigie gets. */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { build, createLogger, type InlineConfig } from "vite";
import { mapId } from "../../../server/lib/map-id.ts";
import { findOriginals, type FlatSourceMap } from "../../../server/lib/source-map.ts";
import { withVigie } from "../build/next/index.js";
import { type Options, vigie } from "../build/vite/index.js";
import { COMMITS } from "../src/plugin/settings.ts";

/** Inside the repository, where react is found. */
const root = mkdtempSync(join(import.meta.dir, ".app-"));
const got: { id: string; version: string | null; token: string | null; map: FlatSourceMap & { sourcesContent?: unknown } }[] = [];
let refuses = false;
const server = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  async fetch(request) {
    if (refuses) return Response.json({ error: "This token may not do that." }, { status: 403 });
    got.push({ id: new URL(request.url).searchParams.get("id")!, version: new URL(request.url).searchParams.get("version"), token: request.headers.get("authorization"), map: JSON.parse(gunzipSync(await request.bytes()).toString()) });
    return Response.json({});
  },
});
const URL_HERE = `http://127.0.0.1:${server.port}`;
/** What a CI that runs these tests says of its own commit is not of this app. */
const SET = [...COMMITS, "VIGIE_URL", "VIGIE_BROWSER_KEY", "VIGIE_DEPLOY_TOKEN", "VIGIE_KEY", "VIGIE_BUILD", "VIGIE_WORDS", "VIGIE_RELEASE", "APP_VERSION"];

beforeAll(() => {
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "package.json"), '{ "name": "@acme/shop", "version": "1.2.0", "type": "module" }');
  writeFileSync(join(root, "index.html"), '<!doctype html><html><head><title>Shop</title></head><body><div id="root"></div><script type="module" src="/src/main.js"></script></body></html>');
  writeFileSync(join(root, "src/main.js"), 'import { createElement } from "react";\nimport { createRoot } from "react-dom/client";\nimport("./late.js");\ncreateRoot(document.getElementById("root")).render(createElement("p", null, "Shop"));');
  writeFileSync(join(root, "src/late.js"), 'export function pay(basket) {\n  throw new Error("no card " + basket);\n}\nglobalThis.pay = pay;');
});
beforeEach(() => {
  got.length = 0;
  refuses = false;
  for (const name of SET) delete process.env[name];
});
afterAll(async () => {
  void server.stop(true);
  await Bun.$`rm -rf ${root}`;
});

async function built(options: Options | null, more: InlineConfig = {}) {
  const says: string[] = [];
  const customLogger = { ...createLogger("info"), info: (text: string) => void says.push(text), warn: (text: string) => void says.push(text), error: (text: string) => void says.push(text) };
  const outDir = join(root, `dist-${Bun.randomUUIDv7()}`);
  await build({ root, configFile: false, customLogger, build: { outDir }, plugins: options ? [vigie(options)] : [], ...more });
  const files = readdirSync(join(outDir, "assets")).toSorted();
  return { says: says.filter((line) => line.includes("vigie:")), files, read: (name: RegExp) => readFileSync(join(outDir, "assets", files.find((file) => name.test(file))!), "utf8"), html: readFileSync(join(outDir, "index.html"), "utf8") };
}

test("what must be there first is in the page, before the app, and says where the rest is", async () => {
  const { html, files, says } = await built({ url: `${URL_HERE}/`, key: "vk_page", release: "abc", maps: false });
  const [, options] = /<script id="vigie" data-options="([^"]+)" data-src="\/assets\/vigie-[\da-f]{8}\.js">(?!<).+?<\/script>/s.exec(html)!;
  expect(JSON.parse(options!.replaceAll("&quot;", '"'))).toEqual({ service: "shop", url: URL_HERE, key: "vk_page", release: "abc", environment: "production", build: expect.any(String), words: ["assets", "root"] });
  expect(html.indexOf('id="vigie"')).toBeLessThan(html.indexOf('type="module"'));
  expect(files.filter((name) => name.endsWith(".map"))).toEqual([]);
  expect(says).toEqual([expect.stringMatching(/^vigie: shop · React · \d+\.\d kB once the page is there$/)]);
});

test("the maps are sent without the code, none is published, and they lead to the line", async () => {
  Object.assign(process.env, { VIGIE_URL: URL_HERE, VIGIE_DEPLOY_TOKEN: "vd_1" });
  const { html, files, read, says } = await built({});
  expect(files.filter((name) => name.endsWith(".map"))).toEqual([]);
  expect(says[0]).toContain("source maps sent, none published");
  expect(read(/^late-/)).not.toContain("sourceMappingURL");
  expect(JSON.stringify([html, ...files.map((name) => read(new RegExp(`^${name}$`)))])).not.toContain("vd_1");
  const release = /build&quot;:&quot;(\w+)/.exec(html)![1]!;
  // The second file is loaded by the first, to which Vite adds a line at the very end.
  for (const [name, text, source, line] of [["late", "no card", "src/late.js", 2], ["index", "Shop", "src/main.js", 4]] as const) {
    const code = read(new RegExp(`^${name}-`)).split("\n");
    const at = code.findIndex((each) => each.includes(text));
    const { map, token } = got.find(({ id }) => id === mapId(release, `assets/${files.find((file) => file.startsWith(`${name}-`))}`))!;
    expect([token, map.sourcesContent]).toEqual(["Bearer vd_1", undefined]);
    const [original] = findOriginals(map, [{ line: at, column: code[at]!.lastIndexOf(text) }]);
    expect([original!.source.endsWith(source), original!.line + 1]).toEqual([true, line]);
    // From the top of the repository, where Vigie looks for the lines around it.
    expect(original!.source).toStartWith("packages/web/test/.app-");
  }
});

test("an image without .git names the files from the highest folder with a lock file", async () => {
  Object.assign(process.env, { VIGIE_URL: URL_HERE, VIGIE_DEPLOY_TOKEN: "vd_1", SOURCE_COMMIT: "c".repeat(40) });
  const sourcesOf = async (lock: boolean) => {
    const image = mkdtempSync(join(tmpdir(), "vigie-image-"));
    const app = join(image, "apps/web");
    mkdirSync(join(app, "src"), { recursive: true });
    if (lock) writeFileSync(join(image, "bun.lock"), "{}");
    writeFileSync(join(app, "package.json"), '{ "name": "web", "version": "1.2.0", "type": "module" }');
    writeFileSync(join(app, "index.html"), '<!doctype html><html><head></head><body><script type="module" src="/src/main.js"></script></body></html>');
    writeFileSync(join(app, "src/main.js"), 'document.title = "Shop";');
    got.length = 0;
    await build({ root: app, configFile: false, logLevel: "silent", plugins: [vigie()] });
    expect(readFileSync(join(app, "dist/index.html"), "utf8")).toContain("c".repeat(40));
    await Bun.$`rm -rf ${image}`;
    return got.flatMap(({ map }) => map.sources).filter((source) => source?.endsWith("main.js"));
  };
  expect(await sourcesOf(true)).toEqual(["apps/web/src/main.js"]);
  expect(got[0]!.version).toBe("c".repeat(40));
  // Only the folder of the app: VIGIE_SOURCE_PREFIX says where it is.
  expect(await sourcesOf(false)).toEqual(["src/main.js"]);
});

test("of a Next build, the maps of the styles go too, and no map in parts is sent with its code", async () => {
  Object.assign(process.env, { VIGIE_URL: URL_HERE, VIGIE_DEPLOY_TOKEN: "vd_1" });
  const app = mkdtempSync(join(tmpdir(), "vigie-next-"));
  const chunks = join(app, ".next/static/chunks");
  mkdirSync(chunks, { recursive: true });
  mkdirSync(join(app, "app/orders"), { recursive: true });
  writeFileSync(join(app, "app/orders/page.tsx"), "export default async () => fetch(`https://api.shop.example/billing/${id}`)");
  const part = { version: 3, sources: ["turbopack:///[project]/src/pay.ts"], sourcesContent: ["const MARGIN = 0.42;"], names: ["pay"], mappings: "AAAA" };
  writeFileSync(join(chunks, "a.js.map"), JSON.stringify({ version: 3, sources: [], sections: [{ offset: { line: 0, column: 0 }, map: part }] }));
  writeFileSync(join(chunks, "a.css.map"), JSON.stringify({ ...part, sources: ["a.css"] }));
  const here = process.cwd();
  try {
    process.chdir(app);
    const config = await withVigie({}, { service: "shop" })("phase-production-build", {});
    expect((JSON.parse(config.env!.VIGIE_PAGE!) as { words: string[] }).words).toEqual(["billing"]);
    await config.compiler!.runAfterProductionCompile!({ projectDir: app, distDir: join(app, ".next") });
  } finally {
    process.chdir(here);
  }
  expect(readdirSync(chunks)).toEqual([]);
  expect(got.map(({ map }) => map)).toEqual([{ version: 3, sections: [{ offset: { line: 0, column: 0 }, map: { version: 3, names: ["pay"], mappings: "AAAA", sources: [expect.stringMatching(/src\/pay\.ts$/)] } }] }] as never);
  await Bun.$`rm -rf ${app}`;
});

test("without a token the build says it in one line, and a Vigie that refuses fails nothing", async () => {
  const far = { url: "https://vigie.example.invalid" };
  expect((await built(far)).says).toEqual([expect.stringContaining("no VIGIE_DEPLOY_TOKEN, so stacks stay minified")]);
  // A server that is reached through a tunnel looks near, and asks for the token all the same.
  expect((await built({ url: URL_HERE, key: "vb_1" })).says).toEqual([expect.stringContaining("no VIGIE_DEPLOY_TOKEN")]);
  refuses = true;
  Object.assign(process.env, { VIGIE_URL: URL_HERE, VIGIE_DEPLOY_TOKEN: "vd_1" });
  const { says, files } = await built({});
  expect(says.at(-1)).toContain("the source maps were not sent, so stacks stay minified. 403");
  expect(files.filter((name) => name.endsWith(".map"))).toEqual([]);
});

test("a server that asks for a key, and none: the pages have nothing, and the build says why", async () => {
  const plain = await built(null);
  const { says, html, files } = await built({ url: "https://vigie.example.invalid", maps: false });
  expect(says).toEqual(["vigie: shop · no VIGIE_BROWSER_KEY, so the pages send nothing"]);
  expect(html).toBe(plain.html);
  expect(files).toEqual(plain.files);
});

test("maps that the app asked for stay where they are", async () => {
  Object.assign(process.env, { VIGIE_URL: URL_HERE, VIGIE_DEPLOY_TOKEN: "vd_1" });
  const outDir = join(root, "dist-own");
  await build({ root, configFile: false, logLevel: "silent", build: { outDir, sourcemap: true }, plugins: [vigie()] });
  expect(readdirSync(join(outDir, "assets")).filter((name) => name.endsWith(".map")).length).toBeGreaterThan(0);
  expect(got.length).toBeGreaterThan(0);
});

test("without a Vigie the app is the same as without the plugin", async () => {
  const [plain, off] = [await built(null), await built({})];
  expect(off.says).toEqual([expect.stringContaining("VIGIE_URL is not set, so this build sends nothing")]);
  expect(off.html).toBe(plain.html);
  expect(off.files).toEqual(plain.files);
});

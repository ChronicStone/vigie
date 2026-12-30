/** The same variables say the same thing, however an app starts. Each entry is asked for real what it read. */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NAMES } from "../../sdk/env.ts";

const ROOT = join(import.meta.dir, "../..");
const ALL = { VIGIE_KEY: "vk_said", VIGIE_SERVICE: "shop-api", VIGIE_ENVIRONMENT: "production", VIGIE_RELEASE: "4.2.0" };
const BEFORE = { VIGIE_KEY: "vk_said", APP_NAME: "shop-api", APP_ENV: "production", APP_VERSION: "4.2.0" };
const READ = { key: "vk_said", service: "shop-api", environment: "production", release: "4.2.0" };
const PRELOADED = ["--import", "@vigiejs/sdk/register", "-e", `import("@vigiejs/sdk").then(({ event, vigie }) => vigie.events("order", { paid: event({}) }).paid.emit({}))`];
type Read = Partial<Record<keyof typeof READ | "answers", string>>;

/** One process with this environment and nothing of ours, and what arrives of it: who it says it is, and with which key. */
async function sent(runtime: string, args: string[], env: Record<string, string>): Promise<Read> {
  const { promise, resolve } = Promise.withResolvers<Read>();
  using vigie = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (new URL(request.url).pathname !== "/v1/events") return Response.json({});
      const text = await request.text();
      const [{ service, environment, release }] = text.startsWith("[") ? JSON.parse(text) : [JSON.parse(text.split("\n")[0]!)];
      resolve({ key: request.headers.get("authorization")?.replace("Bearer ", ""), service, environment, release });
      return Response.json({});
    },
  });
  const app = Bun.spawn([runtime, ...args], { cwd: ROOT, env: { PATH: process.env.PATH!, HOME: process.env.HOME!, VIGIE_URL: `http://127.0.0.1:${vigie.port}`, ...env }, stdout: "ignore", stderr: "pipe" });
  const ended = app.exited.then(async () => (await Bun.sleep(200), Promise.reject(new Error(`Nothing was sent. ${await new Response(app.stderr).text()}`))));
  try {
    return await Promise.race([promise, ended]);
  } finally {
    app.kill();
    ended.catch(() => {});
  }
}
/** What one entry holds once it has read its environment, in a process of its own. */
async function held(code: string, env: Record<string, string>): Promise<Read & { url?: string }> {
  const app = Bun.spawn(["bun", "-e", code], { cwd: ROOT, env: { PATH: process.env.PATH!, HOME: process.env.HOME!, VIGIE_URL: "http://vigie.example", ...env }, stdout: "pipe", stderr: "inherit" });
  return JSON.parse(await new Response(app.stdout).text());
}
const adonis = (config = "{}") => `import { defineConfig, settled } from "./packages/adonis/src/define_config.ts"; const config = defineConfig(${config}); const { service, environment, release } = settled(config); console.log(JSON.stringify({ url: config.url, key: config.key, answers: config.answers, service, environment, release }))`;
const nest = (config = "{}") => `import { resolveConfig } from "./packages/nestjs/src/config.ts"; const { url, key, answers, service, environment, version } = resolveConfig(${config}); console.log(JSON.stringify({ url, key, answers, service, environment, release: version }))`;
const page = `import { settingsOf } from "./packages/web/src/plugin/settings.ts"; const { service, environment, release } = settingsOf({}, process.env, { root: ".", mode: "production" }); console.log(JSON.stringify({ service, environment, release }))`;

describe("VIGIE_KEY, VIGIE_SERVICE, VIGIE_ENVIRONMENT and VIGIE_RELEASE", () => {
  // The other names are there too, and say something else: ours come first.
  const env = { ...ALL, APP_NAME: "other", OTEL_SERVICE_NAME: "other", APP_ENV: "other", NODE_ENV: "test", APP_VERSION: "0" };
  test("@vigiejs/sdk/register", async () => expect(await sent("node", PRELOADED, env)).toEqual(READ), 30_000);
  test("@vigiejs/adonis", async () => expect(await held(adonis(), env)).toMatchObject(READ));
  test("@vigiejs/nestjs", async () => expect(await held(nest(), env)).toMatchObject(READ));
  test("@vigiejs/web, on the server and in its pages", async () => {
    const { key: _, ...about } = READ;
    expect(await held(page, env)).toEqual(about);
    const built = `import { open } from "./packages/web/src/server/send.ts"; open({ url: "http://built.example", service: "built", environment: "built", release: "built" }); globalThis[Symbol.for("vigie.server")].send({ message: "one" }); setTimeout(() => {}, 3000)`;
    expect(await sent("bun", ["-e", built], env)).toEqual(READ);
  }, 30_000);
});

describe("the names that an app has already", () => {
  test("@vigiejs/sdk/register", async () => expect(await sent("node", PRELOADED, BEFORE)).toEqual(READ), 30_000);
  test("@vigiejs/adonis", async () => expect(await held(adonis(), BEFORE)).toMatchObject(READ));
  test("@vigiejs/nestjs", async () => expect(await held(nest(), BEFORE)).toMatchObject(READ));
});

describe("in Adonis and Nest", () => {
  test("VIGIE_ANSWERS is read by both", async () => {
    for (const code of [adonis(), nest()]) expect(await held(code, { VIGIE_ANSWERS: "va_said" })).toMatchObject({ answers: "va_said" });
  });
  test("what the code says comes first, and what was left empty was not said", async () => {
    for (const code of [adonis, nest]) {
      expect(await held(code('{ service: "worker" }'), ALL)).toMatchObject({ ...READ, service: "worker" });
      expect(await held(code(), { ...BEFORE, VIGIE_SERVICE: "", VIGIE_RELEASE: "" })).toMatchObject(READ);
    }
  });
  test("a config of Adonis whose `url` is nothing sends nothing, whatever the environment says", async () => {
    expect((await held(adonis("{ url: undefined }"), ALL)).url).toBeUndefined();
    expect((await held(adonis(), ALL)).url).toBe("http://vigie.example");
  });
});

test("each of these names is in the docs", () => {
  const page = readFileSync(join(ROOT, "site/content/docs/05.reference/03.app-env.md"), "utf8");
  expect(Object.values(NAMES).flat().filter((name) => !page.includes(`\`${name}\``))).toEqual([]);
});

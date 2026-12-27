/** `vigie init` on an app that something else watches: its start is not touched, and the lines to have it in both are those of that app. */
import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { appsIn } from "../../cli/apps.ts";
import { init } from "../../cli/commands/init.ts";
import { watching } from "../../cli/watching.ts";
import { firstRequest, nameEnv, setEnv } from "../../sdk/setup.ts";

const root = mkdtempSync(join(tmpdir(), "vigie-watching-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let count = 0;
function folder(dependencies: Record<string, string>, files: Record<string, string> = {}, scripts: Record<string, string> = { start: "node server.js" }) {
  const at = join(root, String(count++));
  for (const [name, content] of Object.entries({ "package.json": JSON.stringify({ name: "shop-api", scripts, dependencies }, null, 2), ...files })) {
    mkdirSync(dirname(join(at, name)), { recursive: true });
    writeFileSync(join(at, name), content);
  }
  return at;
}
const what = (at: string) => watching(appsIn(at)[0]!);

let heard: (string | null)[] = [];
let server: Bun.Server<undefined>;
beforeEach(() => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/health") return Response.json({ mode: "server" });
    if (pathname === "/api/link/given/heard" && searchParams.get("service") === "shop-api") { const name = heard.shift(); return Response.json({ request: name ? { name, at: 1 } : null }); }
    return pathname.startsWith("/otlp") ? Response.json({}) : Response.json({ error: "No" }, { status: 404 });
  } });
});
afterEach(() => server.stop(true));

test("the lines are theirs, with Vigie in them, and name the file where they go", () => {
  const sdk = `import { NodeSDK } from "@opentelemetry/sdk-node";\nnew NodeSDK({ serviceName: "shop", traceExporter: new OTLPTraceExporter({ url: "https://traces.shop.example" }) }).start();`;
  expect(what(folder({ express: "5", "@opentelemetry/sdk-node": "0.57.0" }, { "src/tracing.ts": sdk }))).toMatchObject({ by: "OpenTelemetry", follows: true, file: "src/tracing.ts", lines: expect.stringContaining('traceExporter: alsoToVigie(new OTLPTraceExporter({ url: "https://traces.shop.example" })),') });
  // The one that a script loads, whatever its name.
  const many = `new NodeSDK({ spanProcessors: [batch(tempo), sampled] }).start();`;
  expect(what(folder({ express: "5", "@opentelemetry/sdk-node": "2" }, { "boot/watch.mjs": many }, { start: "node --import ./boot/watch.mjs server.js" }))).toMatchObject({ file: "boot/watch.mjs", lines: expect.stringContaining("spanProcessors: [batch(tempo), sampled, vigieSpans()],") });
  expect(what(folder({ next: "16", "@vercel/otel": "2" }, { "instrumentation.ts": `import { registerOTel } from "@vercel/otel";\nexport const register = () => registerOTel({ serviceName: "shop" });` }, { dev: "next dev" }))).toMatchObject({ file: "instrumentation.ts", lines: expect.stringContaining('spanProcessors: ["auto", vigieSpans()],') });
});

test("Sentry is told by its version: with OpenTelemetry inside, and since 11 without", () => {
  const files = { "instrument.mjs": `import * as Sentry from "@sentry/node";\nSentry.init({ dsn: "https://key@sentry.shop.example/1" });` };
  expect(what(folder({ express: "5", "@sentry/node": "^10.2.0" }, files))).toMatchObject({ by: "Sentry 10", follows: true, file: "instrument.mjs", lines: expect.stringContaining("openTelemetrySpanProcessors: [vigieSpans()],") });
  expect(what(folder({ express: "5", "@sentry/node": "^10.2.0" }, { ...files, "node_modules/@sentry/node/package.json": '{ "version": "11.29.0" }' }, { start: "node --import ./instrument.mjs server.js" }))).toMatchObject({ by: "Sentry 11", follows: false, file: "package.json", lines: '"start": "node --import @vigiejs/sdk/register --import ./instrument.mjs server.js"' });
  expect(what(folder({ next: "16", "@sentry/nextjs": "11" }, {}, { dev: "next dev" }))).toMatchObject({ lines: "", more: expect.stringContaining("#sentry") });
  // Of a page, not of a server.
  expect(what(folder({ express: "5", "@sentry/react": "11" }))).toBeUndefined();
});

test("an agent, one that variables set, and an app that Vigie starts already", () => {
  expect(what(folder({ express: "5", "dd-trace": "6" }))).toMatchObject({ by: "Datadog", follows: false, lines: '"start": "node --import @vigiejs/sdk/register server.js"' });
  expect(what(folder({ express: "5", "@opentelemetry/auto-instrumentations-node": "0.83" }))).toMatchObject({ follows: true, lines: "", more: expect.stringContaining("#set-by-variables") });
  expect(what(folder({ express: "5", "@vigiejs/sdk": "2", "@opentelemetry/auto-instrumentations-node": "0.83" }))).toBeUndefined();
  expect(what(folder({ express: "5", "@sentry/node": "11" }, {}, { start: "node --import @vigiejs/sdk/register server.js" }))).toBeUndefined();
  expect(what(folder({ express: "5" }))).toBeUndefined();
});

test("init leaves the start as it is, says the lines, and does not say that it heard the app", async () => {
  const start = { start: "node --require ./otel.cjs server.js" };
  const at = folder({ express: "5", "@vigiejs/sdk": "2", "@opentelemetry/sdk-node": "2" }, { "otel.cjs": `const sdk = new NodeSDK({ traceExporter: theirs });` }, start);
  const [before, said]: [string, string[]] = [readFileSync(join(at, "package.json"), "utf8"), []];
  const listens = spyOn(console, "log").mockImplementation((line = "") => void said.push(String(line)));
  try {
    expect(await init(at, { url: `http://127.0.0.1:${server.port}`, key: "vk_1" })).toBe(0);
  } finally {
    listens.mockRestore();
  }
  expect(readFileSync(join(at, "package.json"), "utf8")).toBe(before);
  expect(readFileSync(join(at, "otel.cjs"), "utf8")).toContain("traceExporter: theirs");
  const text = said.join("\n");
  expect(text).toContain("OpenTelemetry watches this app already. How it starts stays as it is");
  expect(text).toContain("traceExporter: alsoToVigie(theirs),");
  expect(text).toContain("Vigie takes what this key sends");
  expect(text).toContain("It is in Vigie when the request is at");
  expect(text).not.toMatch(/Vigie heard|starts it first/);

  // The lines are in: nothing is said twice.
  writeFileSync(join(at, "otel.cjs"), `const { alsoToVigie } = require("@vigiejs/sdk/spans"); new NodeSDK({ traceExporter: alsoToVigie(theirs) });`);
  expect(what(at)).toMatchObject({ isIn: true, file: "otel.cjs" });
});

test("it heard the app when there is a request of it, and says so of nothing else", async () => {
  const vigie = { url: `http://127.0.0.1:${server.port}`, mode: "server" } as const;
  heard = [null, "GET /orders/:id"];
  expect(await firstRequest(vigie, "shop-api", { secret: "given" })).toMatchObject({ service: "shop-api", name: "GET /orders/:id" });
  heard = [null, null, null];
  expect(await firstRequest(vigie, "shop-api", { secret: "given", most: 100 })).toBeUndefined();
  // An older Vigie, and a key that came from elsewhere.
  expect(await firstRequest(vigie, "shop-api", { secret: "unknown" })).toBeUndefined();
  expect(await firstRequest(vigie, "shop-api", {})).toBeUndefined();
});

test("what is in git keeps its values: .env.example gets the names that it lacks", async () => {
  expect(nameEnv("PORT=3333\n  export VIGIE_URL=https://vigie.shop.example # ours\n", "VIGIE_URL", "VIGIE_KEY")).toBe("PORT=3333\n  export VIGIE_URL=https://vigie.shop.example # ours\nVIGIE_KEY=\n");
  const at = folder({ express: "5", "@vigiejs/sdk": "2", "@opentelemetry/sdk-node": "2" }, { ".env.example": "VIGIE_URL=https://vigie.shop.example\nPORT=1" });
  const listens = spyOn(console, "log").mockImplementation(() => {});
  try {
    for (let i = 0; i < 2; i++) expect(await init(at, { url: `http://127.0.0.1:${server.port}`, key: "vk_1" })).toBe(0);
  } finally {
    listens.mockRestore();
  }
  expect(readFileSync(join(at, ".env.example"), "utf8")).toBe("VIGIE_URL=https://vigie.shop.example\nPORT=1\nVIGIE_KEY=\n");
  expect(readFileSync(join(at, ".env"), "utf8")).toContain("VIGIE_KEY=vk_1");
});

test("another Vigie takes the place of the first in .env, and the key of the first is not lost", async () => {
  const at = folder({ express: "5", "@vigiejs/sdk": "2", "@opentelemetry/sdk-node": "2" }, { ".env": "PORT=1\nVIGIE_URL=https://vigie.shop.example\nVIGIE_KEY=vk_first\n" });
  const said: string[] = [];
  const listens = spyOn(console, "log").mockImplementation((line = "") => void said.push(String(line)));
  const url = `http://127.0.0.1:${server.port}`;
  try {
    for (let i = 0; i < 2; i++) await init(at, { url, key: "vk_second" });
  } finally {
    listens.mockRestore();
  }
  expect(readFileSync(join(at, ".env"), "utf8")).toBe(`PORT=1\n# VIGIE_URL=https://vigie.shop.example\nVIGIE_URL=${url}\n# VIGIE_KEY=vk_first\nVIGIE_KEY=vk_second\n`);
  expect(said.join("\n").split("said something else there")).toHaveLength(2);
  // Back to the first, and then the second again: each is kept once, and the comments are no lines to change.
  const back = setEnv(setEnv("VIGIE_KEY=vk_1\n", "VIGIE_KEY", "vk_2"), "VIGIE_KEY", "vk_1");
  expect(back).toBe("# VIGIE_KEY=vk_1\n# VIGIE_KEY=vk_2\nVIGIE_KEY=vk_1\n");
  expect(setEnv(back, "VIGIE_KEY", "vk_2")).toBe("# VIGIE_KEY=vk_1\n# VIGIE_KEY=vk_2\nVIGIE_KEY=vk_2\n");
  // A name with nothing beside it had nothing to lose.
  expect(setEnv("VIGIE_KEY=\n", "VIGIE_KEY", "vk_1")).toBe("VIGIE_KEY=vk_1\n");
});

test("the line to paste asks for Vigie as the file asks for the rest, or the app would not start", () => {
  const otel = { express: "5", "@opentelemetry/sdk-node": "2" };
  const [asks, imports] = ['const { alsoToVigie } = require("@vigiejs/sdk/spans");', 'import { alsoToVigie } from "@vigiejs/sdk/spans";'];
  const required = `const { NodeSDK } = require("@opentelemetry/sdk-node");\nnew NodeSDK({ traceExporter: theirs }).start();`;
  const imported = `import { NodeSDK } from "@opentelemetry/sdk-node";\nimport { createRequire } from "node:module";\nconst own = createRequire(import.meta.url), require = own;\nnew NodeSDK({ traceExporter: require("./theirs") }).start();`;
  const lines = (files: Record<string, string>, more: object = {}) => {
    const at = folder(otel, files);
    writeFileSync(join(at, "package.json"), JSON.stringify({ ...(JSON.parse(readFileSync(join(at, "package.json"), "utf8")) as object), ...more }));
    return what(at)!.lines;
  };
  expect(lines({ "tracing.js": required })).toStartWith(`${asks}\n\ntraceExporter: alsoToVigie(theirs),`);
  expect(lines({ "tracing.cjs": required }, { type: "module" })).toStartWith(asks);
  expect(lines({ "tracing.js": imported })).toStartWith(imports);
  expect(lines({ "tracing.ts": "new NodeSDK({ traceExporter: theirs });" })).toStartWith(imports);
  // The file was not found: the app says which kind its own are.
  expect([lines({}), lines({}, { type: "module" }), lines({ "tsconfig.json": "{}" })].map((text) => text.split("\n")[0])).toEqual([asks, imports, imports]);
  // Of a build with Sentry inside, and a script to start with: neither is a line of `require`.
  const sentry = what(folder({ express: "5", "@sentry/node": "10" }, { "instrument.js": `const Sentry = require("@sentry/node");\nSentry.init({});` }))!;
  expect(sentry.lines).toStartWith('const { vigieSpans } = require("@vigiejs/sdk/spans");');
});

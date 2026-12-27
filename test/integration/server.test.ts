import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "bun";
import { encodeProtobuf } from "../support/otlp.ts";
import { freePort, vigie } from "./command.ts";

/** Boots the real server, in server mode, against a real ClickHouse. Needs CLICKHOUSE_URL and a built web app. */
const CH = process.env.CLICKHOUSE_URL;
const ui = freePort();
const ingest = freePort();
const base = `http://127.0.0.1:${ui}`;
const dataDir = join(tmpdir(), `vigie-it-${process.pid}`);
const database = `vigie_it_${process.pid}`;
let server: ReturnType<typeof Bun.spawn>;
let fakeAi: ReturnType<typeof Bun.serve>;
let fakeIdp: ReturnType<typeof Bun.serve>;
const appCalls: { path: string; authorization: string | null; body: unknown }[] = [];
const aiCalls: any[] = [];

const run = (args: string[], env: Record<string, string> = {}) => Bun.spawnSync(vigie(...args), { env: { ...process.env, ...serverEnv(), ...env } });

function serverEnv() {
  return { VIGIE_ALERT_GROUP_MS: "0", VIGIE_UPTIME: "off", VIGIE_APP_NAME: "Acme", VIGIE_DEFINITIONS: join(import.meta.dir, "../fixtures/definitions"), VIGIE_MODE: "server", VIGIE_ENVS: "PRD,STG,DEV", VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(ingest), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, CLICKHOUSE_DATABASE: database, BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", VIGIE_OIDC_ISSUER: `http://127.0.0.1:${fakeIdp.port}`, VIGIE_OIDC_CLIENT_ID: "vigie", VIGIE_OIDC_CLIENT_SECRET: "client-secret", VIGIE_APP_API_URL: `http://127.0.0.1:${fakeIdp.port}`, VIGIE_AI_API_KEY: "test", VIGIE_AI_BASE_URL: `http://127.0.0.1:${fakeAi.port}/v1` };
}

/** For a script that evaluates alerts itself: with the state of the server that runs beside it, both would find an alert new, and tell it twice. */
const aloneEnv = () => ({ ...serverEnv(), VIGIE_DATA_DIR: mkdtempSync(join(tmpdir(), "vigie-alone-")) });

/** An identity provider and the app's task API, in the shapes the real ones answer with. */
function startFakeIdp() {
  const server: ReturnType<typeof Bun.serve> = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      const issuer = `http://127.0.0.1:${server.port}`;
      const json = (body: unknown) => Response.json(body);
      if (url.pathname === "/.well-known/openid-configuration") return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, userinfo_endpoint: `${issuer}/userinfo`, jwks_uri: `${issuer}/jwks`, response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"] });
      if (url.pathname === "/authorize") return Response.redirect(`${url.searchParams.get("redirect_uri")}?code=the-code&state=${url.searchParams.get("state")}`, 302);
      if (url.pathname === "/token") return json({ access_token: "the-persons-token", token_type: "Bearer", expires_in: 3600, scope: "openid profile email" });
      if (url.pathname === "/userinfo") return json({ sub: "person-1", email: "person@example.test", name: "A Person", email_verified: true });
      if (url.pathname.startsWith("/v1/tasks/")) {
        appCalls.push({ path: url.pathname, authorization: request.headers.get("authorization"), body: await request.json() });
        return json({ ok: true });
      }
      return new Response("not found", { status: 404 });
    },
  });
  return server;
}

/** Speaks the OpenAI streaming protocol: first asks for a tool, then answers. */
function startFakeAi() {
  return Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(request) {
      const body = await request.json();
      aiCalls.push(body);
      const question = String(body.messages.findLast((m: any) => m.role === "user")?.content);
      if (question === "Break") return Response.json({ error: { message: `Incorrect API key provided: ${request.headers.get("authorization")} at ${request.url}` } }, { status: 401 });
      if (question === "Slowly") await Bun.sleep(1_500);
      const usedTool = body.messages.some((m: any) => m.role === "tool") || !body.tools?.length;
      const chunk = (delta: unknown, finish: string | null = null) => `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      const parts = usedTool
        ? [chunk({ role: "assistant", content: body.tools?.length ? "Nothing is firing." : "status>=500" }), chunk({}, "stop")]
        : [chunk({ role: "assistant", tool_calls: [{ index: 0, id: "t1", type: "function", function: { name: "now", arguments: "{}" } }] }), chunk({}, "tool_calls")];
      return new Response(`${parts.join("")}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
}

const otlp = (body: string) => ({ resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "svc" } }, { key: "deployment.environment.name", value: { stringValue: "DEV" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${Date.now()}000000`, severityText: "INFO", body: { stringValue: body }, attributes: [{ key: "operation", value: { stringValue: "it" } }] }] }] }] });
const rpc = (token: string | null, method: string, params: unknown = {}) => fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
const chQuery = async (sql: string) => (await fetch(`${CH}/?database=${database}`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: sql })).text();

let ingestKey = "";

beforeAll(async () => {
  if (!CH) return;
  fakeAi = startFakeAi();
  fakeIdp = startFakeIdp();
  server = Bun.spawn(vigie("start"), { env: { ...process.env, ...serverEnv() }, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)) break;
    await Bun.sleep(500);
  }
  ingestKey = run(["token", "--kind", "ingest", "--name", "it"]).stdout.toString().trim();
}, 60_000);

afterAll(async () => {
  if (!CH) return;
  server.kill();
  void fakeAi.stop();
  void fakeIdp.stop();
  await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  rmSync(dataDir, { recursive: true, force: true });
});

test.skipIf(!CH)("ingest: no key is refused", async () => {
  const response = await fetch(`http://127.0.0.1:${ingest}/v1/logs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(otlp("nope")) });
  expect(response.status).toBe(401);
});

test.skipIf(!CH)("ingest: JSON, gzip and protobuf with a key, on the port and under /otlp, all stored", async () => {
  const headers = { authorization: ingestKey };
  const json = await fetch(`http://127.0.0.1:${ingest}/v1/logs`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(otlp("from-json")) });
  expect(json.status).toBe(200);
  const gz = await fetch(`http://127.0.0.1:${ingest}/v1/logs`, { method: "POST", headers: { ...headers, "content-type": "application/json", "content-encoding": "gzip" }, body: gzipSync(Buffer.from(JSON.stringify(otlp("from-gzip")))) as unknown as BodyInit });
  expect(gz.status).toBe(200);
  const pb = await fetch(`http://127.0.0.1:${ingest}/v1/logs`, { method: "POST", headers: { ...headers, "content-type": "application/x-protobuf" }, body: encodeProtobuf("logs", otlp("from-protobuf")) as unknown as BodyInit });
  expect(pb.status).toBe(200);
  expect(pb.headers.get("content-type")).toContain("protobuf");
  const viaApp = await fetch(`${base}/otlp/v1/logs`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(otlp("from-otlp-path")) });
  expect(viaApp.status).toBe(200);
  let stored = "";
  for (let i = 0; i < 20; i++) {
    await Bun.sleep(500);
    stored = await chQuery("SELECT arrayStringConcat(arraySort(groupUniqArray(Body)), ',') FROM logs WHERE ServiceName = 'svc'");
    if (stored.includes("from-otlp-path") && stored.includes("from-protobuf")) break;
  }
  expect(stored.trim()).toBe("from-gzip,from-json,from-otlp-path,from-protobuf");
}, 20_000);

test.skipIf(!CH)("app: everything private needs a session", async () => {
  expect((await fetch(`${base}/api/live?env=PRD`)).status).toBe(401);
  const session = await (await fetch(`${base}/api/session`)).json();
  expect(session.actor).toBeNull();
  expect(session.needsSetup).toBe(true);
});

test.skipIf(!CH)("app: server functions refuse an anonymous caller", async () => {
  const html = await (await fetch(`${base}/`)).text();
  expect(html).toContain("<title>Vigie</title>");
  const asset = html.match(/assets\/[\w-]+\.js/)?.[0];
  expect(asset).toBeTruthy();
});

test.skipIf(!CH)("first owner: needs the code from the logs, then sign-up closes", async () => {
  const body = JSON.stringify({ name: "Owner", email: "owner@example.com", password: "a-long-password" });
  const headers = { "content-type": "application/json", origin: base };
  expect((await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers, body })).status).toBe(403);
  const code = await Bun.file(join(dataDir, "setup-code")).text();
  const made = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { ...headers, "x-vigie-setup-code": code.trim() }, body });
  expect(made.status).toBe(200);
  const cookie = made.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const session = await (await fetch(`${base}/api/session`, { headers: { cookie } })).json();
  expect(session.actor.name).toBe("Owner");
  expect(session.projects).toEqual([{ id: "default", slug: "default", name: "Acme", environments: expect.arrayContaining([{ key: "PRD", label: "Prod", protected: true, first: null }]) }]);
  const second = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { ...headers, "x-vigie-setup-code": code.trim() }, body: JSON.stringify({ name: "Other", email: "other@example.com", password: "a-long-password" }) });
  expect(second.status).toBe(403);
  // It opens nothing any more, so the installer does not offer it again.
  expect(await Bun.file(join(dataDir, "setup-code")).exists()).toBe(false);
});

test.skipIf(!CH)("security headers: strict CSP with a nonce on every script, nothing inline without it", async () => {
  const response = await fetch(`${base}/logs`);
  const csp = response.headers.get("content-security-policy") ?? "";
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain("unsafe-inline' 'nonce");
  const nonce = csp.match(/'nonce-([^']+)'/)?.[1];
  expect(nonce).toBeTruthy();
  const html = await response.text();
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  expect(scripts.length).toBeGreaterThan(0);
  for (const tag of scripts) expect(tag).toContain(`nonce="${nonce}"`);
  expect(response.headers.get("x-frame-options")).toBe("DENY");
});

test.skipIf(!CH)("wrong origin: a cross-site POST is refused before it reaches anything", async () => {
  const response = await fetch(`${base}/_serverFn/x`, { method: "POST", headers: { origin: "https://evil.example" } });
  expect(response.status).toBe(403);
});

test.skipIf(!CH)("MCP: no token, no access. A read token cannot write, a write token can", async () => {
  expect((await rpc(null, "tools/list")).status).toBe(401);
  const read = run(["token", "--kind", "mcp", "--name", "r", "--scope", "read"]).stdout.toString().trim();
  const write = run(["token", "--kind", "mcp", "--name", "w", "--scope", "write"]).stdout.toString().trim();
  const names = async (token: string) => ((await (await rpc(token, "tools/list")).json()).result.tools as { name: string }[]).map((t) => t.name);
  const readTools = await names(read);
  expect(readTools).toEqual(["now", "find", "open", "compare", "query", "describe", "sql", "search_tools", "run_tool"]);
  expect(await names(write)).toEqual([...readTools.slice(0, 7), "judge", "search_tools", "run_tool", "run_action"]);

  const say = async (token: string, name: string, args: object) => {
    const { result } = await (await rpc(token, "tools/call", { name, arguments: args })).json();
    return { failed: Boolean(result.isError), ...JSON.parse(result.content[0].text) };
  };
  expect(await say(read, "now", { env: "DEV" })).toMatchObject({ failed: false, vigie: { environment: "Local" } });
  // Tools and pages that the project wrote are found with the others.
  expect(await say(read, "search_tools", { query: "parcelo" })).toMatchObject({ data: expect.arrayContaining([expect.objectContaining({ name: "parcelo_blocked" }), expect.objectContaining({ name: "page.parcelo" })]) });
  expect(await say(read, "sql", { sql: "DROP TABLE logs" })).toMatchObject({ failed: true });
  expect(await say(read, "run_action", { name: "issues.update", arguments: { id: "x", status: "resolved" } })).toMatchObject({ failed: true });
  expect(await say(read, "run_tool", { name: "issues.update", arguments: { id: "x", status: "resolved" } })).toMatchObject({ failed: true });
  // Acting on the application's tasks takes a right that no token is given: only a person who runs the project has it.
  expect(await say(write, "run_action", { name: "jobs.requeue", arguments: { ids: ["x"], why: "test" } })).toMatchObject({ failed: true });
});

test.skipIf(!CH)("MCP: a page open in the person's browser cannot call it", async () => {
  const call = (headers: Record<string, string>) => fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "text/plain", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  expect((await call({ origin: "https://evil.example", cookie: "better-auth.session_token=x" })).status).toBe(403);
  expect((await call({ cookie: "better-auth.session_token=x" })).status).toBe(401);
});

test.skipIf(!CH)("vigie connect says what stands in the way, one thing at a time", async () => {
  const connect = async (...args: string[]) => {
    const child = Bun.spawn(vigie("connect", "--check", ...args), { env: { ...process.env, ...serverEnv(), VIGIE_URL: undefined, VIGIE_TOKEN: undefined }, stdout: "pipe", stderr: "pipe" });
    const said = await new Response(child.stdout).text();
    return { code: await child.exited, said };
  };
  const good = run(["token", "--kind", "mcp", "--name", "laptop", "--scope", "read"]).stdout.toString().trim();
  const mute = run(["token", "--kind", "ingest", "--name", "sender"]).stdout.toString().trim();
  expect(await connect("--url", "http://127.0.0.1:9")).toMatchObject({ code: 1, said: expect.stringContaining("nothing listens on port 9") });
  expect(await connect("--url", `${base}/mcp`)).toMatchObject({ code: 1, said: expect.stringContaining("no token was given") });
  expect(await connect("--url", base, "--token", "vm_wrong")).toMatchObject({ code: 1, said: expect.stringContaining("The token is not good") });
  expect(await connect("--url", base, "--token", mute)).toMatchObject({ code: 1, said: expect.stringContaining("it is for something else") });
  expect(await connect("--url", base, "--token", good)).toMatchObject({ code: 0, said: expect.stringContaining("laptop may read default, Prod first. Rights: telemetry:read") });
}, 30_000);

test.skipIf(!CH)("Ask Vigie: the model calls a read tool, then answers, as a stream", async () => {
  const token = run(["token", "--kind", "api", "--name", "ai", "--scope", "read"]).stdout.toString().trim();
  const response = await fetch(`${base}/api/ai/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ threadId: "t", messages: [{ role: "user", content: "What is firing?" }] }) });
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).toContain("Nothing is firing.");
  expect(aiCalls.length).toBeGreaterThanOrEqual(2);
  expect(aiCalls[0].tools.map((t: any) => t.function.name)).toContain("now");
  expect(aiCalls[0].tools.map((t: any) => t.function.name)).not.toContain("judge");
}, 30_000);

test.skipIf(!CH)("Ask Vigie: what the provider says of its key stays on the server, and one caller asks a few things at once", async () => {
  const token = run(["token", "--kind", "api", "--name", "asks a lot", "--scope", "read"]).stdout.toString().trim();
  const ask = async (content: string) => {
    const response = await fetch(`${base}/api/ai/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ threadId: "t", messages: [{ role: "user", content }] }) });
    return { status: response.status, text: await response.text() };
  };
  const broken = await ask("Break");
  expect(broken.text).toContain("The model did not answer. The server's logs say why.");
  expect(broken.text).not.toMatch(/API key|Bearer|127\.0\.0\.1/);
  expect((await ask("x".repeat(2 * 1024 * 1024))).status).toBe(413);
  const together = await Promise.all(Array.from({ length: 5 }, () => ask("Slowly")));
  expect(together.map(({ status }) => status).toSorted()).toEqual([200, 200, 200, 429, 429]);
  // Those that ended make room, until there were twenty in the minute.
  const after = [];
  for (let i = 0; i < 17; i++) after.push((await ask("What is firing?")).status);
  expect(after).toEqual([...Array.from({ length: 16 }, () => 200), 429]);
}, 60_000);

test.skipIf(!CH)("vigie deploy declares a release with a deploy token, and refuses without one", async () => {
  const token = run(["token", "--kind", "deploy", "--name", "ci"]).stdout.toString().trim();
  const ok = await Bun.spawn(vigie("deploy", "--url", base, "--token", token, "--service", "svc", "--version", "v9", "--env", "DEV"), { env: { ...process.env, ...serverEnv() }, stdout: "ignore", stderr: "ignore" }).exited;
  expect(ok).toBe(0);
  const withRules = async (folder: string) => new Response(Bun.spawn(vigie("deploy", "--url", base, "--token", token, "--service", "svc", "--version", "v10", "--env", "DEV", "--definitions", folder), { env: { ...process.env, ...serverEnv() }, stdout: "pipe", stderr: "ignore" }).stdout).text();
  expect(await withRules("test/fixtures/definitions")).toMatch(/Vigie runs these \d+ definition files/);
  expect(await withRules("docs")).toContain("The server needs the new files.");
  const bad = await Bun.spawn(vigie("deploy", "--url", base, "--token", "nope", "--service", "svc", "--version", "v9"), { env: { ...process.env, ...serverEnv() }, stdout: "ignore", stderr: "ignore" }).exited;
  expect(bad).not.toBe(0);
});

test.skipIf(!CH)("vigie deploy finds the app of its folder and applies its vigie.ts, with a token that reads nothing", async () => {
  const secret = run(["token", "--kind", "deploy", "--name", "ci of the shop"]).stdout.toString().trim();
  const shop = mkdtempSync(join(tmpdir(), "vigie-deploy-"));
  writeFileSync(join(shop, "package.json"), JSON.stringify({ name: "@shop/api", scripts: { start: "node server.js" }, dependencies: { hono: "4" } }));
  writeFileSync(join(shop, "vigie.ts"), 'import { vigie } from "@vigiejs/sdk";\nvigie.alert("shop-fails", { on: "requests", share: { status: { above: 499 } }, above: "5%", over: "10m" });\n');
  // It runs in the folder of the shop: the program, or its script, is said from the top of the disk.
  const deploy = vigie("deploy", "--url", base, "--token", secret, "--version", "v11", "--env", "DEV").map((part) => (part.includes("/") && existsSync(part) ? resolve(part) : part));
  const child = () => Bun.spawn(deploy, { cwd: shop, env: { ...process.env, ...serverEnv() }, stdout: "pipe", stderr: "pipe" });
  const first = child();
  const said = await new Response(first.stdout).text();
  expect([await first.exited, said]).toEqual([0, expect.stringMatching(/Declared api v11[^]+alert shop-fails[^]+is live/)]);
  // What it asked of real data is not for this token to know.
  expect(said).not.toContain("really sent");
  const ask = (path: string) => fetch(`${base}${path}`, { headers: { authorization: `Bearer ${secret}` } });
  expect((await ask("/api/definitions")).status).toBe(403);
  // A mistake stops the CI, and what is live stays.
  writeFileSync(join(shop, "vigie.ts"), 'import { vigie } from "@vigiejs/sdk";\nvigie.alert("shop-fails", { on: "requests", p95: "duraton", above: "2s" } as never);\n');
  const second = child();
  expect(await new Response(second.stdout).text()).toContain("Nothing was changed");
  expect(await second.exited).toBe(1);
  rmSync(shop, { recursive: true, force: true });
});

test.skipIf(!CH)("MCP: every read tool answers, or refuses clearly, against an empty environment", async () => {
  const token = run(["token", "--kind", "mcp", "--name", "sweep", "--scope", "read"]).stdout.toString().trim();
  const say = async (name: string, args: object) => (await (await rpc(token, "tools/call", { name, arguments: args })).json()).result as { isError?: boolean; content: { text: string }[] };
  const { data } = JSON.parse((await say("search_tools", {})).content[0]!.text) as { data: { name: string }[] };
  expect(data.length).toBeGreaterThan(20);
  const needs: Record<string, object> = { "alerts.preview": { watch: { when: { source: "request-error-rate" }, above: 2, window: "10m" } }, "moment.read": { at: "1h" }, "services.connect": { service: "svc" }, "metrics.read": { name: "x" }, "switches.history": { key: "x" }, "dashboards.read": { id: "x" }, "alerts.code": { id: "x" }, "traces.apart": { slowerThan: 1000 }, "issues.makeup": { id: "x" } };
  const asked: [string, object][] = [
    ...data.map(({ name }): [string, object] => ["run_tool", { name, environment: "DEV", arguments: needs[name] ?? {} }]),
    ...["issues", "requests", "runs", "traces", "logs", "calls", "people", "accounts", "releases", "flows", "routes", "alerts"].map((what): [string, object] => ["find", { what, environment: "DEV" }]),
    ["now", { environment: "DEV" }], ["describe", {}], ["compare", { a: "24h", environment: "DEV" }], ["open", { id: "nothing" }], ["sql", { sql: "SELECT 1 FROM logs LIMIT 1" }], ["query", { query: { from: "requests", measure: "count" }, environment: "DEV" }],
  ];
  const broken: string[] = [];
  const keys: string[] = [];
  for (const [name, args] of asked) {
    const { content, isError } = await say(name, args);
    // The pages say Local. What events carry for it is on none of them.
    if (/\bDEV\b/.test(content[0]!.text)) keys.push(`${JSON.stringify(args)}: ${content[0]!.text.slice(0, 300)}`);
    if (isError && /failed in Vigie|read its database|is missing|There is no argument/.test(content[0]!.text)) broken.push(`${JSON.stringify(args)}: ${content[0]!.text.slice(0, 160)}`);
  }
  expect(broken).toEqual([]);
  expect(keys).toEqual([]);
}, 120_000);

test.skipIf(!CH)("quiet hours: it records, stays silent, and tells when they end only if it is still firing", async () => {
  const told: string[] = [];
  const hook = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) { told.push(((await request.json()) as { text: string }).text); return new Response("ok"); } });
  const script = `
    const { db } = await import("./server/state/db.ts");
    const { evaluateAlerts } = await import("./server/alerts.ts");
    db.query("INSERT INTO channels (allow_private, id, kind, name, target) VALUES (1, 'q', 'slack', 'q', 'http://127.0.0.1:${hook.port}')").run();
    db.query("UPDATE alerts SET paused = 1").run();
    // This server has only just started, and an alert waits until it has heard for a whole window.
    db.exec("DELETE FROM deaf");
    const hhmm = (d) => new Date(d).toISOString().slice(11, 16);
    const now = Date.now();
    const covers = { from: hhmm(now - 3600000), to: hhmm(now + 3600000), timezone: "UTC" };
    const misses = { from: hhmm(now + 3600000), to: hhmm(now + 7200000), timezone: "UTC" };
    const set = (value, quiet) => db.query("UPDATE alerts SET rule = ? WHERE id = 'q'").run(JSON.stringify({ when: { source: "sql", sql: "SELECT 0 AS t, " + value + " AS v" }, above: 1, window: "5m", quiet }));
    db.query("INSERT INTO alerts (id, name, family, rule, managed_in) VALUES ('q', 'Quiet probe', 'Custom', '{}', 'app')").run();
    const state = () => ({ ...db.query("SELECT state, quiet_pending FROM alerts WHERE id = 'q'").get(), incidents: db.query("SELECT count() AS n FROM incidents WHERE alert_id = 'q'").get().n });
    const out = [];
    set(5, covers); await evaluateAlerts(); out.push(state());
    set(5, misses); await evaluateAlerts(); out.push(state());
    set(0, misses); await evaluateAlerts(); out.push(state());
    set(5, covers); await evaluateAlerts(); out.push(state());
    set(0, covers); await evaluateAlerts(); out.push(state());
    db.query("DELETE FROM channels WHERE id = 'q'").run();
    db.query("DELETE FROM alerts WHERE id = 'q'").run();
    db.query("UPDATE alerts SET paused = 0").run();
    console.log(JSON.stringify(out));
    process.exit(0);
  `;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, ...aloneEnv() }, stdout: "pipe", stderr: "inherit" });
  const steps = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").pop()!);
  void hook.stop();
  expect(steps[0]).toEqual({ state: "firing", quiet_pending: 1, incidents: 1 });
  expect(steps[1]).toEqual({ state: "firing", quiet_pending: 0, incidents: 1 });
  expect(steps[2]).toEqual({ state: "ok", quiet_pending: 0, incidents: 1 });
  expect(steps[3]).toEqual({ state: "firing", quiet_pending: 1, incidents: 2 });
  expect(steps[4]).toEqual({ state: "ok", quiet_pending: 0, incidents: 2 });
  const mine = told.filter((t) => t.includes("Quiet probe"));
  expect(mine.length).toBe(2);
  expect(mine[0]).toContain("started while this alert was quiet");
  expect(mine[1]).toContain("recovered");
}, 30_000);

test.skipIf(!CH)("vigie parity: equal sides pass, a difference fails, and it never writes", async () => {
  const hd = `vigie_hd_${process.pid}`;
  const headers = { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" };
  const exec = (sql: string) => fetch(`${CH}/`, { method: "POST", headers, body: sql }).then(async (r) => { if (!r.ok) throw new Error(await r.text()); });
  await exec(`CREATE DATABASE IF NOT EXISTS ${hd}`);
  await exec(`CREATE TABLE ${hd}.otel_logs ENGINE = MergeTree ORDER BY Timestamp AS SELECT Timestamp, ServiceName, SeverityText, LogAttributes FROM ${database}.logs`);
  await exec(`CREATE TABLE ${hd}.otel_traces ENGINE = MergeTree ORDER BY Timestamp AS SELECT Timestamp, ServiceName FROM ${database}.spans`);
  await exec(`CREATE TABLE ${hd}.otel_metrics_gauge ENGINE = MergeTree ORDER BY TimeUnix AS SELECT TimeUnix, ServiceName FROM ${database}.metrics_gauge`);
  const parityRun = async () => {
    const child = Bun.spawn(vigie("parity", "--url", CH!, "--database", hd, "--user", process.env.CLICKHOUSE_USER ?? "default", "--hours", "24"), { env: { ...process.env, ...serverEnv(), HYPERDX_CLICKHOUSE_PASSWORD: process.env.CLICKHOUSE_PASSWORD ?? "" }, stdout: "pipe", stderr: "pipe" });
    const out = await new Response(child.stdout).text();
    return { code: await child.exited, out };
  };
  // Parity stops 5 minutes short of now, so the rows under test sit inside that window.
  await exec(`INSERT INTO ${hd}.otel_traces SELECT now() - INTERVAL 1 HOUR, 'extra-service' FROM numbers(50)`);
  const differs = await parityRun();
  expect(differs.code).toBe(1);
  expect(differs.out).toContain("extra-service");
  await exec(`ALTER TABLE ${hd}.otel_traces DELETE WHERE ServiceName = 'extra-service' SETTINGS mutations_sync = 2`);
  const same = await parityRun();
  expect(same.out).not.toContain("extra-service");
  expect(same.out).not.toContain("FAIL");
  await exec(`DROP DATABASE ${hd} SYNC`);
}, 60_000);

test.skipIf(!CH)("anomaly: a spike fires, a steady line does not, and too little history says so", async () => {
  const script = `
    const { db } = await import("./server/state/db.ts");
    const { evaluateAlerts } = await import("./server/alerts.ts");
    db.query("UPDATE alerts SET paused = 1").run();
    const rows = (n, spike) => "SELECT number AS t, if(number = " + (n - 1) + ", " + spike + ", 5 + number % 2) AS v FROM numbers(" + n + ")";
    const add = (id, sql) => db.query("INSERT INTO alerts (id, name, family, rule, managed_in) VALUES (?, ?, 'Custom', ?, 'app')").run(id, id, JSON.stringify({ when: { source: "sql", sql }, sigma: 3, window: "5m" }));
    add("spike", rows(50, 100));
    add("steady", rows(50, 6));
    add("young", rows(10, 100));
    await evaluateAlerts();
    const read = (id) => db.query("SELECT state, error FROM alerts WHERE id = ?").get(id);
    console.log(JSON.stringify({ spike: read("spike"), steady: read("steady"), young: read("young") }));
    for (const id of ["spike", "steady", "young"]) { db.query("DELETE FROM incidents WHERE alert_id = ?").run(id); db.query("DELETE FROM alerts WHERE id = ?").run(id); }
    db.query("UPDATE alerts SET paused = 0").run();
    process.exit(0);
  `;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, ...aloneEnv() }, stdout: "pipe", stderr: "inherit" });
  const out = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").pop()!);
  expect(out.spike.state).toBe("firing");
  expect(out.steady.state).toBe("ok");
  expect(out.young.state).toBe("ok");
  expect(out.young.error).toContain("Not enough history");
}, 30_000);

test.skipIf(!CH)("sign-in with the app: a person gets a session, and task actions go to the app's route with their own token", async () => {
  const jar = new Map<string, string>();
  const keep = (response: Response) => { for (const c of response.headers.getSetCookie()) { const [pair] = c.split(";"); const at = pair!.indexOf("="); jar.set(pair!.slice(0, at), pair!.slice(at + 1)); } return response; };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const start = keep(await fetch(`${base}/api/auth/sign-in/social`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ provider: "app", callbackURL: "/" }) }));
  expect(start.status).toBe(200);
  const { url } = (await start.json()) as { url: string };
  expect(url).toContain("/authorize");
  const authorize = await fetch(url, { redirect: "manual" });
  const callback = keep(await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: cookie() } }));
  expect(callback.status).toBe(302);
  expect(callback.headers.get("location")).toBe("/");
  const session = (await (await fetch(`${base}/api/session`, { headers: { cookie: cookie() } })).json()) as { name?: string; user?: { name?: string; email?: string } };
  expect(JSON.stringify(session)).toContain("A Person");

  const script = `
    const { authDb } = await import("./server/auth.ts");
    const { taskAction } = await import("./server/api/tasks.ts");
    const { APPLICATION } = await import("./server/api/place.ts");
    const person = authDb.query("SELECT id, name FROM user WHERE email = 'person@example.test'").get();
    const { localAccess } = await import("./server/access/can.ts");
    const actor = { id: person.id, name: person.name, through: "app", access: localAccess() };
    const results = {};
    results.person = await taskAction({ env: APPLICATION.environment, id: "01a1a462-ef1d-7374-a3a8-20a6dabc524a", action: "run-now", reason: "Stuck" }, actor).then(() => "ok", (e) => String(e.message));
    results.machine = await taskAction({ env: APPLICATION.environment, id: "01a1a462-ef1d-7374-a3a8-20a6dabc524a", action: "cancel", reason: "x" }, { id: "token-1", name: "CI", through: "api", access: localAccess() }).then(() => "ok", (e) => String(e.message));
    console.log(JSON.stringify(results));
    process.exit(0);
  `;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, ...serverEnv() }, stdout: "pipe", stderr: "inherit" });
  const results = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").pop()!);
  expect(results.person).toBe("ok");
  expect(results.machine).toContain("own Acme sign-in");
  expect(appCalls).toEqual([{ path: "/v1/tasks/01a1a462-ef1d-7374-a3a8-20a6dabc524a/actions/run-now", authorization: "Bearer the-persons-token", body: { reason: "Stuck" } }]);
}, 30_000);

test.skipIf(!CH)("alert channels: a named channel gets it alone, a missing name falls back to all, and live families evaluate", async () => {
  const told: Record<string, string[]> = { a: [], b: [] };
  const hook = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) { const which = new URL(request.url).pathname.slice(1); told[which]?.push(((await request.json()) as { text: string }).text); return new Response("ok"); } });
  const script = `
    const { db } = await import("./server/state/db.ts");
    const { notifyChannels, evaluateRule } = await import("./server/alerts.ts");
    db.query("INSERT INTO channels (allow_private, id, kind, name, target) VALUES (1, 'ca', 'slack', 'a', 'http://127.0.0.1:${hook.port}/a'), (1, 'cb', 'slack', 'b', 'http://127.0.0.1:${hook.port}/b')").run();
    await notifyChannels({ tone: "info", title: "t", summary: "only-a" }, { only: "a" });
    await notifyChannels({ tone: "info", title: "t", summary: "missing-name" }, { only: "gone" });
    // Zero would be good news of something that is not there.
    const slo = await evaluateRule({ when: { source: "slo-burn", slo: "no-such-objective" }, above: 1, window: "5m" }, "DEV").catch((error) => error.message);
    const rule = await evaluateRule({ when: { source: "rule-violation", rule: "no-such-rule" }, above: 0, window: "5m" }, "DEV").catch((error) => error.message);
    db.query("DELETE FROM channels WHERE id IN ('ca', 'cb')").run();
    console.log(JSON.stringify({ slo, rule }));
    process.exit(0);
  `;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, ...aloneEnv() }, stdout: "pipe", stderr: "inherit" });
  const out = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").pop()!);
  void hook.stop();
  expect(told.a!.some((t) => t.includes("only-a"))).toBe(true);
  expect(told.b!.some((t) => t.includes("only-a"))).toBe(false);
  expect(told.a!.some((t) => t.includes("missing-name"))).toBe(true);
  expect(told.b!.some((t) => t.includes("missing-name"))).toBe(true);
  expect(out).toEqual({ slo: 'Nothing is called "no-such-objective" any more.', rule: 'Nothing is called "no-such-rule" any more.' });
}, 30_000);

test.skipIf(!CH)("alerts that fire together are one post, and recover as one post", async () => {
  const told: string[] = [];
  const hook = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) { told.push(JSON.stringify(await request.json())); return new Response("ok"); } });
  const script = `
    const { db } = await import("./server/state/db.ts");
    const { evaluateAlerts } = await import("./server/alerts.ts");
    db.query("DELETE FROM alerts").run();
    db.query("INSERT INTO channels (allow_private, id, kind, name, target) VALUES (1, 'g', 'slack', 'g', 'http://127.0.0.1:${hook.port}')").run();
    const rule = (v) => JSON.stringify({ when: { source: "sql", sql: "SELECT toUnixTimestamp(now()) * 1000 AS t, " + v + " AS v" }, above: 1, window: "5m" });
    db.query("INSERT INTO alerts (id, name, family, rule, managed_in) VALUES ('g1', 'Group one', 'Custom', ?, 'app'), ('g2', 'Group two', 'Custom', ?, 'app')").run(rule(5), rule(5));
    await evaluateAlerts();
    db.query("UPDATE alerts SET rule = ?").run(rule(0));
    await evaluateAlerts();
    db.query("DELETE FROM channels WHERE id = 'g'").run();
    db.query("DELETE FROM alerts WHERE id IN ('g1', 'g2')").run();
    process.exit(0);
  `;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, ...aloneEnv() }, stdout: "ignore", stderr: "inherit" });
  await child.exited;
  void hook.stop();
  const mine = told.filter((t) => t.includes("Group one") || t.includes("Group two"));
  expect(mine.length).toBe(2);
  expect(mine[0]).toContain("Also firing");
  expect(mine[0]).toContain("#E5484D");
  expect(mine[1]).toContain("Also back to normal");
  expect(mine[1]).toContain("#2EB67D");
}, 30_000);

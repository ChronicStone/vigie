import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePort, vigie } from "./command.ts";

/** A server on the internet, behind HTTPS: what every one of its answers must carry, whoever asks and whatever for. */
const CH = process.env.CLICKHOUSE_URL;
const ui = freePort();
const ingest = freePort();
const base = `http://127.0.0.1:${ui}`;
const PUBLIC = "https://vigie.northwind.example";
const database = `vigie_headers_${process.pid}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-headers-"));
const webDir = join(dataDir, "web");
const env = { ...process.env, VIGIE_MODE: "server", VIGIE_UPTIME: "off", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", CLICKHOUSE_DATABASE: database, VIGIE_DATA_DIR: dataDir, VIGIE_WEB_DIR: webDir, VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(ingest), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: PUBLIC, VIGIE_DEFINITIONS: join(dataDir, "definitions") };
let server: ReturnType<typeof Bun.spawn>;

beforeAll(async () => {
  if (!CH) return;
  mkdirSync(join(webDir, "assets"), { recursive: true });
  writeFileSync(join(webDir, "_shell.html"), "<!doctype html><script>start()</script>");
  writeFileSync(join(webDir, "assets", "app.js"), "start()");
  writeFileSync(join(webDir, ".env"), "SECRET=left-here");
  server = Bun.spawn(vigie("start"), { env, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; i < 60 && !(await fetch(`${base}/health`).then((r) => r.ok, () => false)); i++) await Bun.sleep(500);
}, 60_000);
afterAll(async () => {
  if (CH) {
    server.kill();
    await server.exited;
    await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  }
  rmSync(dataDir, { recursive: true, force: true });
});

const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json", origin: PUBLIC }, body: JSON.stringify(body) });
const ASKED: [string, number, RequestInit?][] = [
  [`${base}/`, 200],
  [`${base}/issues`, 200],
  [`${base}/assets/app.js`, 200],
  [`${base}/assets/gone.js`, 404],
  [`${base}/health`, 200],
  [`${base}/api/session`, 200],
  [`${base}/api/audit`, 401],
  [`${base}/api/invite?token=none`, 404],
  [`${base}/api/link`, 200, post({ service: "api" })],
  [`${base}/api/link`, 403, { method: "PUT", headers: { origin: "https://elsewhere.example" } }],
  [`${base}/api/auth/get-session`, 404],
  [`${base}/.well-known/oauth-protected-resource/mcp`, 200],
  [`${base}/mcp`, 401, post({ jsonrpc: "2.0", id: 1, method: "tools/list" })],
  [`${base}/otlp/v1/logs`, 401, post({})],
  [`http://127.0.0.1:${ingest}/v1/logs`, 401, post({})],
  [`http://127.0.0.1:${ingest}/nothing`, 404],
];

test.skipIf(!CH).each(ASKED)("%s answers %i with every protection on", async (...[url, status, init]) => {
  const response = await fetch(url, init);
  expect(response.status).toBe(status);
  const said = Object.fromEntries(response.headers);
  expect(said).toMatchObject({
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "same-origin",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "strict-transport-security": expect.stringContaining("max-age=31536000"),
    "content-security-policy": expect.stringContaining("object-src 'none'; frame-ancestors 'none'; base-uri 'none'"),
    "cache-control": expect.any(String),
  });
  expect(said).not.toHaveProperty("x-vigie-csp-nonce");
  expect(said).not.toHaveProperty("x-powered-by");
  if (url.includes("/api/")) expect(said["cache-control"]).toMatch(/no-(store|cache)/);
});

test.skipIf(!CH)("a page runs its own scripts and no other: the nonce changes every time", async () => {
  const load = async () => {
    const response = await fetch(`${base}/`);
    const nonce = (await response.text()).match(/<script nonce="([^"]+)">/)?.[1];
    expect(response.headers.get("content-security-policy")).toContain(`script-src 'self' 'nonce-${nonce}'`);
    return nonce;
  };
  expect(await load()).not.toBe(await load());
});

test.skipIf(!CH)("a hidden file in the app's folder is not served", async () => {
  for (const path of ["/.env", "/assets/../.env", "/%2e%65nv", "/.git/config"]) {
    const response = await fetch(`${base}${path}`);
    expect(await response.text()).not.toContain("left-here");
  }
  expect((await fetch(`${base}/.env`)).status).toBe(404);
});

test.skipIf(!CH)("a cookie travels over HTTPS only, and no script reads it", async () => {
  const setup = readFileSync(join(dataDir, "setup-code"), "utf8").trim();
  const made = await fetch(`${base}/api/auth/sign-up/email`, { ...post({ name: "Ada", email: "ada@northwind.example", password: "a-long-password" }), headers: { "content-type": "application/json", origin: PUBLIC, "x-vigie-setup-code": setup } });
  expect(made.status).toBe(200);
  const cookies = made.headers.getSetCookie();
  expect(cookies.length).toBeGreaterThan(0);
  for (const cookie of cookies) expect(cookie).toMatch(/^__Secure-vigie\..*; HttpOnly; Secure; SameSite=Lax$/);
  const cookie = cookies.map((each) => each.split(";")[0]).join("; ");
  expect(((await (await fetch(`${base}/api/session`, { headers: { cookie } })).json()) as { actor: unknown }).actor).toMatchObject({ name: "Ada" });
});

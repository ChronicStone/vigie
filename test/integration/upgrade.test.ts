import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PASSWORD, V1_ENV } from "../fixtures/v1/about.ts";
import secrets from "../fixtures/v1/secrets.json";
import { callServerFunction } from "../support/server-functions.ts";
import { cookiesOf, signInWithApp, startIdp, totp } from "../support/sign-in.ts";
import { freePort, vigie } from "./command.ts";

/** Starts this version on the files V1 wrote, and does what its people, agents and services did the day before. */
const CH = process.env.CLICKHOUSE_URL;
const ui = freePort();
const ingest = freePort();
const base = `http://127.0.0.1:${ui}`;
const database = `vigie_upgrade_${process.pid}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-upgrade-"));
const idp = startIdp({ sub: "person-1", email: "olive@northwind.example", name: "Olive App" });
let server: ReturnType<typeof Bun.spawn>;

const clickhouse = (sql: string) => fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: sql });

async function start() {
  const env = { ...process.env, ...V1_ENV, CLICKHOUSE_DATABASE: database, VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(ingest), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, VIGIE_DEFINITIONS: join(import.meta.dir, "../fixtures/definitions"), VIGIE_OIDC_ISSUER: idp.issuer, VIGIE_OIDC_CLIENT_ID: "vigie", VIGIE_OIDC_CLIENT_SECRET: "client-secret" };
  server = Bun.spawn(vigie("start"), { env, stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${base}/health`).then((r) => r.ok, () => false)) return;
    await Bun.sleep(500);
  }
  throw new Error("Vigie did not start on V1's data.");
}

beforeAll(async () => {
  if (!CH) return;
  for (const file of ["vigie.db", "auth.db"]) copyFileSync(join(import.meta.dir, "../fixtures/v1", file), join(dataDir, file));
  // The files were made on one day and are tested on any other.
  const auth = new Database(join(dataDir, "auth.db"));
  auth.query('UPDATE "session" SET expiresAt = ?').run(new Date(Date.now() + 86_400_000).toISOString());
  auth.close();
  await start();
}, 60_000);

afterAll(async () => {
  idp.stop();
  if (CH) {
    server.kill();
    await server.exited;
    await clickhouse(`DROP DATABASE IF EXISTS ${database} SYNC`);
  }
  rmSync(dataDir, { recursive: true, force: true });
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: base, ...headers }, body: JSON.stringify(body) });
/** Who the app greets, and the rights it offers them. */
async function whoIs(cookie: string) {
  const called = await callServerFunction(base, "shellFn", { data: { env: "PRD" }, headers: { cookie } });
  return "answer" in called ? (called.answer as { me: { name: string; may: string[] } }).me : called;
}
const owns = { may: expect.arrayContaining(["owners:manage", "tasks:act"]) };
const tools = (token: string) => post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: `Bearer ${token}` });

test.skipIf(!CH)("a session from before the upgrade is still signed in", async () => {
  expect(await whoIs(secrets.session)).toMatchObject({ name: "Ada Owner", ...owns });
});

test.skipIf(!CH)("passwords, two-factor and the app's sign-in still open the same accounts", async () => {
  const omar = await post("/api/auth/sign-in/email", { email: "omar@northwind.example", password: PASSWORD });
  const operator = (await whoIs(cookiesOf(omar))) as { name: string; may: string[] };
  expect(operator).toMatchObject({ name: "Omar Operator", may: expect.arrayContaining(["issues:write", "app-data:read"]) });
  expect(operator.may).not.toContain("keys:manage");

  const ada = await post("/api/auth/sign-in/email", { email: "ada@northwind.example", password: PASSWORD });
  expect(await ada.json()).toMatchObject({ twoFactorRedirect: true });
  const verified = await post("/api/auth/two-factor/verify-totp", { code: totp(secrets.twoFactor) }, { cookie: cookiesOf(ada) });
  expect(await whoIs(cookiesOf(verified))).toMatchObject({ name: "Ada Owner", ...owns });

  const viewer = (await whoIs(await signInWithApp(base))) as { name: string; may: string[] };
  expect(viewer).toMatchObject({ name: "Olive App", may: expect.arrayContaining(["telemetry:read"]) });
  expect(viewer.may.filter((right) => right.endsWith(":write"))).toEqual([]);
  const auth = new Database(join(dataDir, "auth.db"), { readonly: true });
  expect(auth.query('SELECT count(*) AS n FROM "user"').get()).toEqual({ n: 5 });
  auth.close();
});

test.skipIf(!CH)("agents, scripts and services keep their tokens", async () => {
  const listed = async (token: string) => ((await (await tools(token)).json()) as { result: { tools: { name: string }[] } }).result.tools.map(({ name }) => name);
  expect(await listed(secrets.tokens.reader)).toContain("find");
  expect(await listed(secrets.tokens.reader)).not.toContain("judge");
  expect(await listed(secrets.tokens.writer)).toContain("judge");
  expect((await tools(secrets.tokens.revoked)).status).toBe(401);
  const sent = await fetch(`http://127.0.0.1:${ingest}/v1/logs`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${secrets.tokens.ingest}` }, body: JSON.stringify({ resourceLogs: [] }) });
  expect(sent.status).toBe(200);
});

test.skipIf(!CH)("it starts again on the upgraded files", async () => {
  server.kill();
  await server.exited;
  await start();
  expect(await whoIs(secrets.session)).toMatchObject(owns);
}, 40_000);

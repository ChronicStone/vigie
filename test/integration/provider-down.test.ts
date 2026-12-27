import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePort, vigie } from "./command.ts";

/** The company's sign-in takes the connection and says nothing, then works again. */
const CH = process.env.CLICKHOUSE_URL;
const [ui, database, dataDir] = [freePort(), `vigie_pd_${process.pid}`, mkdtempSync(join(tmpdir(), "vigie-pd-"))];
const base = `http://127.0.0.1:${ui}`;
let answers = false;
const provider: ReturnType<typeof Bun.serve> = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: () => {
    const issuer = `http://127.0.0.1:${provider.port}`;
    return answers ? Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, userinfo_endpoint: `${issuer}/userinfo`, jwks_uri: `${issuer}/jwks` }) : new Promise<Response>(() => {});
  },
});
const env = { ...process.env, VIGIE_MODE: "server", VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(freePort()), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, VIGIE_UPTIME: "off", CLICKHOUSE_DATABASE: database, BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", VIGIE_OIDC_ISSUER: `http://127.0.0.1:${provider.port}`, VIGIE_OIDC_CLIENT_ID: "vigie", VIGIE_OIDC_CLIENT_SECRET: "client-secret" };
let server: ReturnType<typeof Bun.spawn> | undefined;

afterAll(async () => {
  server?.kill();
  void provider.stop(true);
  if (CH) await fetch(`${CH}/`, { method: "POST", body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  rmSync(dataDir, { recursive: true, force: true });
});

test.skipIf(!CH)("a sign-in provider that never answers stops nothing, and works once it answers", async () => {
  const token = Bun.spawn(vigie("token", "--kind", "ingest", "--name", "it"), { env, stdout: "pipe", stderr: "ignore", timeout: 10_000 });
  expect(await new Response(token.stdout).text()).toStartWith("vk_");

  server = Bun.spawn(vigie("start"), { env, stdout: "ignore", stderr: "ignore" });
  const up = async () => (await fetch(`${base}/health`).catch(() => null))?.ok ?? false;
  for (let i = 0; i < 80 && !(await up()); i++) await Bun.sleep(250);
  expect(await up()).toBe(true);

  answers = true;
  const signIn = await fetch(`${base}/api/auth/sign-in/social`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ provider: "app", callbackURL: "/" }) });
  expect(await signIn.json()).toMatchObject({ url: expect.stringContaining("/authorize") });
}, 40_000);

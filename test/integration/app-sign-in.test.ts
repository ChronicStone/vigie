import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cookiesOf, patiently, signInWithApp, startIdp } from "../support/sign-in.ts";
import { freePort } from "./command.ts";

/** The app's own accounts, where anyone may be able to register with any address. */
const base = `http://127.0.0.1:${freePort()}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-app-sign-in-"));
const person: Parameters<typeof startIdp>[0] = { sub: "customer-1", email: "noor@northwind.example", name: "Noor" };
const app = startIdp(person);
let server: Bun.Subprocess<"ignore", "pipe", "inherit">;
let ada = "";

beforeAll(async () => {
  const env = { ...process.env, VIGIE_MODE: "server", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: new URL(base).port, VIGIE_PUBLIC_URL: base, VIGIE_DEFINITIONS: dataDir, VIGIE_OIDC_ISSUER: app.issuer, VIGIE_OIDC_CLIENT_ID: "vigie", VIGIE_OIDC_CLIENT_SECRET: "client-secret" };
  server = Bun.spawn(["bun", join(import.meta.dir, "../support/accounts-server.ts")], { env, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  await server.stdout.getReader().read();
  const signUp = () => fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { "content-type": "application/json", origin: base, "x-vigie-setup-code": readFileSync(join(dataDir, "setup-code"), "utf8").trim() }, body: JSON.stringify({ name: "Ada", email: "ada@northwind.example", password: "a-long-password" }) });
  ada = cookiesOf(await patiently(signUp));
  const invited = await fetch(`${base}/ask`, { method: "POST", headers: { cookie: ada }, body: JSON.stringify({ name: "invitePerson", data: { email: person.email, reach: { role: "admin", project: null, environments: null } } }) });
  expect(await invited.json()).toHaveProperty("answer");
}, 30_000);
afterAll(async () => {
  app.stop();
  server.kill();
  await server.exited;
  rmSync(dataDir, { recursive: true, force: true });
});
const session = async (cookie: string) => (await (await fetch(`${base}/api/session`, { headers: { cookie } })).json()) as { projects: unknown[] };

test("an address the app says nobody verified takes no invitation, and makes no account", async () => {
  Object.assign(person, { sub: "whoever-registered", email_verified: false });
  await expect(signInWithApp(base)).rejects.toThrow("error=unverified_email");
  Object.assign(person, { sub: "customer-1", email_verified: true });
  expect((await session(await signInWithApp(base))).projects).toHaveLength(1);
}, 30_000);

test("someone who came before still comes in: they are known by their id, not by their address", async () => {
  Object.assign(person, { email_verified: false });
  expect((await session(await signInWithApp(base))).projects).toHaveLength(1);
}, 30_000);

test("a copy of the accounts gives nobody the app: its token is sealed, and the one that makes new ones is not kept", () => {
  // The two sign-ins above: the first writes the account, the second writes it again.
  const file = new Database(join(dataDir, "auth.db"), { readonly: true });
  const kept = file.query<Record<string, string | null>, []>("SELECT accessToken, refreshToken, idToken FROM account WHERE providerId = 'app'").all();
  file.close();
  expect(kept).toEqual([{ accessToken: expect.stringMatching(/^sealed:/), refreshToken: null, idToken: null }]);
});

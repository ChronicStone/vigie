import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mailbox } from "../support/mailbox.ts";
import { cookiesOf, totp } from "../support/sign-in.ts";
import { freePort } from "./command.ts";

/** What a stranger finds open, on a server that sends e-mail, lets agents register and lets anyone sign up. */
const { mails, server: post } = mailbox();
const port = freePort();
const base = `http://127.0.0.1:${port}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-entrances-"));
const env = { ...process.env, VIGIE_MODE: "server", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: String(port), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, VIGIE_TRUSTED_PROXIES: "127.0.0.1", VIGIE_SMTP_URL: `smtp://127.0.0.1:${post.port}`, VIGIE_AGENTS_REGISTER: "true", VIGIE_ALLOW_SIGNUP: "true" };
let server: ReturnType<typeof Bun.spawn>;
let addresses = 0;
const ask = (path: string, body?: unknown, { method = "POST", ...headers }: Record<string, string> = {}) => {
  const n = addresses++;
  return fetch(`${base}${path}`, { method, redirect: "manual", headers: { "content-type": "application/json", origin: base, "x-forwarded-for": `203.0.${n >> 8}.${n & 255}`, ...headers }, body: method === "GET" ? undefined : typeof body === "string" ? body : JSON.stringify(body ?? {}) });
};
const auth = (path: string, body?: unknown, headers?: Record<string, string>) => ask(`/api/auth${path}`, body, headers);
const PASSWORD = "a-long-password";
const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await Bun.sleep(20); };
const linkIn = (mail: string) => /reset=(?:3D)?([\w-]+)/.exec(mail.replace(/=\r\n/g, ""))![1]!;
let ada = "";

beforeAll(async () => {
  server = Bun.spawn(["bun", "test/support/accounts-server.ts"], { env, stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 100 && !(await fetch(`${base}/api/session`).then((r) => r.ok, () => false)); i++) await Bun.sleep(100);
  const made = await auth("/sign-up/email", { name: "Ada", email: "ada@northwind.example", password: PASSWORD }, { "x-vigie-setup-code": readFileSync(join(dataDir, "setup-code"), "utf8").trim() });
  ada = cookiesOf(made);
}, 30_000);
afterAll(async () => {
  post.stop(true);
  server.kill();
  await server.exited;
  rmSync(dataDir, { recursive: true, force: true });
});

/** Read from the library itself, so an address that an update brings is asked too. */
test("only the addresses somebody uses are open, whatever the library brings", async () => {
  const read = `const { auth } = await import("./server/auth.ts"); const { sso } = await import("@better-auth/sso"); await auth.$context;
    const all = [...Object.values(auth.api), ...Object.values(sso().endpoints)].flatMap(({ path, options }) => (path ? [options?.method ?? "POST"].flat().map((method) => method + " " + path) : []));
    console.log("\\n" + JSON.stringify([...new Set(all)])); process.exit(0)`;
  const all = JSON.parse(Bun.spawnSync(["bun", "-e", read], { env }).stdout.toString().trim().split("\n").at(-1)!) as string[];
  expect(all.length).toBeGreaterThan(70);
  const open = await Promise.all(all.map(async (address) => {
    const [method = "", path = ""] = address.split(" ");
    const { status } = path.startsWith("/.well-known/") ? await ask(path, {}, { method }) : await auth(path.replace(/:\w+/, "app"), {}, { method, cookie: ada });
    return status === 404 ? [] : [address];
  }));
  // No company signs in here, so its addresses are closed too.
  expect(open.flat().toSorted()).toEqual([
    "GET /callback/:id", "GET /jwks", "GET /oauth2/authorize",
    "POST /callback/:id", "POST /change-password", "POST /oauth2/authorize", "POST /oauth2/register", "POST /oauth2/revoke", "POST /oauth2/token", "POST /request-password-reset", "POST /reset-password",
    "POST /sign-in/email", "POST /sign-in/social", "POST /sign-out", "POST /sign-up/email",
    "POST /two-factor/disable", "POST /two-factor/enable", "POST /two-factor/generate-backup-codes", "POST /two-factor/verify-backup-code", "POST /two-factor/verify-totp",
  ]);
  // Spelt in another way, they are no more open.
  for (const path of ["/list-sessions/", "//list-sessions", "/%6cist-sessions", "/list-sessions%2f", "/LIST-SESSIONS", "/callback/app/../../list-sessions", "/callback/app%2f..%2f..%2flist-sessions"]) expect((await auth(path, {}, { method: "GET", cookie: cookiesOf(await auth("/sign-in/email", { email: "ada@northwind.example", password: PASSWORD })) })).status).toBe(404);
}, 60_000);

test("nobody comes in with a token of the app, or leaves a browser that is not asked for a code", async () => {
  for (const more of [{ idToken: { token: "x" } }, { scopes: ["admin"] }, { additionalData: { link: { userId: "x" } } }]) expect((await auth("/sign-in/social", { provider: "app", ...more })).status).toBe(400);
  expect((await auth("/two-factor/verify-totp", { code: "123456", trustDevice: true })).status).toBe(400);
});

test("asking for a new password does not tell who has an account, and does not fill their mailbox", async () => {
  ada = "";
  const said = await Promise.all(["ada@northwind.example", "nobody@northwind.example"].map(async (email) => {
    const response = await auth("/request-password-reset", { email });
    return [response.status, await response.text()];
  }));
  expect(said[0]).toEqual(said[1]!);
  await Promise.all(Array.from({ length: 30 }, () => auth("/request-password-reset", { email: "ada@northwind.example" })));
  await until(() => mails.length >= 5);
  await Bun.sleep(300);
  expect(mails).toHaveLength(5);
}, 30_000);

test("a new password ends the links that were sent before it", async () => {
  const [first, second, third] = mails.map(linkIn);
  const NEW = "another-long-password";
  expect((await auth("/reset-password", { token: first, newPassword: NEW })).status).toBe(200);
  expect((await auth("/reset-password", { token: second, newPassword: PASSWORD })).status).toBe(400);
  expect((await auth("/reset-password", { token: third, newPassword: PASSWORD })).status).toBe(400);
  expect((await auth("/sign-in/email", { email: "ada@northwind.example", password: NEW })).status).toBe(200);
}, 30_000);

test("one place that asks to link apps leaves room for the others", async () => {
  const link = (from: string, body: unknown = { service: "shop" }) => ask("/api/link", body, { "x-forwarded-for": from });
  // The addresses of one line in IPv6 are one visitor.
  const flood = await Promise.all(Array.from({ length: 120 }, (_, i) => link(i % 2 ? "198.51.100.7" : `2001:db8:0:1::${i.toString(16)}`)));
  expect(flood.filter(({ status }) => status === 200)).toHaveLength(40);
  expect((await link("198.51.100.8")).status).toBe(200);
  expect((await link("2001:db8:0:2::1")).status).toBe(200);
  // Whatever is sent, an app without a name is one.
  for (const body of ["null", "[]", "x", { service: { toString: 1 }, pages: [{ toString: 1 }] }]) {
    const response = await link("198.51.100.9", body);
    expect([response.status, Object.keys((await response.json()) as object).toSorted()]).toEqual([200, ["code", "expiresIn", "secret", "url"]]);
  }
}, 30_000);

test("a code of two-factor lets somebody in once", async () => {
  const signIn = () => auth("/sign-in/email", { email: "ada@northwind.example", password: "another-long-password" });
  const session = cookiesOf(await signIn());
  const { totpURI } = (await (await auth("/two-factor/enable", { password: "another-long-password" }, { cookie: session })).json()) as { totpURI: string };
  const code = totp(new URL(totpURI).searchParams.get("secret")!);
  const enter = async (cookie: string) => (await auth("/two-factor/verify-totp", { code }, { cookie })).status;
  expect(await enter(session)).toBe(200);
  const [first, second] = [cookiesOf(await signIn()), cookiesOf(await signIn())];
  expect([await enter(first), await enter(second)]).toEqual([200, 401]);
}, 30_000);

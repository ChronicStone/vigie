import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cookiesOf, startIdp, signInWithApp } from "../support/sign-in.ts";
import { freePort } from "./command.ts";

const idp = startIdp({ sub: "person-1", email: "lea@northwind.example", name: "Lea" });

/** Somebody who guesses from as many addresses as they like, and the owner they would like to keep out. */
const port = freePort();
const base = `http://127.0.0.1:${port}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-guesses-"));
const env = { ...process.env, VIGIE_MODE: "server", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: String(port), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, VIGIE_TRUSTED_PROXIES: "127.0.0.1", VIGIE_OIDC_ISSUER: idp.issuer, VIGIE_OIDC_CLIENT_ID: "vigie", VIGIE_OIDC_CLIENT_SECRET: "client-secret" };
let server: ReturnType<typeof Bun.spawn>;
let addresses = 0;
const PASSWORD = "a-long-password";
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => {
  const n = addresses++;
  return fetch(`${base}/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin: base, "x-forwarded-for": `203.0.${n >> 8}.${n & 255}`, ...headers }, body: JSON.stringify(body) });
};
const knownOf = (response: Response) => cookiesOf(response).split("; ").find((cookie) => cookie.startsWith("vigie.known=")) ?? "none";
const signIn = (email: string, password: string, cookie = "") => post("/sign-in/email", { email, password }, { cookie });
const guess = async (email: string, times: number, cookie = "") => {
  const seen = await Promise.all(Array.from({ length: times }, async (_, i) => (await signIn(email, `wrong-password-${i}`, cookie)).status));
  return { wrong: seen.filter((status) => status === 401).length, refused: seen.filter((status) => status === 429).length };
};

beforeAll(async () => {
  server = Bun.spawn(["bun", "test/support/accounts-server.ts"], { env, stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 100 && !(await fetch(`${base}/api/session`).then((r) => r.ok, () => false)); i++) await Bun.sleep(100);
}, 30_000);
afterAll(async () => {
  idp.stop();
  server.kill();
  await server.exited;
  rmSync(dataDir, { recursive: true, force: true });
});

test("ten wrong passwords for an account, wherever they come from", async () => {
  const made = await post("/sign-up/email", { name: "Ada", email: "ada@northwind.example", password: PASSWORD }, { "x-vigie-setup-code": readFileSync(join(dataDir, "setup-code"), "utf8").trim() });
  const known = knownOf(made);

  // All at once, so that none is let through while another is being looked at.
  expect(await guess("ada@northwind.example", 40)).toEqual({ wrong: 10, refused: 30 });
  const refused = await signIn(" ADA@northwind.example".trim(), PASSWORD);
  expect([refused.status, ((await refused.json()) as { message: string }).message]).toEqual([429, "Too many wrong passwords for this account. Try again in 15 min."]);
  // An account that does not exist says the same.
  expect(await guess("nobody@northwind.example", 12)).toEqual({ wrong: 10, refused: 2 });

  // Her own browser still opens it, and has a limit of its own.
  expect((await signIn("ada@northwind.example", PASSWORD, known)).status).toBe(200);
  expect(await guess("ada@northwind.example", 12, known)).toEqual({ wrong: 10, refused: 2 });
  // It vouches for her account alone, and only as Vigie signed it.
  expect(await guess("lea@northwind.example", 12, known)).toEqual({ wrong: 10, refused: 2 });
  expect((await signIn("ada@northwind.example", PASSWORD, known.replace(/=.{8}/, "=00000000"))).status).toBe(429);
}, 30_000);

/** Its address takes anybody's words, and signs them with the secret of the server. */
test("nothing that the library signs for a stranger passes for a browser that is known", async () => {
  const digest = new Bun.CryptoHasher("sha256").update("ada@northwind.example").digest("base64url");
  const browser = crypto.randomUUID();
  const asked = new URLSearchParams({ client_id: "vigie-command-line", response_type: "code", redirect_uri: "http://127.0.0.1:7777/callback", scope: "telemetry:read", code_challenge: "a".repeat(43), code_challenge_method: "S256", state: "s", resource: `${base}/mcp`, acr_values: `${browser}.${digest}.z` });
  const answer = await fetch(`${base}/api/auth/oauth2/authorize?${asked}`, { redirect: "manual" });
  const to = new URL(answer.headers.get("location")!, base);
  const given = new URLSearchParams(to.hash ? to.hash.slice(2) : to.search);
  const signature = given.get("sig");
  expect(signature).toBeTruthy();
  given.delete("sig");
  given.sort();
  for (const text of [given.toString(), `${browser}.${digest}`, `${browser}.${signature}`]) for (const end of ["", `.${signature}`]) expect((await signIn("ada@northwind.example", PASSWORD, `vigie.known=${encodeURIComponent(text + end)}`)).status).toBe(429);
}, 30_000);

test("the owner comes back while somebody guesses, and a new password ends what was known before", async () => {
  const newLink = () => /reset=(\S+)/.exec(Bun.spawnSync(["bun", "-e", `const { passwordLink, authDb } = await import("./server/auth.ts"); const { localAccess } = await import("./server/access/can.ts"); console.log(await passwordLink({ name: "Ada", access: localAccess() }, authDb.query("SELECT id FROM user WHERE email = 'ada@northwind.example'").get().id)); process.exit(0)`], { env }).stdout.toString())![1];
  const token = newLink();
  const NEW = "another-long-password";
  const reset = await post("/reset-password", { token, newPassword: NEW });
  expect(reset.status).toBe(200);
  await guess("ada@northwind.example", 12);
  expect((await signIn("ada@northwind.example", NEW)).status).toBe(429);
  const back = await signIn("ada@northwind.example", NEW, knownOf(reset));
  expect(back.status).toBe(200);

  const session = cookiesOf(back);
  const older = newLink();
  const changed = await post("/change-password", { currentPassword: NEW, newPassword: PASSWORD }, { cookie: session });
  expect(changed.status).toBe(200);
  expect((await post("/reset-password", { token: older, newPassword: NEW })).status).toBe(400);
  expect((await signIn("ada@northwind.example", PASSWORD, knownOf(back))).status).toBe(429);
  expect((await signIn("ada@northwind.example", PASSWORD, knownOf(changed))).status).toBe(200);

  // Whoever stole a session does not learn the password with it.
  const tries = await Promise.all(Array.from({ length: 6 }, (_, i) => [post("/change-password", { currentPassword: `wrong-${i}`, newPassword: NEW }, { cookie: session }), post("/two-factor/enable", { password: `wrong-${i}` }, { cookie: session })]).flat());
  expect(tries.filter(({ status }) => status === 429)).toHaveLength(2);
  // Nothing else it may do clears that count, or makes a browser known.
  const renamed = await post("/update-user", { name: "Ada", password: "x" }, { cookie: session });
  expect([renamed.status, knownOf(renamed)]).toEqual([404, "none"]);
  expect((await post("/change-password", { currentPassword: "wrong", newPassword: NEW }, { cookie: session })).status).toBe(429);
}, 30_000);

test("a browser that came in through the company is known too", async () => {
  expect((await signInWithApp(base)).split("; ").some((cookie) => cookie.startsWith("vigie.known="))).toBe(true);
}, 30_000);

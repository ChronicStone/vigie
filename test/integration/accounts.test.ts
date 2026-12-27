import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callServerFunction } from "../support/server-functions.ts";
import { cookiesOf, patiently, signInWithApp, startIdp, totp } from "../support/sign-in.ts";
import { freePort, vigie } from "./command.ts";

/** A company's first days with Vigie: the owner, someone invited, someone nobody expected, and someone who leaves. */
const CH = process.env.CLICKHOUSE_URL;
const ui = freePort();
const base = `http://127.0.0.1:${ui}`;
const database = `vigie_accounts_${process.pid}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-accounts-"));
const idp = startIdp({ sub: "person-1", email: "lea@northwind.example", name: "Lea" });
const env = { ...process.env, VIGIE_MODE: "server", VIGIE_UPTIME: "off", VIGIE_ALLOW_SIGNUP: "true", VIGIE_APP_NAME: "Northwind", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", CLICKHOUSE_DATABASE: database, VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(freePort()), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, VIGIE_DEFINITIONS: dataDir, VIGIE_OIDC_ISSUER: idp.issuer, VIGIE_OIDC_CLIENT_ID: "vigie", VIGIE_OIDC_CLIENT_SECRET: "client-secret" };
let server: ReturnType<typeof Bun.spawn>;

beforeAll(async () => {
  if (!CH) return;
  server = Bun.spawn(vigie("start"), { env, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; i < 60 && !(await fetch(`${base}/health`).then((r) => r.ok, () => false)); i++) await Bun.sleep(500);
}, 60_000);
afterAll(async () => {
  idp.stop();
  if (CH) {
    server.kill();
    await server.exited;
    await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  }
  rmSync(dataDir, { recursive: true, force: true });
});

const PASSWORD = "a-long-password";
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => patiently(() => fetch(`${base}/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin: base, ...headers }, body: JSON.stringify(body) }));
const signUp = (name: string, headers?: Record<string, string>) => post("/sign-up/email", { name, email: `${name.toLowerCase()}@northwind.example`, password: PASSWORD }, headers);
const signIn = (name: string, password = PASSWORD) => post("/sign-in/email", { email: `${name}@northwind.example`, password });
type Session = { actor: { name: string } | null; projects: { id: string }[]; ask: { name: string; email: string }[] | null; needsSetup: boolean };
const session = async (cookie: string) => (await (await fetch(`${base}/api/session`, { headers: { cookie } })).json()) as Session;
const mayReadLive = async (cookie: string) => {
  const stop = new AbortController();
  const { status } = await fetch(`${base}/api/live?env=PRD`, { headers: { cookie }, signal: stop.signal });
  stop.abort();
  return status;
};

/** What an owner does on the settings screen, run beside the server on the same files. */
async function asOwner(code: string) {
  const script = `
    const { authDb, passwordLink } = await import("./server/auth.ts");
    const people = await import("./server/access/people.ts");
    const { localAccess } = await import("./server/access/can.ts");
    const by = { name: "Ada", access: localAccess() };
    const idOf = (name) => authDb.query("SELECT id FROM user WHERE email = ?").get(name + "@northwind.example").id;
    console.log(await (async () => { ${code} })());
    process.exit(0);`;
  const child = Bun.spawn(["bun", "-e", script], { env, stdout: "pipe", stderr: "inherit" });
  return (await new Response(child.stdout).text()).trim();
}

test.skipIf(!CH)("before there is an owner, signing in with the app does not make one", async () => {
  const cookie = await signInWithApp(base);
  expect(await session(cookie)).toMatchObject({ actor: { name: "Lea" }, projects: [], ask: [], needsSetup: true });
}, 30_000);

test.skipIf(!CH)("the setup code makes the first owner", async () => {
  expect((await signUp("Ada")).status).toBe(403);
  const made = await signUp("Ada", { "x-vigie-setup-code": readFileSync(join(dataDir, "setup-code"), "utf8").trim() });
  expect(await session(cookiesOf(made))).toMatchObject({ actor: { name: "Ada" }, projects: [{ id: "default" }], ask: null, needsSetup: false });
  expect(await mayReadLive(cookiesOf(made))).toBe(200);
}, 30_000);

test.skipIf(!CH)("the session of a browser opens nothing on the address of agents, whatever else is sent with it", async () => {
  const cookie = cookiesOf(await signIn("ada"));
  expect(await session(cookie)).toMatchObject({ actor: { name: "Ada" } });
  const ping = (headers: Record<string, string>) => fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", cookie, ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  const seen = await Promise.all([ping({}), ping({ authorization: "" }), ping({ authorization: "Basic abc" }), ping({ authorization: "Bearer " })]);
  expect(seen.map((answer) => answer.status)).toEqual([401, 401, 401, 401]);
}, 30_000);

test.skipIf(!CH)("someone who signs up on their own has an account, sees nothing, and knows who to ask", async () => {
  const cookie = cookiesOf(await signUp("Noor"));
  expect(await session(cookie)).toMatchObject({ actor: { name: "Noor" }, projects: [], ask: [{ name: "Ada", email: "ada@northwind.example" }] });
  expect(await mayReadLive(cookie)).toBe(403);
}, 30_000);

test.skipIf(!CH)("someone invited gets what they were promised", async () => {
  const link = await asOwner(`return people.invite(authDb, by, "pia@northwind.example", { role: "responder", on: { project: "default", environments: null } });`);
  expect(await (await fetch(`${base}/api/invite?token=${link}`)).json()).toEqual({ email: "pia@northwind.example", by: "Ada", to: "Northwind" });
  expect((await signUp("Other", { "x-vigie-invite": link })).status).toBe(403);
  const cookie = cookiesOf(await signUp("Pia", { "x-vigie-invite": link }));
  expect(await session(cookie)).toMatchObject({ projects: [{ id: "default" }], ask: null });
  expect(await mayReadLive(cookie)).toBe(200);
  expect((await fetch(`${base}/api/invite?token=${link}`)).status).toBe(404);
}, 60_000);

test.skipIf(!CH)("someone who helps with one environment works there, and nowhere else", async () => {
  const link = await asOwner(`return people.invite(authDb, by, "sam@northwind.example", { role: "responder", on: { project: "default", environments: new Set(["STG"]) } });`);
  const cookie = cookiesOf(await signUp("Sam", { "x-vigie-invite": link }));
  expect((await session(cookie)).projects).toMatchObject([{ environments: [{ key: "STG", label: "Test" }] }]);
  const ask = (name: string, data?: unknown, method?: "POST") => callServerFunction(base, name, { data, method, headers: { cookie } });
  const window = { from: Date.now() - 3_600_000, to: Date.now() };

  expect(await ask("issueListFn", { env: "STG", ...window })).toMatchObject({ answer: { rows: [] } });
  expect(await ask("issueListFn", { env: "PRD", ...window })).toEqual({ refused: expect.stringContaining("in Prod") });
  expect(await ask("runSqlFn", { env: "STG", ...window, sql: "SELECT count() AS n FROM logs" }, "POST")).toMatchObject({ answer: { rows: [{ n: 0 }] } });
  expect(await ask("addHeartbeatFn", { environment: "PRD", name: "Nightly", plan: { every: 3600 } }, "POST")).toEqual({ refused: expect.stringContaining("in Prod") });
  expect(await ask("peoplePageFn")).toEqual({ refused: expect.stringContaining("Invite and remove people") });
  expect(await callServerFunction(base, "alertListFn")).toEqual({ refused: expect.stringContaining("Sign in first") });
  expect(await callServerFunction(base, "statusPageFn")).toEqual({ refused: expect.stringContaining("private") });
}, 60_000);

test.skipIf(!CH)("someone who runs the project gives access to it, and to nothing else", async () => {
  const link = await asOwner(`return people.invite(authDb, by, "mia@northwind.example", { role: "maintainer", on: { project: "default", environments: null } });`);
  const mia = cookiesOf(await signUp("Mia", { "x-vigie-invite": link }));
  const noor = cookiesOf(await signIn("noor"));
  const ask = (cookie: string, name: string, data?: unknown, method?: "POST") => callServerFunction(base, name, { data, method, headers: { cookie } });
  const { answer } = (await ask(mia, "projectPeopleFn")) as { answer: { people: { name: string }[]; others: { id: string; name: string }[] } };
  expect(answer.people.map(({ name }) => name)).toEqual(expect.arrayContaining(["Ada", "Mia", "Pia", "Sam"]));
  const person = answer.others.find(({ name }) => name === "Noor")!.id;
  expect(await ask(mia, "placePersonFn", { person, role: "admin", environments: null }, "POST")).toEqual({ refused: expect.stringContaining("cannot give access here") });
  expect(await ask(noor, "projectPeopleFn")).toEqual({ refused: expect.any(String) });
  expect(await ask(mia, "placePersonFn", { person, role: "viewer", environments: null }, "POST")).toEqual({ answer: { ok: true } });
  expect((await session(noor)).projects).toMatchObject([{ id: "default" }]);
  for (const page of ["peoplePageFn", "projectPeopleFn"]) expect(await ask(noor, page)).toEqual({ refused: expect.any(String) });
  expect(await ask(noor, "placePersonFn", { person, role: "maintainer", environments: null }, "POST")).toEqual({ refused: expect.stringContaining("Give and remove access") });
  expect(await ask(mia, "peoplePageFn")).toEqual({ refused: expect.stringContaining("Invite and remove people") });
}, 60_000);

test.skipIf(!CH)("a forgotten password: the owner's link sets a new one, once, and ends every session", async () => {
  const before = cookiesOf(await signIn("pia"));
  const tail = await fetch(`${base}/api/live?env=PRD`, { headers: { cookie: before } });
  const link = await asOwner(`return passwordLink(by, idOf("pia"));`);
  const token = new URL(link).searchParams.get("reset");
  expect((await post("/reset-password", { token, newPassword: "another-long-password" })).status).toBe(200);
  expect((await session(before)).actor).toBeNull();
  // The lines they were following stop at the next beat.
  expect(await tail.text()).not.toContain("data:");
  expect((await post("/reset-password", { token, newPassword: "a-third-long-password" })).status).toBe(400);
  expect((await signIn("pia")).status).toBe(401);
  expect((await signIn("pia", "another-long-password")).status).toBe(200);
}, 90_000);

test.skipIf(!CH)("someone turned off is out at once and cannot come back", async () => {
  const cookie = cookiesOf(await signIn("pia", "another-long-password"));
  expect((await session(cookie)).actor).not.toBeNull();
  await asOwner(`people.setDisabled(authDb, by, idOf("pia"), true);`);
  expect((await session(cookie)).actor).toBeNull();
  const refused = await signIn("pia", "another-long-password");
  expect(refused.status).toBe(403);
  expect(await refused.text()).toContain("turned off");
}, 60_000);

type Logged = { actor_name: string; action: string; permission: string | null; result: string; reason: string | null; user_agent: string | null; ip: string | null };
const auditFor = async (cookie: string, asked = "") => (await (await fetch(`${base}/api/audit?format=jsonl${asked}`, { headers: { cookie } })).text()).trim().split("\n").map((line) => JSON.parse(line) as Logged);

test.skipIf(!CH)("the audit log has who came in, who was turned away, and where from", async () => {
  const ada = cookiesOf(await signIn("ada"));
  const noor = cookiesOf(await signIn("noor"));
  expect((await fetch(`${base}/api/audit`, { headers: { cookie: noor } })).status).toBe(403);
  expect((await post("/sign-out", {}, { cookie: noor })).status).toBe(200);

  const rows = await auditFor(ada);
  const has = (row: Partial<Logged>) => expect(rows).toContainEqual(expect.objectContaining(row));
  has({ actor_name: "Ada", action: "Created their account", result: "done", ip: "127.0.0.1" });
  has({ actor_name: "Lea", action: "Signed in", result: "done" });
  has({ actor_name: "Noor", action: "Was refused", permission: "audit:read", result: "refused" });
  has({ actor_name: "Noor", action: "Signed out" });
  has({ actor_name: "Pia", action: "Chose a new password" });
  has({ actor_name: "pia@northwind.example", action: "Tried to sign in", result: "failed", reason: expect.stringContaining("turned off") });
  has({ actor_name: "Sam", action: "Was refused", permission: "alerts:write" });
  has({ actor_name: "Ada", action: "Exported the audit log" });
  expect(rows.every(({ user_agent }) => user_agent?.startsWith("Bun/"))).toBe(true);
  expect((await auditFor(ada, "&result=failed")).every(({ result }) => result === "failed")).toBe(true);
}, 90_000);

test.skipIf(!CH)("with two-factor, a right password alone is not a sign-in", async () => {
  const signedIn = async (cookie: string) => (await auditFor(cookie, "&text=Signed%20in")).filter(({ actor_name, action }) => actor_name === "Ada" && action === "Signed in").length;
  const cookie = cookiesOf(await signIn("ada"));
  const { totpURI } = (await (await post("/two-factor/enable", { password: PASSWORD }, { cookie })).json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get("secret")!;
  const on = cookiesOf(await post("/two-factor/verify-totp", { code: totp(secret) }, { cookie }));
  expect((await auditFor(on, "&text=two-factor")).map(({ action }) => action)).toContain("Turned on two-factor");
  const before = await signedIn(on);
  const half = cookiesOf(await signIn("ada"));
  expect(await signedIn(on)).toBe(before);
  expect((await post("/two-factor/verify-totp", { code: totp(secret) }, { cookie: half })).status).toBe(200);
  expect(await signedIn(on)).toBe(before + 1);
}, 90_000);

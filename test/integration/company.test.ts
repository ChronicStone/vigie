import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FakeCompany, signInWithCompany, startOidcCompany, startSamlCompany } from "../support/company.ts";
import { cookiesOf, patiently, totp } from "../support/sign-in.ts";
import { freePort } from "./command.ts";

/** A company connects its own sign-in, tries it, opens it to everyone, then closes every other way in. */
const base = `http://127.0.0.1:${freePort()}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-company-"));
const companies: FakeCompany[] = [];
let server: Bun.Subprocess<"ignore", "pipe", "inherit">;

beforeAll(async () => {
  const env = { ...process.env, VIGIE_MODE: "server", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: new URL(base).port, VIGIE_PUBLIC_URL: base, VIGIE_DEFINITIONS: join(dataDir, "definitions") };
  server = Bun.spawn(["bun", join(import.meta.dir, "../support/accounts-server.ts")], { env, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  await server.stdout.getReader().read();
}, 30_000);
afterAll(async () => {
  for (const company of companies) company.stop();
  server.kill();
  await server.exited;
  rmSync(dataDir, { recursive: true, force: true });
});

const PASSWORD = "a-long-password";
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => patiently(() => fetch(`${base}/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin: base, ...headers }, body: JSON.stringify(body) }));
const signIn = (name: string) => post("/sign-in/email", { email: `${name}@northwind.example`, password: PASSWORD });
type Session = { actor: { name: string } | null; projects: { id: string }[]; companies: { id: string; name: string }[]; signIn: string; twoFactorBy: number | null };
const session = async (cookie = "") => (await (await fetch(`${base}/api/session`, { headers: { cookie } })).json()) as Session;
type Answer<T> = { answer: T } | { refused: string };
const ask = async <T>(cookie: string, name: string, data?: unknown) => (await (await fetch(`${base}/ask`, { method: "POST", headers: { cookie }, body: JSON.stringify({ name, data }) })).json()) as Answer<T>;
async function answerOf<T>(cookie: string, name: string, data?: unknown) {
  const result = await ask<T>(cookie, name, data);
  if ("refused" in result) throw new Error(result.refused);
  return result.answer;
}

test("the library that reads OIDC and SAML is loaded for the first company, not before", async () => {
  const script = `
    let loads = 0;
    Bun.plugin({ name: "watch", setup: (build) => build.onLoad({ filter: /@better-auth.sso.dist.index/ }, async ({ path }) => (loads++, { contents: await Bun.file(path).text(), loader: "js" })) });
    const { startAccounts, owner } = await import("./test/support/new-server.ts");
    const { rebuildAuth } = await import("./server/auth.ts");
    const company = await import("./server/access/company.ts");
    const { authDb } = await import("./server/state/auth-db.ts");
    await startAccounts();
    await rebuildAuth();
    const before = loads;
    const { id } = company.addCompany(authDb, owner, { name: "Northwind", kind: "oidc", domains: ["northwind.example"] });
    company.changeCompany(authDb, owner, id, { settings: { kind: "oidc", issuer: "https://login.northwind.example", clientId: "vigie" } });
    await rebuildAuth();
    console.log(JSON.stringify([before, loads]));
    process.exit(0);`;
  const folder = mkdtempSync(join(tmpdir(), "vigie-without-"));
  const child = Bun.spawn(["bun", "-e", script], { cwd: join(import.meta.dir, "../.."), env: { ...process.env, VIGIE_MODE: "server", VIGIE_DATA_DIR: folder }, stdout: "pipe", stderr: "inherit" });
  expect(JSON.parse(await new Response(child.stdout).text())).toEqual([0, 1]);
  rmSync(folder, { recursive: true });
}, 30_000);

let ada = "";
let secret = "";
test("without one, the sign-in page offers none and the address does not exist", async () => {
  ada = cookiesOf(await post("/sign-up/email", { name: "Ada", email: "ada@northwind.example", password: PASSWORD }, { "x-vigie-setup-code": readFileSync(join(dataDir, "setup-code"), "utf8").trim() }));
  expect(await session()).toMatchObject({ actor: null, companies: [], signIn: "any" });
  expect((await post("/sign-in/sso", { providerId: "northwind", callbackURL: "/" })).status).toBe(404);
  const { totpURI } = (await (await post("/two-factor/enable", { password: PASSWORD }, { cookie: ada })).json()) as { totpURI: string };
  secret = new URL(totpURI).searchParams.get("secret")!;
  ada = cookiesOf(await post("/two-factor/verify-totp", { code: totp(secret) }, { cookie: ada }));
}, 30_000);

const people = { oidc: "northwind", saml: "contoso" } as const;
const start = { oidc: startOidcCompany, saml: startSamlCompany };
describe.each(["oidc", "saml"] as const)("%s", (kind) => {
  const id = people[kind];
  const at = (name: string) => ({ id: `${kind}-${name}`, email: `${name}@${id}.example`, name: name[0]!.toUpperCase() + name.slice(1) });
  let company: FakeCompany;
  const arrive = (name: string, cookie?: string) => {
    company.person = at(name);
    return signInWithCompany(base, id, company, cookie);
  };

  test("an owner sets it up, tries it, and opens it", async () => {
    company = start[kind](at("ada"));
    companies.push(company);
    const made = await answerOf<{ id: string; addresses: { callback: string } }>(ada, "addCompanySignIn", { name: id, kind, domains: [`${id}.example`, "northwind.example"] });
    expect(made).toMatchObject({ id, addresses: { callback: expect.stringContaining(`${base}/api/auth/sso/`) } });
    const saved = await answerOf<object>(ada, "changeCompanySignIn", { id, settings: company.settings, clientSecret: company.clientSecret });
    expect(saved).toMatchObject({ hasSecret: kind === "oidc" });
    if (kind === "saml") expect(saved).toMatchObject({ side: { entity: "https://login.contoso.example/saml", certificates: [{ subject: "CN=Northwind sign-in", expires: expect.any(Number) }] } });
    expect(JSON.stringify(saved)).not.toContain("northwind-client-secret");

    expect((await session()).companies.map((open) => open.id)).not.toContain(id);
    expect(await ask(ada, "openCompanySignIn", { id, open: true })).toEqual({ refused: expect.stringContaining("Try it first") });
    // Her account has an e-mail of its own here, so she says it is hers.
    company.person = { ...at("ada"), email: "ada@northwind.example" };
    expect((await signInWithCompany(base, id, company)).to.searchParams.get("error")).toBe("not_open");
    await answerOf(ada, "connectMyself", id);
    const back = await signInWithCompany(base, id, company, ada);
    expect(back.to.pathname + back.to.search).toBe("/");
    expect(await session(back.cookie)).toMatchObject({ actor: { name: "Ada" } });
    await answerOf(ada, "openCompanySignIn", { id, open: true });
    expect((await session()).companies).toContainEqual({ id, name: id });
  }, 60_000);

  test("someone new is turned away with a reason, then invited, then in", async () => {
    const refused = await arrive("noor");
    expect(refused.to.pathname).toBe("/login");
    expect(refused.to.searchParams.get("error")).toBe("not_invited");
    expect(refused.to.searchParams.get("error_description")).toContain("Ask an owner to invite you");
    await answerOf(ada, "invitePerson", { email: `noor@${id}.example`, reach: { role: "viewer", project: null, environments: null } });
    const { cookie } = await arrive("noor");
    expect(await session(cookie)).toMatchObject({ actor: { name: "Noor" }, projects: [{ id: "default" }] });
    expect((await session((await arrive("noor")).cookie)).actor).toMatchObject({ name: "Noor" });
  }, 60_000);

  test("everyone from the company may come, with the role chosen for them", async () => {
    await answerOf(ada, "changeCompanySignIn", { id, newcomers: { let: "everyone", gift: { role: "viewer", project: "default", environments: null } } });
    expect(await session((await arrive("pia")).cookie)).toMatchObject({ actor: { name: "Pia" }, projects: [{ id: "default" }] });
    expect((await arrive("noor")).to.pathname).toBe("/");
    company.person = { id: "else", email: "someone@fabrikam.example", name: "Someone" };
    expect((await signInWithCompany(base, id, company)).to.searchParams.get("error")).toBe("other_domain");
  }, 60_000);

  test("someone turned off here stays out, whatever the company says", async () => {
    const pia = await arrive("pia");
    const { people } = await answerOf<{ people: { id: string; email: string }[] }>(ada, "peoplePage");
    await answerOf(ada, "turnOff", { id: people.find(({ email }) => email === `pia@${id}.example`)!.id, off: true });
    expect((await session(pia.cookie)).actor).toBeNull();
    const refused = await arrive("pia");
    expect(refused.to.pathname + refused.to.searchParams.get("error")).toBe("/loginturned_off");
    expect((await session(refused.cookie)).actor).toBeNull();
  }, 60_000);
});

test("a mistake in the company's side shows when it is saved", async () => {
  const save = (settings: unknown) => ask(ada, "changeCompanySignIn", { id: "northwind", settings });
  expect(await save({ kind: "oidc", issuer: "http://127.0.0.1:1/", clientId: "vigie" })).toEqual({ refused: expect.stringContaining("could not read") });
  const metadata = (text: string) => ask(ada, "changeCompanySignIn", { id: "contoso", settings: { kind: "saml", metadata: text } });
  expect(await metadata("<html></html>")).toEqual({ refused: expect.stringContaining("not the metadata of an identity provider") });
}, 30_000);

test("someone sees where they are signed in, and signs the others out", async () => {
  const company = companies[0]!;
  company.person = { id: "oidc-noor", email: "noor@northwind.example", name: "Noor" };
  const [first, second] = [await signInWithCompany(base, "northwind", company), await signInWithCompany(base, "northwind", company)];
  const own = await answerOf<{ isThis: boolean; from: string }[]>(first.cookie, "mySessions");
  expect(own.filter(({ isThis }) => isThis)).toHaveLength(1);
  expect(new Set(own.map(({ from }) => from))).toEqual(new Set(["northwind"]));
  await answerOf(first.cookie, "endMyOtherSessions");
  expect((await session(second.cookie)).actor).toBeNull();
  expect((await session(first.cookie)).actor).not.toBeNull();
}, 30_000);

test("everyone must have two-factor: those without are held until they turn it on", async () => {
  const company = companies[0]!;
  company.person = { id: "oidc-noor", email: "noor@northwind.example", name: "Noor" };
  const noor = (await signInWithCompany(base, "northwind", company)).cookie;
  await answerOf(ada, "changeSignInRules", { twoFactor: "everyone", twoFactorGraceDays: 0 });
  expect((await session(noor)).twoFactorBy).toBeNumber();
  expect(await ask(noor, "mySessions")).toEqual({ refused: expect.stringContaining("Turn on two-factor to go on") });
  // Northwind asks for its own.
  await answerOf(ada, "changeCompanySignIn", { id: "northwind", secondFactor: true });
  expect(await answerOf<unknown[]>(noor, "mySessions")).not.toEqual([]);
  await answerOf(ada, "changeSignInRules", { twoFactor: "optional" });
}, 30_000);

test("only through the company, and an owner's way back", async () => {
  await answerOf(ada, "changeSignInRules", { signIn: "company-only" });
  await answerOf(ada, "changeSignInRules", { agentMaxDays: 45 });
  expect((await session()).signIn).toBe("company-only");
  expect((await session(ada)).actor).toMatchObject({ name: "Ada" });
  expect((await post("/sign-up/email", { name: "Zoe", email: "zoe@northwind.example", password: PASSWORD })).status).toBe(403);
  const company = companies[0]!;
  company.person = { id: "oidc-noor", email: "noor@northwind.example", name: "Noor" };
  expect((await session((await signInWithCompany(base, "northwind", company)).cookie)).actor).toMatchObject({ name: "Noor" });

  const half = cookiesOf(await signIn("ada"));
  expect((await session(half)).actor).toBeNull();
  const back = await post("/two-factor/verify-totp", { code: totp(secret) }, { cookie: half });
  expect((await session(cookiesOf(back))).actor).toMatchObject({ name: "Ada" });

  const log = (await (await fetch(`${base}/api/audit?format=jsonl`, { headers: { cookie: ada } })).text()).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
  const has = (row: object) => expect(log).toContainEqual(expect.objectContaining(row));
  has({ actor_name: "Ada", action: "Signed in with a password, past the company" });
  has({ actor_name: "Noor", action: "Signed in", target_id: "northwind" });
  has({ actor_name: "Someone", action: "Tried to sign in", target_id: "contoso", result: "failed", reason: expect.stringContaining("Ask an owner") });
  has({ action: "Opened a company sign-in", target_name: "contoso" });
  has({ action: "Changed the sign-in rules", permission: "sign-in:manage" });
  has({ action: "Changed the sign-in rules", permission: "agents:manage" });
  expect(JSON.stringify(log)).not.toContain("northwind-client-secret");
}, 60_000);

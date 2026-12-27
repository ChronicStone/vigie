process.env.VIGIE_MODE = "server";
process.env.VIGIE_PUBLIC_URL = "https://vigie.example";
process.env.BETTER_AUTH_SECRET = "a-test-secret-a-test-secret-a-test";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { type Employee, signInWithCompany, startOidcCompany, startSamlCompany } from "../support/company.ts";

/** What whoever sets up a company sign-in learns of their last try: why they were turned away, and with which address they came. */
const { network } = await import("../support/network.ts");
const { startAccounts, owner } = await import("../support/new-server.ts");
const { authDb } = await import("../../server/state/auth-db.ts");
const { db } = await import("../../server/state/db.ts");
const auth = await import("../../server/auth.ts");
const { addCompanySignIn, changeCompanySignIn, connectMyself, signInWithGoogle } = await import("../../server/api/company.ts");
const { securityPage } = await import("../../server/api/security-page.ts");
const { personAccess } = await import("../../server/access/can.ts");

const base = "https://vigie.example";
const GOOGLE = { issuer: "https://accounts.google.com", authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", userinfo: "https://openidconnect.googleapis.com/v1/userinfo", jwks: "https://www.googleapis.com/oauth2/v3/certs" };
const net = network(base);
const ines = { id: "g-ines", email: "ines@northwind.example", name: "Inès" };
const provider = startOidcCompany(ines);
const HOME = "/settings/sign-in?company=";

let cookie = "";
type Actor = Parameters<typeof connectMyself>[1];
let actor: Actor;

beforeAll(async () => {
  await startAccounts();
  await auth.rebuildAuth();
  const answer = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { "content-type": "application/json", origin: base, "x-vigie-setup-code": auth.setupCode() }, body: JSON.stringify({ name: ines.name, email: ines.email, password: "a-long-password" }) });
  cookie = answer.headers.getSetCookie().map((one) => one.split(";")[0]!).join("; ");
  actor = (await auth.actorOf(new Request(base, { headers: { cookie } })))!;
});
beforeEach(() => {
  authDb.exec("DELETE FROM company_match; DELETE FROM company_sign_in; DELETE FROM account WHERE providerId != 'credential'");
  db.exec("DELETE FROM audit_event");
  Object.assign(provider.provider, { claims: { hd: "northwind.example" }, profile: {}, at: GOOGLE });
  provider.person = ines;
  for (const address of Object.values(GOOGLE)) net.at.set(new URL(address).origin, provider.local);
});
afterAll(() => provider.stop());

/** The provider only knows its client as "vigie", so Google's gives its ID tokens for the client that asked. */
async function google() {
  const { id } = await signInWithGoogle({ domains: ["northwind.example"], clientId: "vigie.apps.googleusercontent.com", clientSecret: provider.clientSecret! }, owner);
  authDb.query("UPDATE company_sign_in SET settings = json_set(settings, '$.clientId', 'vigie') WHERE id = ?").run(id);
  return id;
}
const tried = async (id: string) => (await securityPage(actor)).companies.find((company) => company.id === id)!.tried;
/** As the rail does it: the try is asked for, and its id is in the address to come back to. */
const start = (id: string) => `${HOME}${id}&try=${connectMyself(id, actor).try}`;
const cameTo = async (id: string, page: string, company: Parameters<typeof signInWithCompany>[2] = provider) => {
  const { to, cookie: now } = await signInWithCompany(base, id, company, cookie, page);
  return { page: to.pathname + to.search, now };
};
const log = () => JSON.stringify(db.query("SELECT * FROM audit_event").all());

test.each([
  ["a personal account", { hd: undefined }, "ines.roche@mail.example", "personal_account"],
  ["another Workspace", { hd: "contoso.example" }, "ines@contoso.example", "other_workspace"],
  ["an address nobody checked", { email_verified: false }, "i.roche@northwind.example", "unverified_email"],
  ["an address elsewhere", {}, "ines@fabrikam.example", "other_domain"],
  ["an address nobody has here", {}, "ines.roche@northwind.example", "not_open"],
])("Google sends %s: the code and the address, on the page alone", async (_, claims, email, code) => {
  const id = await google();
  provider.person = { ...ines, email };
  provider.provider.claims = { hd: "northwind.example", ...claims };
  expect(await tried(id)).toBeNull();
  const { page } = await cameTo(id, start(id));
  expect(page).toBe(`${HOME}${id}`);
  expect(await tried(id)).toEqual({ at: expect.any(Number), code, why: expect.any(String), cameAs: email });
  expect(log()).toContain("Tried to sign in");
  expect(log()).not.toContain(email);
});

test("it works: the address, no code, and the session of whoever came", async () => {
  const id = await google();
  const { page, now } = await cameTo(id, start(id));
  expect(page).toBe(`${HOME}${id}`);
  expect((await auth.actorOf(new Request(base, { headers: { cookie: now } })))?.name).toBe(ines.name);
  expect(await tried(id)).toEqual({ at: expect.any(Number), code: null, why: null, cameAs: ines.email });
});

test("with SAML too, whose way back carries no cookie", async () => {
  const contoso = startSamlCompany({ id: "s-ines", email: "ines@fabrikam.example", name: "Inès" });
  const { id } = await addCompanySignIn({ name: "Contoso", kind: "saml", domains: ["northwind.example"] }, owner);
  await changeCompanySignIn({ id, settings: contoso.settings }, owner);
  expect((await cameTo(id, start(id), contoso)).page).toBe(`${HOME}${id}`);
  expect(await tried(id)).toMatchObject({ code: "other_domain", cameAs: "ines@fabrikam.example" });
  contoso.person = { ...contoso.person, email: ines.email } satisfies Employee;
  await cameTo(id, start(id), contoso);
  expect(await tried(id)).toMatchObject({ code: null, cameAs: ines.email });
});

test("the two sides do not understand each other: the reason, and no address", async () => {
  const id = await google();
  const page = start(id);
  authDb.query("UPDATE company_sign_in SET settings = json_set(settings, '$.clientId', 'someone-else') WHERE id = ?").run(id);
  expect((await cameTo(id, page)).page).toBe(`${HOME}${id}`);
  expect(await tried(id)).toMatchObject({ code: "invalid_provider", why: expect.stringMatching(/\w/), cameAs: null });
});

test("only a try started from Settings counts, and once", async () => {
  const id = await google();
  const page = start(id);
  await cameTo(id, page);
  const first = await tried(id);
  provider.person = { id: "g-pia", email: "pia@northwind.example", name: "Pia" };
  // Someone at the sign-in page, someone who makes up an id, and the same one again.
  const { to } = await signInWithCompany(base, id, provider);
  expect([to.pathname, to.searchParams.get("error")]).toEqual(["/login", "not_open"]);
  for (const again of [`${HOME}${id}&try=${crypto.randomUUID()}`, page]) await cameTo(id, again);
  expect(await tried(id)).toEqual(first);
});

test("what a try gave stays while the next one is on its way, and goes with the settings it was about", async () => {
  const id = await google();
  await cameTo(id, start(id));
  const page = start(id);
  expect(await tried(id)).toMatchObject({ code: null });
  await changeCompanySignIn({ id, name: "Google Northwind" }, owner);
  expect(await tried(id)).toMatchObject({ code: null });
  await changeCompanySignIn({ id, domains: ["northwind.example", "contoso.example"] }, owner);
  expect(await tried(id)).toBeNull();
  // They left before the change and come back after it.
  await cameTo(id, page);
  expect(await tried(id)).toBeNull();
});

test("nobody else starts one or reads it", async () => {
  const id = await google();
  await cameTo(id, start(id));
  authDb.exec("INSERT OR IGNORE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('noor', 'Noor', 'noor@northwind.example', 0, 0, 0)");
  const noor: Actor = { ...actor, name: "Noor", access: personAccess({ userId: "noor" }, [{ project: null, environments: null, permissions: new Set(["telemetry:read"]) }]) };
  expect(connectMyself(id, noor)).toEqual({ try: null });
  await expect(securityPage(noor)).rejects.toThrow("Set up company sign-in");
});

test("someone who has an account is told so without their address", async () => {
  const id = await google();
  authDb.query("UPDATE company_sign_in SET enabled = 1 WHERE id = ?").run(id);
  const { to } = await signInWithCompany(base, id, provider);
  expect(to.searchParams.get("error")).toBe("has_account");
  expect(decodeURIComponent(to.href) + log()).not.toContain(ines.email);
});

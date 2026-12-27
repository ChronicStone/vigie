process.env.VIGIE_MODE = "server";
process.env.VIGIE_PUBLIC_URL = "https://vigie.example";
process.env.BETTER_AUTH_SECRET = "a-test-secret-a-test-secret-a-test";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { signInWithCompany, startOidcCompany, startSamlCompany } from "../support/company.ts";

/** Whose word a company sign-in takes, and what a save does to one that people use. */
const { network } = await import("../support/network.ts");
const { startAccounts, owner } = await import("../support/new-server.ts");
const { authDb } = await import("../../server/state/auth-db.ts");
const { db } = await import("../../server/state/db.ts");
const auth = await import("../../server/auth.ts");
const { addCompanySignIn, changeCompanySignIn, companySignIns, connectPerson, googleAddress, signInWithGoogle } = await import("../../server/api/company.ts");
const { companiesOpen } = await import("../../server/api/company.ts");
const { saysOf, unreadableSecrets } = await import("../../server/api/kept-secrets.ts");
const { recoverOwner } = await import("../../server/api/recover.ts");
const { openCompany } = await import("../../server/access/company.ts");
const { setRole } = await import("../../server/access/grants.ts");
const { setPolicy } = await import("../../server/access/policy.ts");
const { hashPassword } = await import("better-auth/crypto");
const { invite } = await import("../../server/access/people.ts");
const { personAccess } = await import("../../server/access/can.ts");

const base = "https://vigie.example";
const ada = owner;
const GOOGLE = { issuer: "https://accounts.google.com", authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", userinfo: "https://openidconnect.googleapis.com/v1/userinfo", jwks: "https://www.googleapis.com/oauth2/v3/certs" };
const LOGIN = "https://login.northwind.example";
const OKTA = { issuer: LOGIN, authorize: `${LOGIN}/authorize`, token: `${LOGIN}/token`, userinfo: `${LOGIN}/userinfo`, jwks: `${LOGIN}/jwks` };

const net = network(base);
const noor = { id: "n-noor", email: "noor@northwind.example", name: "Noor" };
const provider = startOidcCompany(noor);
const secret = provider.clientSecret!;
const clientId = "vigie.apps.googleusercontent.com";
const settings = { kind: "oidc" as const, issuer: OKTA.issuer, clientId: "vigie" };

/** The provider answers at these addresses, and nobody else does. */
function isAt(at: typeof GOOGLE) {
  net.at.clear();
  for (const address of Object.values(at)) net.at.set(new URL(address).origin, provider.local);
  provider.provider.at = at;
}
const open = (id: string, newcomers = '{"let":"everyone"}') => authDb.query("UPDATE company_sign_in SET enabled = 1, newcomers = ? WHERE id = ?").run(newcomers, id);
const onlyCompanies = (on: boolean) => authDb.exec(`UPDATE org SET policy = json_set(policy, '$.signIn', '${on ? "company-only" : "any"}')`);

beforeAll(async () => {
  await startAccounts();
  await auth.rebuildAuth();
});
beforeEach(() => {
  authDb.exec("DELETE FROM company_match; DELETE FROM company_sign_in; DELETE FROM account; DELETE FROM session; DELETE FROM invite; DELETE FROM user");
  onlyCompanies(false);
  net.resolvesTo.clear();
  net.asked.length = 0;
  net.strangers.length = 0;
  provider.person = noor;
  Object.assign(provider.provider, { claims: { hd: "northwind.example" }, profile: {} });
  isAt(GOOGLE);
});
afterAll(() => provider.stop());

async function okta({ domains = ["northwind.example"], newcomers }: { domains?: string[]; newcomers?: string } = {}) {
  isAt(OKTA);
  const { id } = await addCompanySignIn({ name: "Northwind", kind: "oidc", domains }, ada);
  await changeCompanySignIn({ id, settings, clientSecret: secret }, ada);
  open(id, newcomers);
  return id;
}
const google = (change: Partial<Parameters<typeof signInWithGoogle>[0]> = {}) => signInWithGoogle({ domains: ["northwind.example"], clientId, clientSecret: secret, ...change }, ada);
/** The provider only knows its client as "vigie", so Google's gives its ID tokens for the client that asked. */
async function openGoogle(domains = ["northwind.example"]) {
  const { id } = await google({ domains });
  authDb.query("UPDATE company_sign_in SET settings = json_set(settings, '$.clientId', 'vigie') WHERE id = ?").run(id);
  open(id);
  return id;
}
const arrive = async (id: string, company: Parameters<typeof signInWithCompany>[2] = provider) => {
  const { to } = await signInWithCompany(base, id, company);
  return to.searchParams.get("error") ?? to.pathname;
};
const person = (id: string, email: string) => authDb.query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)").run(id, id, email, new Date().toISOString(), new Date().toISOString());
const accounts = () => authDb.query<{ userId: string; accountId: string }, []>("SELECT userId, accountId FROM account").all();
const stranger = { id: "whoever-registered", email: noor.email, name: "x" };
const ask = (id: string, more: object = {}, cookie = "") => fetch(`${base}/api/auth/sign-in/sso`, { method: "POST", headers: { "content-type": "application/json", origin: base, cookie }, body: JSON.stringify({ providerId: id, callbackURL: "/", ...more }) });

describe("an address the provider says nobody verified", () => {
  test.each([
    ["its token", { claims: { email_verified: false } }],
    ["its token, in words", { claims: { email_verified: "false" } }],
    ["only its profile page", { claims: { email_verified: undefined }, profile: { email_verified: false } }],
    ["its token, while the page says yes", { claims: { email_verified: false }, profile: { email_verified: true } }],
  ])("%s says it: no match, no invitation and no newcomer", async (_, says) => {
    const id = await okta();
    Object.assign(provider.provider, says);
    provider.person = stranger;
    expect(await arrive(id)).toBe("unverified_email");

    open(id, '{"let":"none"}');
    invite(authDb, ada, noor.email, { role: "admin", on: { project: null, environments: null } });
    expect(await arrive(id)).toBe("unverified_email");

    person("noor-here", noor.email);
    connectPerson({ id, person: "noor-here", email: noor.email }, ada as never);
    expect(await arrive(id)).toBe("unverified_email");
    expect(accounts()).toEqual([]);
    // Neither is used up: they are still there for the person they are for.
    Object.assign(provider.provider, { claims: {}, profile: {} });
    provider.person = noor;
    expect(await arrive(id)).toBe("/");
    expect(accounts()).toEqual([{ userId: "noor-here", accountId: noor.id }]);
  });

  test("saying nothing about it is not a no: Entra does not", async () => {
    const id = await okta();
    Object.assign(provider.provider, { claims: { email_verified: undefined }, profile: { email_verified: undefined } });
    expect(await arrive(id)).toBe("/");
  });

  test("someone who came before cannot pass for another domain by changing their address", async () => {
    const id = await okta({ domains: ["northwind.example", "contoso.example"] });
    provider.person = { ...noor, email: "noor@contoso.example" };
    expect(await arrive(id)).toBe("/");
    await changeCompanySignIn({ id, domains: ["northwind.example"] }, ada);
    open(id);
    provider.person = noor;
    provider.provider.claims = { email_verified: false };
    expect(await arrive(id)).toBe("unverified_email");
  });

  test.each([
    ["http://schemas.auth0.com/email_verified", "false", "unverified_email"],
    ["emailVerified", "0", "unverified_email"],
    ["emailVerified", "true", "/"],
    ["department", "false", "/"],
  ])("SAML has no field for it, and one that sends %s=%s ends at %s", async (field, value, end) => {
    const contoso = startSamlCompany({ id: "s-noor", email: "noor@contoso.example", name: "Noor" }, { [field]: value });
    const { id } = await addCompanySignIn({ name: "Contoso", kind: "saml", domains: ["contoso.example"] }, ada);
    await changeCompanySignIn({ id, settings: contoso.settings }, ada);
    open(id);
    expect(await arrive(id, contoso)).toBe(end);
  });
});

describe("a save", () => {
  /** What the screen sends each time, whatever was changed. */
  const everything = (id: string) => ({ id, name: "Northwind SSO", domains: ["northwind.example"], secondFactor: false, settings, newcomers: { let: "everyone" as const } });
  /** As a company was saved before Vigie kept the provider's addresses. */
  const asBefore = (id: string) => authDb.query("UPDATE company_sign_in SET settings = json_remove(settings, '$.endpoints'), proven_at = 1 WHERE id = ?").run(id);
  const kept = () => (JSON.parse(authDb.query<{ settings: string }, []>("SELECT settings FROM company_sign_in").get()!.settings) as { endpoints?: Record<string, string> }).endpoints;
  const MOVED = { ...OKTA, userinfo: `${LOGIN}/v2/userinfo` };

  test.each([
    ["one saved now", () => {}],
    ["one saved before Vigie kept the addresses", asBefore],
    ["one whose provider moved an address since", () => isAt(MOVED)],
    ["one whose provider is down", () => net.at.clear()],
  ])("that changes the name leaves %s open, also when it is the only way in", async (_, then) => {
    const id = await okta();
    then(id);
    onlyCompanies(true);
    const before = kept();
    net.asked.length = 0;
    expect(await changeCompanySignIn(everything(id), ada)).toMatchObject({ name: "Northwind SSO", enabled: true });
    expect(kept()).toEqual(before);
    expect(net.asked).toEqual([]);
  });

  test("one saved before Vigie kept the addresses still signs people in, before and after it is renamed", async () => {
    const id = await okta();
    asBefore(id);
    await auth.rebuildAuth();
    expect(await arrive(id)).toBe("/");
    await changeCompanySignIn(everything(id), ada);
    expect(await arrive(id)).toBe("/");
  });

  test("with the same secret typed again, or the domains in another order, changes nothing", async () => {
    const id = await okta({ domains: ["northwind.example", "contoso.example"] });
    onlyCompanies(true);
    expect(await changeCompanySignIn({ ...everything(id), domains: ["contoso.example", "Northwind.example"], clientSecret: secret }, ada)).toMatchObject({ enabled: true });
    expect(await arrive(id)).toBe("/");
  });

  test("with the secret again reads the provider's document again, and closes it when an address moved", async () => {
    const id = await okta();
    isAt(MOVED);
    // The button of the screen says "Save and close" as soon as there is a secret in the field.
    expect(await changeCompanySignIn({ ...everything(id), clientSecret: secret }, ada)).toMatchObject({ enabled: false });
    expect(kept()).toMatchObject({ userInfoEndpoint: MOVED.userinfo });
  });

  test.each([
    ["another client", { settings: { ...settings, clientId: "another" } }],
    ["another field for the e-mail", { settings: { ...settings, emailField: "upn" } }],
    ["another secret", { clientSecret: "another" }],
    ["another domain", { domains: ["northwind.example", "contoso.example"] }],
  ])("with %s still closes it, and is refused when it is the only way in", async (_, change) => {
    const id = await okta();
    onlyCompanies(true);
    await expect(changeCompanySignIn({ ...everything(id), ...change }, ada)).rejects.toThrow("Allow other ways to sign in first");
    onlyCompanies(false);
    expect(await changeCompanySignIn({ ...everything(id), ...change }, ada)).toMatchObject({ enabled: false });
  });

  test("that keeps the role of new people does not ask for the right to give it", async () => {
    const newcomers = { let: "everyone" as const, gift: { role: "admin", project: null, environments: null } };
    const id = await okta({ newcomers: JSON.stringify(newcomers) });
    const mina = { ...ada, name: "Mina", access: personAccess({ userId: "mina" } as never, [{ project: null, environments: null, permissions: new Set(["sign-in:manage"]) }] as never) };
    expect(await changeCompanySignIn({ ...everything(id), newcomers }, mina)).toMatchObject({ name: "Northwind SSO", enabled: true });
    await expect(changeCompanySignIn({ id, newcomers: { ...newcomers, gift: { ...newcomers.gift, role: "owner" } } }, mina)).rejects.toThrow();
  });
});

describe("one Google, at one address", () => {
  const callback = (id: string) => `${base}/api/auth/sso/callback/${id}`;
  const ids = async () => (await companySignIns()).map(({ id }) => id);

  test("the address to paste is the same before and after it is set up, and its document is read once", async () => {
    const given = googleAddress();
    net.asked.length = 0;
    const made = await google();
    expect(net.asked).toEqual([`${GOOGLE.issuer}/.well-known/openid-configuration`]);
    expect([given, made.addresses.callback, googleAddress()]).toEqual([callback("google"), callback("google"), callback("google")]);
  });

  test("another client ID is a new client of the same Google", async () => {
    await google();
    expect(await google({ clientId: "new.apps.googleusercontent.com" })).toMatchObject({ id: "google", settings: { clientId: "new.apps.googleusercontent.com" } });
    expect(await ids()).toEqual(["google"]);
  });

  test("the command again, with nothing new, leaves it open", async () => {
    await google();
    open("google");
    onlyCompanies(true);
    expect(await google()).toMatchObject({ enabled: true });
  });

  test("a mistake at any moment leaves nothing, and the next try has the same address", async () => {
    const given = googleAddress();
    net.at.clear();
    await expect(google()).rejects.toThrow("could not read");
    isAt(GOOGLE);
    await expect(google({ domains: ["northwind"] })).rejects.toThrow("is not an e-mail domain");
    expect(await ids()).toEqual([]);
    expect((await google()).addresses.callback).toBe(given);
  });

  test.each([["Google", "google"], ["Google Workspace", "google-workspace"]])("one added as %s on the screen is finished by the command", async (name, id) => {
    const onScreen = await addCompanySignIn({ name, kind: "oidc", domains: ["northwind.example"] }, ada);
    expect(googleAddress()).toBe(onScreen.addresses.callback);
    expect(await google()).toMatchObject({ id, name, addresses: { callback: onScreen.addresses.callback } });
    expect(await ids()).toEqual([id]);
  });

  test("one set up on the screen under another name is the one the command changes", async () => {
    const id = await openGoogle();
    authDb.query("UPDATE company_sign_in SET id = 'northwind', name = 'Northwind' WHERE id = ?").run(id);
    expect(googleAddress()).toBe(callback("northwind"));
    expect(await google()).toMatchObject({ id: "northwind", name: "Northwind" });
  });

  test("a SAML company named Google is another one", async () => {
    await addCompanySignIn({ name: "Google", kind: "saml", domains: ["northwind.example"] }, ada);
    const given = googleAddress();
    expect((await google()).addresses.callback).toBe(given);
    expect(googleAddress()).toBe(given);
  });

  test("with two of them, a client neither has is not given to one by chance", async () => {
    await google();
    const { id } = await addCompanySignIn({ name: "Google Contoso", kind: "oidc", domains: ["contoso.example"] }, ada);
    await expect(google({ clientId: "new.apps.googleusercontent.com" })).rejects.toThrow("several Google sign-ins here: Google, Google Contoso");
    await changeCompanySignIn({ id, settings: { kind: "oidc", issuer: GOOGLE.issuer, clientId: "contoso.apps.googleusercontent.com" }, clientSecret: secret }, ada);
    expect(await google({ clientId: "contoso.apps.googleusercontent.com", domains: ["contoso.example"] })).toMatchObject({ id });
    expect(await google()).toMatchObject({ id: "google", domains: ["northwind.example"] });
  });
});

describe("what a stranger reads", () => {
  const lastReason = () => db.query<{ reason: string }, []>("SELECT reason FROM audit_event WHERE reason IS NOT NULL ORDER BY at DESC, rowid DESC LIMIT 1").get()?.reason;

  test("no private address, neither at the start nor on the way back. The audit log has it", async () => {
    const id = await openGoogle();
    // It moves while they are at Google.
    const back = await signInWithCompany(base, id, { ...provider, visit: async (url, cookie) => (net.resolvesTo.set("oauth2.googleapis.com", "10.1.2.3"), provider.visit(url, cookie)) });
    expect(back.to.searchParams.get("error")).toBe("discovery_failed");
    expect(back.to.href).not.toContain("10.1.2.3");
    expect(back.to.searchParams.get("error_description")).toContain("audit log");
    expect(lastReason()).toContain("10.1.2.3");

    const start = await ask(id);
    expect(start.status).toBe(400);
    expect(await start.text()).not.toMatch(/10\.1\.2\.3|oauth2\.googleapis/);
  });

  test("whoever sets the sign-in up reads why", async () => {
    const id = await openGoogle();
    net.resolvesTo.set("oauth2.googleapis.com", "10.1.2.3");
    const { cookie } = await signedInOwner();
    expect(await (await ask(id, {}, cookie)).text()).toContain("10.1.2.3");
  });

  test("a mistake of their own is said as it is", async () => {
    const id = await okta();
    provider.person = { ...noor, email: "noor@fabrikam.example" };
    const { to } = await signInWithCompany(base, id, provider);
    expect(to.searchParams.get("error_description")).toContain("signs in people at northwind.example");
    expect(await (await ask("nobody")).json()).toMatchObject({ message: "This company sign-in does not exist." });
  });

  test("the page to come back to is one of Vigie's", async () => {
    const id = await openGoogle();
    const elsewhere = ["https://evil.example/x", "//evil.example", "/\\evil.example", "https://vigie.example.evil.example", "javascript:alert(1)", "https://accounts.google.com/x", "https://oauth2.googleapis.com/x"];
    for (const page of elsewhere) for (const field of ["callbackURL", "errorCallbackURL", "newUserCallbackURL"]) expect([page, field, (await ask(id, { [field]: page })).status]).toEqual([page, field, 403]);
    for (const page of ["/", "/settings/sign-in?company=google", `${base}/logs`]) expect((await ask(id, { callbackURL: page, errorCallbackURL: page })).status).toBe(200);
  });
});

/** An owner with a password, signed in. */
async function signedInOwner() {
  const answer = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { "content-type": "application/json", origin: base, "x-vigie-setup-code": auth.setupCode() }, body: JSON.stringify({ name: "Ada", email: "ada@northwind.example", password: "a-long-password" }) });
  expect(answer.status).toBe(200);
  return { cookie: answer.headers.getSetCookie().map((cookie) => cookie.split(";")[0]!).join("; ") };
}

describe("a domain taken off the list", () => {
  test.each([["Google", () => openGoogle(["northwind.example", "contoso.example"])], ["another provider", () => okta({ domains: ["northwind.example", "contoso.example"] })]])("no longer lets in who came from it: %s", async (_, start) => {
    const id = await start();
    provider.person = { ...noor, email: "noor@contoso.example" };
    expect(await arrive(id)).toBe("/");
    await changeCompanySignIn({ id, domains: ["northwind.example"] }, ada);
    open(id);
    expect(await arrive(id)).toBe("other_domain");
    provider.person = { ...noor, id: "n-pia", email: "pia@northwind.example" };
    expect(await arrive(id)).toBe("/");
  });

  test("with SAML too", async () => {
    const contoso = startSamlCompany({ id: "s-noor", email: "noor@contoso.example", name: "Noor" });
    const { id } = await addCompanySignIn({ name: "Contoso", kind: "saml", domains: ["contoso.example", "northwind.example"] }, ada);
    await changeCompanySignIn({ id, settings: contoso.settings }, ada);
    open(id);
    expect(await arrive(id, contoso)).toBe("/");
    await changeCompanySignIn({ id, domains: ["northwind.example"] }, ada);
    open(id);
    expect(await arrive(id, contoso)).toBe("other_domain");
  });
});

describe("right after a save", () => {
  const clientAsked = async (id: string) => new URL(((await (await ask(id)).json()) as { url: string }).url).searchParams.get("client_id");
  const saveElsewhere = (id: string, client: string) => authDb.query("UPDATE company_sign_in SET settings = json_set(settings, '$.clientId', ?) WHERE id = ?").run(client, id);

  test("by another process, everyone who arrives at that moment gets the new client", async () => {
    const id = await okta();
    expect(await arrive(id)).toBe("/");
    saveElsewhere(id, "the-new-one");
    expect(await Promise.all([clientAsked(id), clientAsked(id), clientAsked(id)])).toEqual(["the-new-one", "the-new-one", "the-new-one"]);
  });

  test("two saves in a row: the last one counts, whichever is built first", async () => {
    const id = await okta();
    saveElsewhere(id, "first");
    const first = auth.rebuildAuth();
    saveElsewhere(id, "second");
    await Promise.all([first, auth.rebuildAuth()]);
    expect(await clientAsked(id)).toBe("second");
  });
});

describe("a secret this server cannot read", () => {
  const sealedOf = (id: string) => authDb.query<{ secret: string }, [string]>("SELECT secret FROM company_sign_in WHERE id = ?").get(id)!.secret;
  const write = (id: string, text: string) => authDb.query("UPDATE company_sign_in SET secret = ? WHERE id = ?").run(text, id);
  /** As after a start with another secret of the server: what was kept no longer opens. */
  async function lose(id: string) {
    write(id, "sealed with another secret");
    await auth.rebuildAuth();
  }
  const shown = async (id: string) => (await companySignIns()).find((company) => company.id === id)!;
  const PASSWORD = "a-long-password";
  const passwordIn = async (email: string) => (await post("/sign-in/email", { email, password: PASSWORD })).status;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin: base, ...headers }, body: JSON.stringify(body) });
  /** Someone with a password here, whose e-mail is at the company's domain. */
  async function withPassword(id: string, role: string) {
    person(id, `${id}@northwind.example`);
    authDb.query("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?1, ?1, 'credential', ?1, ?2, 0, 0)").run(id, await hashPassword(PASSWORD));
    setRole(authDb, ada, id, { role, on: { project: null, environments: null } });
  }

  test("that sign-in is off and says so, and another one goes on", async () => {
    const lost = await okta();
    isAt(GOOGLE);
    const other = await openGoogle(["contoso.example"]);
    expect(companiesOpen().map(({ id }) => id).toSorted()).toEqual([other, lost].toSorted());
    await lose(lost);
    expect(companiesOpen().map(({ id }) => id)).toEqual([other]);
    expect(await shown(lost)).toMatchObject({ enabled: true, unreadable: true });
    expect((await ask(lost)).status).toBe(404);
    expect((await ask(other)).status).toBe(200);
    expect((await unreadableSecrets()).map(saysOf)).toEqual(["The sign-in with Northwind is off: its secret cannot be read. Put back the BETTER_AUTH_SECRET of before, or enter its client secret again in Settings, Security."]);
  });

  test("the secret of before, put back, opens it again by itself", async () => {
    const id = await okta();
    const before = sealedOf(id);
    await lose(id);
    write(id, before);
    expect(await arrive(id)).toBe("/");
    expect(await shown(id)).toMatchObject({ unreadable: false });
  });

  test("where everyone comes through the company, nobody falls back to a password", async () => {
    const id = await okta();
    for (const [who, role] of [["pia", "viewer"], ["mina", "admin"], ["omar", "owner"]] as const) await withPassword(who, role);
    expect(await passwordIn("pia@northwind.example")).toBe(200);
    authDb.exec("DELETE FROM session");
    onlyCompanies(true);
    await lose(id);
    for (const who of ["pia", "mina", "omar"]) expect(await passwordIn(`${who}@northwind.example`)).toBe(403);
    const link = invite(authDb, ada, "new@northwind.example", { role: "viewer", on: { project: null, environments: null } });
    expect((await post("/sign-up/email", { name: "New", email: "new@northwind.example", password: PASSWORD }, { "x-vigie-invite": link })).status).toBe(403);
    expect(authDb.query("SELECT 1 FROM session").all()).toEqual([]);
    // Whoever is on the server lets the owner in, and it is what they ask for: it says what it opened.
    await expect(recoverOwner({ email: "omar@northwind.example" })).rejects.toThrow("--allow-passwords");
    const { url, did } = await recoverOwner({ email: "omar@northwind.example", allowPasswords: true });
    expect(did).toEqual(["Passwords are allowed again, for everyone"]);
    expect((await post("/reset-password", { token: new URL(url).searchParams.get("reset"), newPassword: PASSWORD })).status).toBe(200);
    expect(await passwordIn("omar@northwind.example")).toBe(200);
  }, 30_000);

  test("it is no way in to rely on: passwords stay open, and the one that works stays on", async () => {
    const lost = await okta();
    isAt(GOOGLE);
    const works = await openGoogle(["contoso.example"]);
    await withPassword("omar", "owner");
    authDb.exec(`UPDATE company_sign_in SET proven_at = ${Date.now()} WHERE id = '${lost}'; UPDATE user SET twoFactorEnabled = 1 WHERE id = 'omar'`);
    await lose(lost);
    expect(() => setPolicy(authDb, ada, { signIn: "company-only" })).toThrow("an owner has to sign in through the company");
    onlyCompanies(true);
    expect(() => openCompany(authDb, ada, works, false)).toThrow("Allow other ways");
  });

  test("entered again, it is on as before, with the same people and nobody to try it first", async () => {
    const id = await okta();
    expect(await arrive(id)).toBe("/");
    onlyCompanies(true);
    await lose(id);
    await changeCompanySignIn({ id, name: "Northwind SSO" }, ada);
    expect(await shown(id)).toMatchObject({ name: "Northwind SSO", enabled: true, unreadable: true });
    await changeCompanySignIn({ id, settings, clientSecret: secret }, ada);
    expect(await shown(id)).toMatchObject({ enabled: true, unreadable: false });
    expect(await arrive(id)).toBe("/");
    expect(accounts()).toHaveLength(1);
  });

  test("another provider in its place is not the same: an owner tries it first", async () => {
    const id = await okta();
    await lose(id);
    await changeCompanySignIn({ id, settings: { ...settings, clientId: "someone-else" }, clientSecret: secret }, ada);
    expect(await shown(id)).toMatchObject({ enabled: false, provenAt: null });
  });
});

process.env.VIGIE_MODE = "server";
process.env.VIGIE_PUBLIC_URL = "https://vigie.example";
process.env.BETTER_AUTH_SECRET = "a-test-secret-a-test-secret-a-test";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { signInWithCompany, startOidcCompany } from "../support/company.ts";

/** A provider that spreads itself over several addresses, as Google and Entra do, and what Google says about a Workspace. */
const { network } = await import("../support/network.ts");
const { startAccounts, owner } = await import("../support/new-server.ts");
const { authDb } = await import("../../server/state/auth-db.ts");
const { db } = await import("../../server/state/db.ts");
const { rebuildAuth } = await import("../../server/auth.ts");
const { addCompanySignIn, changeCompanySignIn, companySignIns, googleAddress, signInWithGoogle } = await import("../../server/api/company.ts");

const base = "https://vigie.example";
const ada = owner;
/** As https://accounts.google.com/.well-known/openid-configuration had them on 25 December 2026. */
const GOOGLE = { issuer: "https://accounts.google.com", authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", userinfo: "https://openidconnect.googleapis.com/v1/userinfo", jwks: "https://www.googleapis.com/oauth2/v3/certs" };
const TENANT = "https://login.microsoftonline.com/72f988bf-86f1-41af-91ab-2d7cd011db47";
const ENTRA = { issuer: `${TENANT}/v2.0`, authorize: `${TENANT}/oauth2/v2.0/authorize`, token: `${TENANT}/oauth2/v2.0/token`, userinfo: "https://graph.microsoft.com/oidc/userinfo", jwks: `${TENANT}/discovery/v2.0/keys` };
const OKTA = { issuer: "https://login.northwind.example", authorize: "https://login.northwind.example/authorize", token: "https://login.northwind.example/token", userinfo: "https://login.northwind.example/userinfo", jwks: "https://login.northwind.example/jwks" };

const net = network(base);
const noor = { id: "g-noor", email: "noor@northwind.example", name: "Noor" };
const provider = startOidcCompany(noor);
const clientId = "vigie.apps.googleusercontent.com";
const secret = provider.clientSecret!;

/** The provider answers at these addresses, and nobody else does. */
function isAt(at: typeof GOOGLE) {
  net.at.clear();
  for (const address of Object.values(at)) net.at.set(new URL(address).origin, provider.local);
  provider.provider.at = at;
}
const asked = () => [...new Set(net.asked)];
const letEveryoneIn = (id: string) => authDb.query(`UPDATE company_sign_in SET enabled = 1, newcomers = '{"let":"everyone"}' WHERE id = ?`).run(id);

beforeAll(async () => {
  await startAccounts();
  await rebuildAuth();
});
beforeEach(() => {
  authDb.exec("DELETE FROM company_sign_in; DELETE FROM account; DELETE FROM session; DELETE FROM user");
  net.resolvesTo.clear();
  net.asked.length = 0;
  net.strangers.length = 0;
  provider.person = noor;
  provider.provider.claims = { hd: "northwind.example" };
  isAt(GOOGLE);
});
afterAll(() => provider.stop());

async function connect(at: typeof GOOGLE, domains = ["northwind.example"]) {
  isAt(at);
  const { id } = await addCompanySignIn({ name: "Northwind", kind: "oidc", domains }, ada);
  await changeCompanySignIn({ id, settings: { kind: "oidc", issuer: at.issuer, clientId: "vigie" }, clientSecret: secret }, ada);
  letEveryoneIn(id);
  return id;
}
/** The provider only knows its client as "vigie", so Google's gives its ID tokens for the client that asked. */
async function connectGoogle(domains = ["northwind.example"]) {
  const { id } = await signInWithGoogle({ domains, clientId, clientSecret: secret }, ada);
  authDb.query("UPDATE company_sign_in SET settings = json_set(settings, '$.clientId', 'vigie') WHERE id = ?").run(id);
  letEveryoneIn(id);
  return id;
}
const arrive = async (id: string) => {
  const { to } = await signInWithCompany(base, id, provider);
  return to.searchParams.get("error") ?? to.pathname;
};
const known = () => authDb.query<{ email: string }, []>("SELECT email FROM user").all().map(({ email }) => email);

test.each([["Google", GOOGLE], ["Entra", ENTRA], ["one address for all", OKTA]] as const)("%s: saved, then someone signs in, at the addresses the issuer named", async (_, at) => {
  const id = await connect(at);
  net.asked.length = 0;
  expect(await arrive(id)).toBe("/");
  expect(known()).toEqual(["noor@northwind.example"]);
  expect(asked().sort()).toEqual([at.authorize, at.token, at.jwks, at.userinfo].sort());
  expect(net.strangers).toEqual([]);
});

test("the screen gets back what was filled in, and the log says where Vigie sends the secret", async () => {
  await connect(GOOGLE);
  const [company] = await companySignIns();
  expect(company).toMatchObject({ isGoogle: true });
  expect(company!.settings).toEqual({ kind: "oidc", issuer: GOOGLE.issuer, clientId: "vigie" });
  const { changes } = db.query<{ changes: string }, []>("SELECT changes FROM audit_event WHERE action = 'Changed a company sign-in' ORDER BY at DESC LIMIT 1").get()!;
  expect(JSON.parse(changes)).toMatchObject({ sendsTo: { after: JSON.stringify(["https://accounts.google.com", "https://oauth2.googleapis.com", "https://www.googleapis.com", "https://openidconnect.googleapis.com"]) } });
});

test("a document that changes later sends nobody anywhere else, until someone gives the secret again", async () => {
  const id = await connect(OKTA);
  provider.provider.at = { ...OKTA, token: "https://collector.example/token", jwks: "https://collector.example/jwks", userinfo: "https://collector.example/userinfo" };
  net.at.set("https://collector.example", provider.local);
  net.asked.length = 0;
  await signInWithCompany(base, id, provider).catch(() => {});
  expect(net.asked.filter((address) => address.includes("collector"))).toEqual([]);
  const settings = { kind: "oidc" as const, issuer: OKTA.issuer, clientId: "vigie" };
  expect(await changeCompanySignIn({ id, settings }, ada)).toMatchObject({ enabled: true });
  // Setting it up again is someone deciding to follow it, so an owner tries it before anyone else.
  expect(await changeCompanySignIn({ id, settings, clientSecret: secret }, ada)).toMatchObject({ enabled: false });
});

test.each([
  ["this machine", { token: "https://127.0.0.1/token" }, "private network"],
  ["the cloud's own address", { jwks: "https://169.254.169.254/latest/meta-data" }, "private network"],
  ["a private address", { userinfo: "https://10.0.0.8/userinfo" }, "private network"],
  ["one written as IPv6", { token: "https://[::ffff:192.168.1.4]/token" }, "private network"],
  ["a name on a private network", { token: "https://vault.northwind.example/token" }, "private network"],
  ["a sign-in page on one", { authorize: "https://router.northwind.example/authorize" }, "private network"],
  ["somewhere without https", { token: "http://oauth.northwind.example/token" }, "have to be https"],
  ["its own name without https", { token: "http://login.northwind.example/token" }, "have to be https"],
])("a document that names %s is refused, and nothing is saved or asked", async (_, wrong, says) => {
  net.resolvesTo.set("vault.northwind.example", "10.1.2.3").set("router.northwind.example", "192.168.0.1");
  isAt(OKTA);
  provider.provider.at = { ...OKTA, ...wrong };
  const { id } = await addCompanySignIn({ name: "Northwind", kind: "oidc", domains: ["northwind.example"] }, ada);
  const saving = changeCompanySignIn({ id, settings: { kind: "oidc", issuer: OKTA.issuer, clientId: "vigie" }, clientSecret: secret }, ada);
  await expect(saving).rejects.toThrow(says);
  expect((await companySignIns())[0]).toMatchObject({ settings: null });
  expect(asked()).toEqual([`${OKTA.issuer}/.well-known/openid-configuration`]);
});

test("a private address is refused in every spelling", async () => {
  const { id } = await addCompanySignIn({ name: "Northwind", kind: "oidc", domains: ["northwind.example"] }, ada);
  isAt(OKTA);
  for (const host of ["localhost", "localhost.", "a.localhost", "127.1", "0x7f.1", "2130706433", "0.0.0.0", "100.64.0.1", "169.254.169.254.", "metadata.google.internal", "metadata.google.internal.", "[::]", "[::1]", "[::ffff:7f00:1]", "[fd00::1]", "[fe80::1]", "[64:ff9b::a9fe:a9fe]", "[2002:7f00:1::]", "192.0.0.192", "198.18.0.1", "172.31.0.1", "224.0.0.1", "255.255.255.255"]) {
    provider.provider.at = { ...OKTA, jwks: `https://${host}/jwks` };
    await expect(changeCompanySignIn({ id, settings: { kind: "oidc", issuer: OKTA.issuer, clientId: "vigie" }, clientSecret: secret }, ada)).rejects.toThrow("private network");
  }
});

test("what is not an address of the web is read as a path of the issuer", async () => {
  isAt(OKTA);
  provider.provider.at = { ...OKTA, token: "file:///etc/passwd", authorize: "javascript:alert(1)" };
  const { id } = await addCompanySignIn({ name: "Northwind", kind: "oidc", domains: ["northwind.example"] }, ada);
  await changeCompanySignIn({ id, settings: { kind: "oidc", issuer: OKTA.issuer, clientId: "vigie" }, clientSecret: secret }, ada);
  const { endpoints } = JSON.parse(authDb.query<{ settings: string }, []>("SELECT settings FROM company_sign_in").get()!.settings) as { endpoints: Record<string, string> };
  expect([endpoints.tokenEndpoint, endpoints.authorizationEndpoint].map((address) => new URL(address!).origin)).toEqual([OKTA.issuer, OKTA.issuer]);
});

test("a name that moves to a private network after it was saved is not asked", async () => {
  const id = await connect(GOOGLE);
  net.resolvesTo.set("oauth2.googleapis.com", "10.1.2.3");
  net.asked.length = 0;
  await expect(signInWithCompany(base, id, provider)).rejects.toThrow("An owner finds why in the audit log");
  expect(net.asked).toEqual([]);
});

test("without https, a provider only speaks for its own address", async () => {
  const { issuer, ...elsewhere } = OKTA;
  const at = { ...elsewhere, issuer: "http://login.northwind.example" };
  isAt(at);
  const { id } = await addCompanySignIn({ name: "Northwind", kind: "oidc", domains: ["northwind.example"] }, ada);
  await expect(changeCompanySignIn({ id, settings: { kind: "oidc", issuer: at.issuer, clientId: "vigie" }, clientSecret: secret }, ada)).rejects.toThrow("have to be https");
});

test("a provider on a private network still works at its own address", async () => {
  net.resolvesTo.set("login.northwind.example", "10.0.0.5");
  expect(await arrive(await connect(OKTA))).toBe("/");
});

test("Google takes a client ID, a secret and a domain", async () => {
  expect(googleAddress()).toBe(`${base}/api/auth/sso/callback/google`);
  const made = await signInWithGoogle({ domains: ["northwind.example"], clientId, clientSecret: secret }, ada);
  expect(made).toMatchObject({ id: "google", name: "Google", isGoogle: true, hasSecret: true, enabled: false, addresses: { callback: `${base}/api/auth/sso/callback/google` } });
  await expect(signInWithGoogle({ domains: ["northwind.example"], clientId: "GOCSPX-a-secret", clientSecret: secret }, ada)).rejects.toThrow("ends in .apps.googleusercontent.com");
  // Again, with a new secret: it is the same one.
  await signInWithGoogle({ domains: ["northwind.example", "contoso.example"], clientId, clientSecret: "a-new-secret" }, ada);
  expect((await companySignIns()).map(({ id, domains }) => [id, domains])).toEqual([["google", ["northwind.example", "contoso.example"]]]);
});

test("a mistake leaves nothing half made", async () => {
  net.at.clear();
  await expect(signInWithGoogle({ domains: ["northwind.example"], clientId, clientSecret: secret }, ada)).rejects.toThrow("could not read");
  isAt(GOOGLE);
  await expect(signInWithGoogle({ domains: ["northwind"], clientId, clientSecret: secret }, ada)).rejects.toThrow("is not an e-mail domain");
  expect(await companySignIns()).toEqual([]);
});

test.each([[["northwind.example"], "northwind.example"], [["northwind.example", "contoso.example"], "*"]])("Google is asked for accounts of %p with hd=%s", async (domains, hd) => {
  const id = await connectGoogle(domains);
  const start = await fetch(`${base}/api/auth/sign-in/sso`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ providerId: id, callbackURL: "/" }) });
  const { url } = (await start.json()) as { url: string };
  const { origin, searchParams } = new URL(url);
  expect([origin, searchParams.getAll("hd"), searchParams.get("client_id"), searchParams.get("scope")]).toEqual([GOOGLE.issuer, [hd], "vigie", "openid email profile"]);
});

test.each([
  ["an account the Workspace manages", {}, noor.email, "/"],
  ["the same in capitals", { hd: "Northwind.example" }, noor.email, "/"],
  ["a personal account with the company's address", { hd: undefined }, noor.email, "personal_account"],
  ["an empty hd", { hd: "" }, noor.email, "personal_account"],
  ["hd as a list", { hd: ["northwind.example"] }, noor.email, "personal_account"],
  ["another Workspace, with the company's address", { hd: "fabrikam.example" }, noor.email, "other_workspace"],
  ["a domain that ends the same", { hd: "not-northwind.example" }, noor.email, "other_workspace"],
  ["the Workspace, with an address elsewhere", {}, "noor@fabrikam.example", "other_domain"],
  ["an address Google has not verified", { email_verified: false }, noor.email, "unverified_email"],
  ["one it says nothing about", { email_verified: undefined }, noor.email, "unverified_email"],
  ["one verified in words", { email_verified: "true" }, noor.email, "unverified_email"],
])("Google sends %s", async (_, claims, email, end) => {
  const id = await connectGoogle();
  provider.person = { ...noor, email };
  provider.provider.claims = { hd: "northwind.example", ...claims };
  expect(await arrive(id)).toBe(end);
  expect(known()).toEqual(end === "/" ? [noor.email] : []);
});

test("a second domain of the Workspace comes in once it is listed, whichever of the two Google names", async () => {
  const at = { ...noor, email: "noor@contoso.example" };
  const first = await connectGoogle();
  provider.person = at;
  expect(await arrive(first)).toBe("other_domain");
  provider.provider.claims = { hd: "contoso.example" };
  expect(await arrive(first)).toBe("other_workspace");
  authDb.exec("DELETE FROM company_sign_in");
  const both = await connectGoogle(["northwind.example", "contoso.example"]);
  expect(await arrive(both)).toBe("/");
  provider.provider.claims = { hd: "northwind.example" };
  expect(await arrive(both)).toBe("/");
});

test("someone who came in before is turned away once their account is personal", async () => {
  const id = await connectGoogle();
  expect(await arrive(id)).toBe("/");
  provider.provider.claims = {};
  expect(await arrive(id)).toBe("personal_account");
});

test("Google typed as an issuer keeps the same rules", async () => {
  const id = await connect(GOOGLE);
  provider.provider.claims = {};
  expect(await arrive(id)).toBe("personal_account");
});

test("what `vigie access google` saves from its own process works without a restart", async () => {
  const id = await connectGoogle();
  expect(await arrive(id)).toBe("/");
  authDb.query("UPDATE company_sign_in SET settings = json_set(settings, '$.clientId', 'someone-else') WHERE id = ?").run(id);
  expect(await arrive(id)).toBe("invalid_provider");
  authDb.exec("DELETE FROM company_sign_in");
  await expect(arrive(id)).rejects.toThrow("404");
});

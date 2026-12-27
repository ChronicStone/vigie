import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac, createSign, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FakeCompany, type Provider, signInWithCompany, startOidcCompany, startSamlCompany } from "../support/company.ts";
import { cookiesOf } from "../support/sign-in.ts";
import { freePort } from "./command.ts";

/** Mallory works at the company, and changes the answer they carry back so that it says Vic. */
const base = `http://127.0.0.1:${freePort()}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-forged-"));
let server: Bun.Subprocess<"ignore", "pipe", "inherit">;
/** What an answer makes Vigie ask on the network. */
const visits: string[] = [];
const elsewhere = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => { visits.push(request.url); return new Response("vic"); } });
const vic = { id: "vic", email: "vic@northwind.example", name: "Vic" };
const mallory = { id: "vic.mallory", email: "mallory@northwind.example", name: "Mallory" };
/** The same two at the other company. */
const olga = { id: "olga", email: "olga@northwind.example", name: "Olga" };
const oscar = { id: "oscar", email: "oscar@northwind.example", name: "Oscar" };
const provider: Provider = {};
const saml = startSamlCompany(vic);
const oidc = startOidcCompany(vic, provider);
const whoIs = async (cookie: string) => ((await (await fetch(`${base}/api/session`, { headers: { cookie } })).json()) as { actor: { name: string } | null }).actor?.name ?? null;

beforeAll(async () => {
  const env = { ...process.env, VIGIE_MODE: "server", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: new URL(base).port, VIGIE_PUBLIC_URL: base, VIGIE_TRUSTED_PROXIES: "127.0.0.1" };
  server = Bun.spawn(["bun", join(import.meta.dir, "../support/accounts-server.ts")], { env, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  await server.stdout.getReader().read();
  const made = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { "content-type": "application/json", origin: base, "x-vigie-setup-code": readFileSync(join(dataDir, "setup-code"), "utf8").trim() }, body: JSON.stringify({ name: "Ada", email: "ada@northwind.example", password: "a-long-password" }) });
  const ada = cookiesOf(made);
  const ask = async (name: string, data: unknown) => {
    const said = (await (await fetch(`${base}/ask`, { method: "POST", headers: { cookie: ada }, body: JSON.stringify({ name, data }) })).json()) as { refused?: string };
    if (said.refused) throw new Error(said.refused);
  };
  for (const [id, company] of [["saml", saml], ["oidc", oidc]] as const) {
    await ask("addCompanySignIn", { name: id, kind: id, domains: ["northwind.example"] });
    await ask("changeCompanySignIn", { id, settings: company.settings, clientSecret: company.clientSecret, newcomers: { let: "everyone", gift: null } });
    await ask("connectMyself", id);
    company.person = { id: "ada", email: "ada@northwind.example", name: "Ada" };
    await signInWithCompany(base, id, company, ada);
    await ask("openCompanySignIn", { id, open: true });
  }
}, 60_000);
afterAll(async () => {
  oidc.stop();
  void elsewhere.stop(true);
  server.kill();
  await server.exited;
  rmSync(dataDir, { recursive: true, force: true });
});

/** Who comes in with an answer, or null. Each one asks from an address of its own, so nobody waits for a turn. */
let addresses = 0;
async function carry(id: "saml" | "oidc", company: FakeCompany, person: typeof vic, forge?: (answer: string) => string) {
  Object.assign(company, { person, forge });
  const asked = await fetch(`${base}/api/auth/sign-in/sso`, { method: "POST", headers: { "content-type": "application/json", origin: base, "x-forwarded-for": `203.0.113.${addresses++ % 250}` }, body: JSON.stringify({ providerId: id, callbackURL: "/" }) });
  const { url } = (await asked.json()) as { url: string };
  return whoIs(cookiesOf(await company.visit(url, cookiesOf(asked))));
}

const BIT = "saml:Assertion";
/** An answer taken to pieces: around the statement, the statement, its signature, and the same one saying Vic without a signature. */
function pieces(answer: string) {
  const [start, end] = [answer.indexOf(`<${BIT} `), answer.lastIndexOf(`</${BIT}>`) + BIT.length + 3];
  const signed = answer.slice(start, end);
  const signature = signed.slice(signed.indexOf("<ds:Signature "), signed.indexOf("</ds:Signature>") + 15);
  const bare = signed.replace(signature, "");
  const forged = bare.replace(/ ID="[^"]+"/, ' ID="_forged"').replaceAll(mallory.id, vic.id).replaceAll(mallory.email, vic.email).replaceAll(">Mallory<", ">Vic<");
  return { before: answer.slice(0, start), after: answer.slice(end), signed, bare, signature, forged, id: / ID="([^"]+)"/.exec(signed)![1]!, inside: (text: string, more: string) => text.replace(`</${BIT}>`, `${more}</${BIT}>`), withSignature: (text: string, mark: string) => text.replace("</saml:Issuer>", `</saml:Issuer>${mark}`) };
}
type Pieces = ReturnType<typeof pieces>;
const inExtensions = (before: string, more: string) => before.replace("<samlp:Status>", `<samlp:Extensions>${more}</samlp:Extensions><samlp:Status>`);
const object = (signature: string, more: string) => signature.replace("</ds:Signature>", `<ds:Object>${more}</ds:Object></ds:Signature>`);
const subject = `<saml:Subject xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"><saml:NameID>vic</saml:NameID></saml:Subject>`;

const FORGED: [string, (p: Pieces) => string][] = [
  ["without the signature", ({ before, bare, after }) => before + bare + after],
  ["with a name changed under the signature", ({ before, signed, after }) => before + signed.replaceAll(mallory.id, vic.id).replaceAll(mallory.email, vic.email) + after],
  ["one that is not signed before the signed one", ({ before, forged, signed, after }) => before + forged + signed + after],
  ["and after it", ({ before, forged, signed, after }) => before + signed + forged + after],
  ["the signed one inside another", ({ before, forged, signed, inside, after }) => before + inside(forged, signed) + after],
  ["another inside the signed one", ({ before, forged, signed, inside, after }) => before + inside(signed, forged) + after],
  ["the signed one inside the signature of another", ({ before, forged, bare, signature, withSignature, after }) => before + withSignature(forged, object(signature, bare)) + after],
  ["the signed one among the extensions", ({ before, forged, signed, after }) => inExtensions(before, signed) + forged + after],
  ["its signature on another, itself among the extensions", ({ before, forged, bare, signature, withSignature, after }) => inExtensions(before, bare) + withSignature(forged, signature) + after],
  ["the signed one in the status", ({ before, forged, signed, after }) => before.replace("</samlp:Status>", `<samlp:StatusDetail>${signed}</samlp:StatusDetail></samlp:Status>`) + forged + after],
  ["the whole answer inside another", ({ before, forged, signed, after }) => inExtensions(before.replace(/ ID="[^"]+"/, ' ID="_outer"'), before + signed + after) + forged + after],
  ["two of the same name, the forged one first", ({ before, forged, signed, id, after }) => before + forged.replace("_forged", id) + signed + after],
  ["two of the same name, the forged one last", ({ before, forged, signed, id, after }) => before + signed + forged.replace("_forged", id) + after],
  ["somebody else named inside the signature", ({ before, signed, signature, after }) => before + signed.replace(signature, object(signature, subject)) + after],
  ["an entity for the name", ({ before, bare, forged, signature, withSignature, after }) => `<!DOCTYPE x [<!ENTITY who "vic">]>${before}${withSignature(forged.replace(">vic<", ">&who;<"), signature)}${after}${bare.slice(0, 0)}`],
  ["a name read from the network", ({ before, signed, after }) => `<!DOCTYPE x [<!ENTITY who SYSTEM "${elsewhere.url}">]>${before}${signed.replace(`>${mallory.id}<`, ">&who;<")}${after}`],
  ["for somebody who asked nothing", ({ before, signed, after }) => (before + signed + after).replaceAll(/ InResponseTo="[^"]+"/g, "")],
];

describe("SAML", () => {
  test("the people of the company come in", async () => {
    expect(await carry("saml", saml, vic)).toBe("Vic");
    expect(await carry("saml", saml, mallory)).toBe("Mallory");
  }, 60_000);

  test("no answer that somebody changed lets them in as another", async () => {
    const came: Record<string, string | null> = {};
    for (const [how, forge] of FORGED) came[how] = await carry("saml", saml, mallory, (answer) => forge(pieces(answer)));
    // What the signature leaves out of itself is not read either: they are who they are.
    expect(came).toEqual({ ...Object.fromEntries(FORGED.map(([how]) => [how, null])), "somebody else named inside the signature": "Mallory" });
    expect(visits).toEqual([]);
  }, 60_000);

  test("one that is signed, but for another service, another sign-in or another time, opens nothing", async () => {
    for (const about of [{ audience: "https://other.example" }, { acs: "https://other.example/acs" }, { request: "_another" }, { shift: -7200 }, { shift: 7200 }]) {
      saml.about = about;
      expect([about, await carry("saml", saml, vic)]).toEqual([about, null]);
    }
    saml.about = undefined;
    expect(await carry("saml", saml, vic)).toBe("Vic");
  }, 60_000);

  test("a remark in the middle of a name does not shorten it", async () => {
    // The signature holds: it is made of the text without remarks.
    expect(await carry("saml", saml, mallory, (answer) => answer.replace(">vic.mallory<", ">vic<!-- -->.mallory<"))).not.toBe("Vic");
  }, 60_000);

  test("an answer counts once, and one signed by somebody else never", async () => {
    let kept = "";
    await carry("saml", saml, vic, (answer) => (kept = answer));
    expect(await carry("saml", saml, mallory, () => kept)).toBeNull();
    expect(await carry("saml", startSamlCompany(vic), vic)).toBeNull();
  }, 60_000);

  test("one small answer cannot grow into a large one", async () => {
    const more = Array.from({ length: 12 }, (_, i) => `<!ENTITY a${i + 1} "${`&a${i};`.repeat(10)}">`).join("");
    const since = performance.now();
    expect(await carry("saml", saml, mallory, (answer) => `<!DOCTYPE x [<!ENTITY a0 "0123456789">${more}]>${answer.replace(">Mallory<", ">&a12;<")}`)).toBeNull();
    expect(performance.now() - since).toBeLessThan(15_000);
  }, 60_000);
});

describe("OpenID Connect", () => {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claimsOf = (token: string) => ({ ...(JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as object), sub: olga.id, email: olga.email });
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

  test("a token that the company did not sign for Vigie says nothing", async () => {
    expect(await carry("oidc", oidc, olga)).toBe("Olga");
    const forged: [string, (token: string) => string][] = [
      ["unsigned", (token) => `${part({ alg: "none", typ: "JWT" })}.${part(claimsOf(token))}.`],
      ["another key", (token) => { const text = `${part({ alg: "RS256", kid: "key-1" })}.${part(claimsOf(token))}`; return `${text}.${createSign("RSA-SHA256").update(text).sign(privateKey, "base64url")}`; }],
      ["the client secret as its key", (token) => { const text = `${part({ alg: "HS256", kid: "key-1" })}.${part(claimsOf(token))}`; return `${text}.${createHmac("sha256", oidc.clientSecret!).update(text).digest("base64url")}`; }],
      ["changed", (token) => { const [head, , signature] = token.split("."); return `${head}.${part(claimsOf(token))}.${signature}`; }],
    ];
    for (const [how, forge] of forged) expect([how, await carry("oidc", oidc, oscar, forge)]).toEqual([how, null]);
    const now = Math.floor(Date.now() / 1000);
    for (const claims of [{ aud: "another-app" }, { iss: "https://elsewhere.example" }, { exp: now - 3600, iat: now - 7200 }, { sub: undefined }]) {
      provider.claims = claims;
      expect([claims, await carry("oidc", oidc, olga)]).toEqual([claims, null]);
    }
    provider.claims = {};
  }, 60_000);

  test("the page of the profile speaks of the same person as the token", async () => {
    provider.profile = { sub: "somebody-else", email: olga.email };
    expect(await carry("oidc", oidc, oscar)).toBeNull();
    provider.profile = {};
  }, 60_000);
});

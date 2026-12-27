import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { cookiesOf, patiently } from "./sign-in.ts";

/** A company's own sign-in, which lets in whoever `person` is at that moment. */
export type Employee = { id: string; email: string; name: string };
export type FakeCompany = {
  person: Employee;
  /** What to give Vigie. */
  settings: { kind: "oidc"; issuer: string; clientId: string } | { kind: "saml"; metadata: string; emailField: string; nameField: string };
  clientSecret?: string;
  /** What someone's browser does between leaving Vigie and coming back. */
  visit: (url: string, cookie: string) => Promise<Response>;
  /** What the person changes in the answer they carry back. */
  forge?: (answer: string) => string;
  /** What a SAML statement is signed with in place of what Vigie asked. `shift`: when it was made, in seconds from now. */
  about?: { request?: string; acs?: string; audience?: string; shift?: number };
  stop: () => void;
};

const base64url = (value: unknown) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

/** Where a provider says it is, one address for each thing it does. */
type Addresses = Record<"issuer" | "authorize" | "token" | "userinfo" | "jwks", string>;
/** `at`: how the provider names itself, when that is not where it listens. `claims`: what its ID token says beside who it is. `profile`: the same for its profile page. */
export type Provider = { at?: Addresses; claims?: Record<string, unknown>; profile?: Record<string, unknown> };

/** OpenID Connect: a code, then a signed ID token that repeats the nonce. */
export function startOidcCompany(person: Employee, provider: Provider = {}): FakeCompany & { provider: Provider; /** Where it listens. */ local: string } {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const clientSecret = "northwind-client-secret";
  const asked = new Map<string, { nonce: string | null; challenge: string | null }>();
  const company = { person } as FakeCompany;
  const signed = (claims: object) => {
    const body = `${base64url({ alg: "RS256", kid: "key-1", typ: "JWT" })}.${base64url(claims)}`;
    return `${body}.${createSign("RSA-SHA256").update(body).sign(privateKey, "base64url")}`;
  };
  async function token(request: Request) {
    const form = new URLSearchParams(await request.text());
    const [client, secret] = request.headers.has("authorization") ? atob(request.headers.get("authorization")!.slice(6)).split(":").map(decodeURIComponent) : [form.get("client_id"), form.get("client_secret")];
    const known = asked.get(form.get("code") ?? "");
    const verifier = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
    if (client !== "vigie" || secret !== clientSecret || !known || (known.challenge && known.challenge !== verifier)) return Response.json({ error: "invalid_grant" }, { status: 400 });
    asked.delete(form.get("code")!);
    const now = Math.floor(Date.now() / 1000);
    const { id, email, name } = company.person;
    const said = signed({ iss: names().issuer, aud: "vigie", sub: id, email, email_verified: true, name, iat: now, exp: now + 300, ...(known.nonce && { nonce: known.nonce }), ...provider.claims });
    return Response.json({ access_token: "an-access-token", token_type: "Bearer", expires_in: 3600, id_token: company.forge?.(said) ?? said });
  }
  const server: ReturnType<typeof Bun.serve> = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname.endsWith("/.well-known/openid-configuration")) return Response.json({ issuer: names().issuer, authorization_endpoint: names().authorize, token_endpoint: names().token, userinfo_endpoint: names().userinfo, jwks_uri: names().jwks, response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"], token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"], code_challenge_methods_supported: ["S256"] });
      const isAt = (address: string) => pathname === new URL(address).pathname;
      if (isAt(names().jwks)) return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "key-1", alg: "RS256", use: "sig" }] });
      if (isAt(names().token)) return token(request);
      if (isAt(names().userinfo)) return Response.json({ sub: company.person.id, email: company.person.email, email_verified: true, name: company.person.name, ...provider.profile });
      const code = crypto.randomUUID();
      asked.set(code, { nonce: searchParams.get("nonce"), challenge: searchParams.get("code_challenge") });
      return Response.redirect(`${searchParams.get("redirect_uri")}?${new URLSearchParams({ code, state: searchParams.get("state")! })}`, 302);
    },
  });
  const local = `http://127.0.0.1:${server.port}`;
  const names = (): Addresses => provider.at ?? { issuer: local, authorize: `${local}/authorize`, token: `${local}/token`, userinfo: `${local}/userinfo`, jwks: `${local}/jwks` };
  return Object.assign(company, {
    provider,
    local,
    settings: { kind: "oidc", issuer: names().issuer, clientId: "vigie" },
    clientSecret,
    visit: async (url: string, cookie: string) => fetch((await fetch(url, { redirect: "manual" })).headers.get("location")!, { redirect: "manual", headers: { cookie } }),
    stop: () => void server.stop(true),
  } satisfies Omit<FakeCompany, "person"> & { provider: Provider; local: string });
}

/** A certificate only openssl makes without another package. */
function certificate() {
  const folder = mkdtempSync(join(tmpdir(), "vigie-certificate-"));
  try {
    const made = Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-subj", "/CN=Northwind sign-in", "-keyout", "key.pem", "-out", "certificate.pem"], { cwd: folder, stderr: "pipe" });
    if (!made.success) throw new Error(made.stderr.toString());
    return { key: readFileSync(join(folder, "key.pem"), "utf8"), text: readFileSync(join(folder, "certificate.pem"), "utf8").replace(/-----[^-]+-----|\s/g, "") };
  } finally {
    rmSync(folder, { recursive: true });
  }
}

const DSIG = "http://www.w3.org/2000/09/xmldsig#";
const EXCLUSIVE = "http://www.w3.org/2001/10/xml-exc-c14n#";
const EMAIL = "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress";

/**
 * SAML: a signed statement the browser posts back. The XML is written in its canonical form (attributes in order, no
 * short tags), so what is signed is the text itself. `says`: attributes beside who it is.
 */
export function startSamlCompany(person: Employee, says: Record<string, string> = {}): FakeCompany {
  const { key, text } = certificate();
  const entity = "https://login.contoso.example/saml";
  const signInAt = "https://login.contoso.example/saml/sign-in";
  const company = { person } as FakeCompany;

  function statement({ request, acs, audience, shift = 0 }: Record<"request" | "acs" | "audience", string> & { shift?: number }) {
    const at = (seconds: number) => new Date(Date.now() + (seconds + shift) * 1000).toISOString();
    const id = `_${crypto.randomUUID()}`;
    const { id: nameId, email, name } = company.person;
    const attribute = (field: string, value: string) => `<saml:Attribute Name="${field}"><saml:AttributeValue>${value}</saml:AttributeValue></saml:Attribute>`;
    const opening = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${id}" IssueInstant="${at(0)}" Version="2.0"><saml:Issuer>${entity}</saml:Issuer>`;
    const rest =
      `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">${nameId}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData InResponseTo="${request}" NotOnOrAfter="${at(300)}" Recipient="${acs}"></saml:SubjectConfirmationData></saml:SubjectConfirmation></saml:Subject>` +
      `<saml:Conditions NotBefore="${at(-60)}" NotOnOrAfter="${at(300)}"><saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
      `<saml:AuthnStatement AuthnInstant="${at(0)}" SessionIndex="${id}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>` +
      `<saml:AttributeStatement>${attribute(EMAIL, email)}${attribute("name", name)}${Object.entries(says).map(([field, value]) => attribute(field, value)).join("")}</saml:AttributeStatement></saml:Assertion>`;
    const digest = createHash("sha256").update(opening + rest).digest("base64");
    const algorithm = (tag: string, name: string) => `<ds:${tag} Algorithm="${name}"></ds:${tag}>`;
    const info = `<ds:SignedInfo xmlns:ds="${DSIG}">${algorithm("CanonicalizationMethod", EXCLUSIVE)}${algorithm("SignatureMethod", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256")}<ds:Reference URI="#${id}"><ds:Transforms>${algorithm("Transform", `${DSIG}enveloped-signature`)}${algorithm("Transform", EXCLUSIVE)}</ds:Transforms>${algorithm("DigestMethod", "http://www.w3.org/2001/04/xmlenc#sha256")}<ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo>`;
    const signature = `<ds:Signature xmlns:ds="${DSIG}">${info.replace(` xmlns:ds="${DSIG}"`, "")}<ds:SignatureValue>${createSign("RSA-SHA256").update(info).sign(key, "base64")}</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${text}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature>`;
    return `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" Destination="${acs}" ID="_${crypto.randomUUID()}" InResponseTo="${request}" IssueInstant="${at(0)}" Version="2.0"><saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">${entity}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"></samlp:StatusCode></samlp:Status>${opening}${signature}${rest}</samlp:Response>`;
  }

  return Object.assign(company, {
    settings: {
      kind: "saml",
      emailField: EMAIL,
      nameField: "name",
      metadata: `<?xml version="1.0"?><md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entity}"><md:IDPSSODescriptor WantAuthnRequestsSigned="false" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><md:KeyDescriptor use="signing"><ds:KeyInfo xmlns:ds="${DSIG}"><ds:X509Data><ds:X509Certificate>${text}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${signInAt}"/></md:IDPSSODescriptor></md:EntityDescriptor>`,
    },
    // A post from another site carries none of Vigie's cookies.
    async visit(url: string) {
      const { origin, pathname, searchParams } = new URL(url);
      if (origin + pathname !== signInAt) throw new Error(`Sent to ${origin}${pathname}`);
      const request = inflateRawSync(Buffer.from(searchParams.get("SAMLRequest")!, "base64")).toString();
      const field = (pattern: RegExp) => request.match(pattern)?.[1] ?? "";
      const acs = field(/AssertionConsumerServiceURL="([^"]+)"/);
      const answer = statement({ request: field(/\bID="([^"]+)"/), acs, audience: field(/<(?:\w+:)?Issuer[^>]*>([^<]+)</).replaceAll("&amp;", "&").replaceAll("&", "&amp;"), ...company.about });
      return fetch(acs, { method: "POST", redirect: "manual", headers: { origin }, body: new URLSearchParams({ SAMLResponse: Buffer.from(company.forge?.(answer) ?? answer).toString("base64"), RelayState: searchParams.get("RelayState") ?? "" }) });
    },
    stop: () => {},
  } satisfies Omit<FakeCompany, "person">);
}

type Arrived = { cookie: string; to: URL };
/** Goes through "Continue with <company>" as a browser does. `cookie`: who is signed in already. `page`: where they come back to. */
export async function signInWithCompany(base: string, id: string, company: FakeCompany, cookie = "", page?: string): Promise<Arrived> {
  const start = await patiently(() => fetch(`${base}/api/auth/sign-in/sso`, { method: "POST", headers: { "content-type": "application/json", origin: base, cookie }, body: JSON.stringify({ providerId: id, callbackURL: page ?? "/", errorCallbackURL: page ?? "/login" }) }));
  if (!start.ok) throw new Error(`${start.status} ${await start.text()}`);
  const { url } = (await start.json()) as { url: string };
  const back = await company.visit(url, [cookie, cookiesOf(start)].filter(Boolean).join("; "));
  if (back.status !== 302) throw new Error(`${back.status} ${await back.text()}`);
  return { cookie: cookiesOf(back), to: new URL(back.headers.get("location")!, base) };
}

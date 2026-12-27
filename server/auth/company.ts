import { AsyncLocalStorage } from "node:async_hooks";
import { X509Certificate } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isPublicRoutableHost } from "@better-auth/core/utils/host";
import { type BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware, APIError } from "better-auth/api";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { companies, type Company, decide, endTry, type Endpoints, isGoogle, noteSecret, type Oidc, type Saml, type Settings } from "../access/company.ts";
import { config } from "../config.ts";
import { checkAddressLive } from "../lib/checked-url.ts";
import { HttpError } from "../lib/http-error.ts";
import { pathOf } from "../lib/path-of.ts";
import { authDb } from "../state/auth-db.ts";
import { serverSecret } from "./secret.ts";

/** The library reads OIDC and SAML. It is large, so a server without a company sign-in never loads it. */
const library = () => import("@better-auth/sso");
type Provider = NonNullable<NonNullable<Parameters<Awaited<ReturnType<typeof library>>["sso"]>[0]>["defaultSSO"]>[number];

const AUTH = `${new URL(config.publicUrl).origin}/api/auth`;
/** What the company's side asks for. */
export const addressesFor = ({ id, kind }: Pick<Company, "id" | "kind">) =>
  kind === "oidc" ? { callback: `${AUTH}/sso/callback/${id}` } : { callback: `${AUTH}/sso/saml2/sp/acs/${id}`, entity: `${AUTH}/sso/saml2/sp/metadata?providerId=${id}`, metadata: `${AUTH}/sso/saml2/sp/metadata?providerId=${id}` };

/** It fails for a secret that was sealed with another one of this server. */
export const opened = async (secret: string) => symmetricDecrypt({ key: serverSecret(), data: secret });
/** The same secret again stays as it was written: encrypting it twice gives two texts, and that would look like a change. */
export async function sealed(secret: string, known: string | null = null) {
  if (known && (await opened(known).catch(() => null)) === secret) return known;
  return symmetricEncrypt({ key: serverSecret(), data: secret });
}

/** Which kept secrets this server can open. One it cannot, because its own secret changed or the file was damaged, turns off that sign-in alone. */
export async function lookAtSecrets() {
  await Promise.all(companies(authDb).map(async ({ secret }) => secret && noteSecret(secret, await opened(secret).then(() => true, () => false))));
}

const discoveryOf = (issuer: string) => `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`;
/** Google then only offers accounts of this Workspace. With several domains it offers those of any, and `decide` checks. */
function askingFor(domains: readonly string[], address: string) {
  const asking = new URL(address);
  asking.searchParams.set("hd", domains.length === 1 ? domains[0]! : "*");
  return asking.href;
}
/** With its endpoints here, the library does not ask the provider for them again. Without them, saved before Vigie kept them, it does. */
const oidcConfig = (settings: Oidc, domains: readonly string[], clientSecret: string) => ({
  ...settings.endpoints,
  ...(settings.endpoints && isGoogle(settings) && { authorizationEndpoint: askingFor(domains, settings.endpoints.authorizationEndpoint) }),
  issuer: settings.issuer,
  discoveryEndpoint: discoveryOf(settings.issuer),
  clientId: settings.clientId,
  clientSecret,
  pkce: true,
  scopes: ["openid", "email", "profile"],
  ...(settings.emailField && { mapping: { email: settings.emailField } }),
});

const samlConfig = (id: string, { metadata, emailField, nameField }: Saml): NonNullable<Provider["samlConfig"]> => ({
  issuer: addressesFor({ id, kind: "saml" }).entity!,
  // Read from the metadata.
  entryPoint: "",
  idpMetadata: { metadata },
  wantAssertionsSigned: true,
  mapping: { ...(emailField && { email: emailField }), ...(nameField && { name: nameField }) },
});

async function providerFor(company: Company): Promise<Provider[]> {
  const { id, settings, secret, domains } = company;
  if (!settings) return [];
  const shared = { providerId: id, domain: domains.join(",") };
  if (settings.kind === "saml") return [{ ...shared, samlConfig: samlConfig(id, settings) }];
  return [{ ...shared, oidcConfig: oidcConfig(settings, domains, secret ? await opened(secret) : "") }];
}

type Arrival = Parameters<NonNullable<NonNullable<Parameters<Awaited<ReturnType<typeof library>>["sso"]>[0]>["resolveUser"]>>[0];
/**
 * Everything the provider said about whether the address is theirs. With OIDC the address comes from its profile page, and
 * either that page or the signed token may hold the warning. SAML has no field for it: Auth0 and Keycloak can send one.
 */
const saidOfAddress = (arrival: Arrival): unknown[] =>
  arrival.protocol === "oidc"
    ? [arrival.verifiedIdTokenClaims.email_verified, arrival.providerClaims.email_verified]
    : Object.entries(arrival.providerAttributes).filter(([name]) => /(^|[/:.])email_?verified$/i.test(name)).flatMap(([, value]) => value);

/** The way back from a company, and nothing else: the library's own addresses to add or change one do not exist here. */
export async function companySignIn(): Promise<BetterAuthPlugin[]> {
  await lookAtSecrets();
  const known = companies(authDb).filter(({ settings, unreadable }) => settings && !unreadable);
  if (!known.length) return [];
  const { sso } = await library();
  const plugin = sso({
    defaultSSO: (await Promise.all(known.map(providerFor))).flat(),
    // Only answers to a sign-in that started here, once, signed with today's algorithms, and still fresh.
    saml: { allowIdpInitiated: false, requireTimestamps: true, algorithms: { onDeprecated: "reject" } },
    resolveUser: (arrival) => {
      const coming = arriving.getStore();
      if (coming) coming.as = arrival.providerUser.email;
      const company = companies(authDb).find(({ id }) => id === arrival.providerId);
      return company ? decide(authDb, company, { account: arrival.accountKey.accountId, email: arrival.providerUser.email, verified: saidOfAddress(arrival), ...(arrival.protocol === "oidc" && { claims: arrival.verifiedIdTokenClaims }) }) : { action: "reject", code: "unknown_company" };
    },
  });
  // Its own table of companies stays out of the database: `company_sign_in` is the only list.
  const { schema: _, endpoints, ...rest } = plugin;
  const { signInSSO, callbackSSO, acsEndpoint, spMetadata } = endpoints;
  const byId = new Map(known.map((company) => [company.id, company]));
  const onlyKnown = createAuthMiddleware(async (ctx) => {
    const asked: unknown = ctx.body?.providerId ?? ctx.query?.providerId ?? ctx.params?.providerId;
    const company = typeof asked === "string" ? byId.get(asked) : undefined;
    if (!company) throw new APIError("NOT_FOUND", { message: "This company sign-in does not exist." });
    // A provider's own address is trusted below, so that Vigie may ask it. Nobody is sent there once they are signed in.
    const { callbackURL, errorCallbackURL, newUserCallbackURL } = (ctx.body ?? {}) as Record<string, unknown>;
    for (const page of [callbackURL, errorCallbackURL, newUserCallbackURL]) if (page !== undefined && !isOurs(page)) throw new APIError("FORBIDDEN", { message: "Vigie only sends people back to its own pages." });
    // Better Auth skips checks for origins in `companyOrigins` (owner-saved issuers). Re-check metadata on the issuer itself so a DNS rebind to IMDS is still blocked, while letting Better Auth handle and log private cross-origin endpoints.
    if (company.settings?.kind === "oidc" && company.allowPrivate) {
      try {
        await checkAddressLive(company.settings.issuer, { allowPrivate: true });
      } catch (error) {
        throw new APIError("BAD_REQUEST", { code: "invalid_provider", message: error instanceof HttpError ? error.text : FOR_AN_OWNER });
      }
    }
  });
  return [{ ...rest, endpoints: { signInSSO, callbackSSO, acsEndpoint, spMetadata }, hooks: { before: [{ matcher: ({ path }) => path === "/sign-in/sso" || (path?.startsWith("/sso/") ?? false), handler: onlyKnown }] } }];
}

/** Whom the company has just sent, while this request is answered. It is said nowhere else than in what a try gave. */
const arriving = new AsyncLocalStorage<{ as?: string }>();
/** In the address a try from Settings comes back to. */
const TRY = "try";
/**
 * The way back from a company. For a try from Settings, what came of it is kept for whoever sets it up, and the address
 * only says which page to open.
 */
export async function comingBack(request: Request, answer: () => Promise<Response>): Promise<Response> {
  const company = /^\/api\/auth\/sso\/(?:callback|saml2\/sp\/acs)\/([^/]+)$/.exec(new URL(request.url).pathname)?.[1];
  if (!company) return answer();
  const coming: { as?: string } = {};
  const response = await arriving.run(coming, answer);
  const to = response.headers.get("location");
  const page = to && isOurs(to) ? new URL(to, AUTH) : null;
  const id = page?.searchParams.get(TRY);
  if (!page || !id) return response;
  const [code, why] = ["error", "error_description"].map((name) => page.searchParams.get(name)?.slice(0, 300) ?? null) as [string | null, string | null];
  endTry(authDb, company, id, { code, why, cameAs: coming.as?.slice(0, 320) ?? null });
  for (const name of [TRY, "error", "error_description"]) page.searchParams.delete(name);
  const headers = new Headers(response.headers);
  headers.set("location", pathOf(page));
  return new Response(null, { status: response.status, headers });
}

/** Only an address of this server whose path cannot be read as another host. */
export function isOurs(page: unknown) {
  if (typeof page !== "string" || !URL.canParse(page, AUTH)) return false;
  const url = new URL(page, AUTH);
  return url.origin === new URL(AUTH).origin && pathOf(url) === url.pathname + url.search + url.hash;
}

/** What the library says when Vigie and a provider do not understand each other. It names addresses, private ones too. */
const isAboutProvider = (code: unknown) => typeof code === "string" && /^(discovery_\w+|invalid_provider|oidc_endpoint_redirect|issuer_mismatch|unsupported_token_auth_method)$/.test(code);
const FOR_AN_OWNER = "Vigie could not finish this sign-in. An owner finds why in the audit log.";
/** The same answer without the reason, or null when it holds nothing to hide. */
export async function withoutReason(response: Response): Promise<Response | null> {
  const to = response.headers.get("location");
  if (to) {
    const page = URL.canParse(to, AUTH) ? new URL(to, AUTH) : null;
    if (!page?.searchParams.has("error_description") || !isAboutProvider(page.searchParams.get("error"))) return null;
    page.searchParams.set("error_description", FOR_AN_OWNER);
    const headers = new Headers(response.headers);
    headers.set("location", to.startsWith("/") ? pathOf(page) : page.href);
    return new Response(null, { status: response.status, headers });
  }
  if (response.status < 400) return null;
  const { code } = ((await response.clone().json().catch(() => null)) ?? {}) as { code?: unknown };
  return isAboutProvider(code) ? Response.json({ code: "invalid_provider", message: FOR_AN_OWNER }, { status: response.status }) : null;
}

export const isCompanyPath = (pathname: string) => /^\/api\/auth\/(sso\/|sign-in\/sso$)/.test(pathname);
/**
 * Where companies keep their sign-in, often on a private network. Whoever sets one up chose to trust that one address. What
 * is trusted here may be on a private network, so the addresses a provider names elsewhere are never added.
 */
export const companyOrigins = (request: Request | undefined) => {
  if (!request || !isCompanyPath(new URL(request.url).pathname)) return [];
  return companies(authDb).flatMap(({ settings, allowPrivate }) => (settings?.kind === "oidc" && allowPrivate ? [new URL(settings.issuer).origin] : []));
};

/** What the company published about itself, read before anything is saved, so a mistake shows at once. Returns what to save. */
export async function checkSettings(settings: Settings, { allowPrivate = false }: { allowPrivate?: boolean } = {}): Promise<Settings> {
  if (settings.kind === "oidc") return { ...settings, endpoints: await endpointsOf(settings, allowPrivate) };
  await describeSaml(settings);
  return settings;
}

const isPrivate = async (host: string) => !isPublicRoutableHost(host) || (await lookup(host, { all: true }).catch(() => [])).some(({ address }) => !isPublicRoutableHost(address));

/**
 * A provider may spread itself over several addresses: Google's are on four. Its own document says which, and only counts
 * for others when it came over https. Vigie sends its secret there, so they are https too, and never on a private network:
 * a document could otherwise make this server call one that only it can reach.
 */
async function mustBeSafe(issuer: string, endpoints: Endpoints) {
  const { origin, protocol } = new URL(issuer);
  const { authorizationEndpoint, tokenEndpoint, jwksEndpoint, userInfoEndpoint } = endpoints;
  for (const address of [authorizationEndpoint, tokenEndpoint, jwksEndpoint, userInfoEndpoint]) {
    const named = address ? new URL(address) : null;
    if (!named || named.origin === origin) continue;
    if (protocol !== "https:" || named.protocol !== "https:") throw new HttpError(400, `${origin} sends Vigie to ${named.origin}. Both have to be https.`);
    if (await isPrivate(named.hostname)) throw new HttpError(400, `${origin} sends Vigie to ${named.origin}, which is on a private network. Only the issuer itself may be on one.`);
  }
}

async function endpointsOf({ issuer }: Oidc, allowPrivate: boolean): Promise<Endpoints> {
  if (!URL.canParse(issuer) || !/^https?:$/.test(new URL(issuer).protocol)) throw new HttpError(400, "The issuer is an address, such as https://login.northwind.com.");
  await checkAddressLive(issuer, { allowPrivate });
  const { discoverOIDCConfig } = await library();
  // It only fetches the document, from the issuer. The addresses in it are checked below.
  const found = await discoverOIDCConfig({ issuer, discoveryEndpoint: discoveryOf(issuer), isTrustedOrigin: () => true }).catch((error: Error) => {
    throw new HttpError(400, `Vigie could not read ${discoveryOf(issuer)}: ${error.message}`);
  });
  const { authorizationEndpoint, tokenEndpoint, jwksEndpoint, userInfoEndpoint, tokenEndpointAuthentication } = found;
  const endpoints = { authorizationEndpoint, tokenEndpoint, jwksEndpoint, ...(userInfoEndpoint && { userInfoEndpoint }), ...(tokenEndpointAuthentication && { tokenEndpointAuthentication }) };
  await mustBeSafe(issuer, endpoints);
  return endpoints;
}

const CERTIFICATE = /<(?:[\w-]+:)?X509Certificate>([^<]+)</g;
export type Certificate = { subject: string; expires: number };

/** The company's certificates are in its metadata. Nobody can sign in with them once they have expired. */
export async function describeSaml({ metadata }: Saml) {
  if (/<!(DOCTYPE|ENTITY)/i.test(metadata)) throw new HttpError(400, "This metadata holds a document type, which SAML does not use.");
  const { deriveSAMLIdentityProviderEntityID } = await library();
  const entity = metadata.includes("IDPSSODescriptor") && deriveSAMLIdentityProviderEntityID(samlConfig("check", { kind: "saml", metadata }));
  if (!entity) throw new HttpError(400, "This is not the metadata of an identity provider. It is an XML file that starts with EntityDescriptor.");
  const certificates = [...metadata.matchAll(CERTIFICATE)].map(([, text]): Certificate => {
    try {
      const { subject, validToDate } = new X509Certificate(Buffer.from(text!.replace(/\s+/g, ""), "base64"));
      return { subject, expires: validToDate.getTime() };
    } catch {
      throw new HttpError(400, "A certificate in this metadata cannot be read.");
    }
  });
  if (!certificates.length) throw new HttpError(400, "This metadata has no certificate, so nothing it signs could be checked.");
  const signInAt = metadata.match(/<(?:[\w-]+:)?SingleSignOnService\b[^>]*HTTP-Redirect[^>]*>/)?.[0].match(/\bLocation="([^"]+)"/)?.[1];
  if (!signInAt) throw new HttpError(400, "This metadata has no address to sign in at with a redirect.");
  return { entity, signInAt, certificates };
}

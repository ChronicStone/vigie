import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { twoFactor } from "better-auth/plugins/two-factor";
import { getMigrations } from "better-auth/db/migration";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { knowCommandLine } from "./auth/command-line.ts";
import { COMMAND_LINE } from "./auth/command-line-name.ts";
import { comingBack, companyOrigins, companySignIn, isCompanyPath, withoutReason } from "./auth/company.ts";
import { isEntrance } from "./auth/entrances.ts";
import { agentsSignIn, agentSignIn, holderOf } from "./auth/oauth.ts";
import { openAppToken, sealAppToken } from "./lib/seal.ts";
import { forgetLostSigningKeys } from "./api/kept-secrets.ts";
import { choseNewPassword, Guesses, guessLimit } from "./auth/guesses.ts";
import { passwords } from "./auth/passwords.ts";
import { serverSecret } from "./auth/secret.ts";
import { endPasswordLinks, recordNewPassword, signInLog } from "./auth/sign-ins.ts";
import { config } from "./config.ts";
import { isAgentKey } from "./triggers/sessions.ts";
import { accessOfAgent } from "./access/agents.ts";
import { can, localAccess } from "./access/can.ts";
import { companies, isUnverified, welcomeGift } from "./access/company.ts";
import { type Arrival, hasOwner as ownerExists, invitationFor, isDisabled, mustOutrank, welcome, whoToAsk } from "./access/people.ts";
import { mayComeThrough, twoFactorBy, twoFactorOf } from "./access/policy.ts";
import { addEnvironments, nameFirstProject } from "./access/projects.ts";
import { type Through } from "./access/sessions.ts";
import { accessOfPerson, DEFAULT_PROJECT, policyOf } from "./access/store.ts";
import { type Doer } from "./access/types.ts";
import { upgradeAccess } from "./access/upgrade.ts";
import { describeV1 } from "./access/v1.ts";
import { canSendMail, sendMail } from "./lib/mail.ts";
import { environmentsSeen } from "./schema.ts";
import { authDb } from "./state/auth-db.ts";
import { db } from "./state/db.ts";
import { kindOf, tokenOf, type TokenKind } from "./state/tokens.ts";
import { signedIn } from "./api/caller.ts";
import type { Actor } from "./api/http.ts";

export { authDb };

const CODE_FILE = join(config.dataDir, "setup-code");
/** Once there is an owner the code opens nothing. A file that stays makes the installer offer it again. */
export const forgetSetupCode = () => rmSync(CODE_FILE, { force: true });

/** Whoever opens a fresh server first must not become its owner: the first sign-up needs this code, printed in the server's logs. */
export function setupCode() {
  if (existsSync(CODE_FILE)) return readFileSync(CODE_FILE, "utf8").trim();
  const code = Buffer.from(crypto.getRandomValues(new Uint8Array(9))).toString("base64url");
  writeFileSync(CODE_FILE, code, { mode: 0o600 });
  return code;
}

const PROVIDER_ANSWERS = 5000;
/**
 * The library asks the provider who it is as it starts, without a limit: one that takes the connection and never answers
 * would stop Vigie, and every way to sign in. Left for later, it is asked again when someone signs in with it.
 */
function appSignIn(issuer: string) {
  const app = { providerId: "app", discoveryUrl: `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`, clientId: config.auth.oidcClientId, clientSecret: config.auth.oidcClientSecret, scopes: ["openid", "profile", "email"], mapProfileToUser: checkNewcomer };
  const plugin = genericOAuth({ config: [app] });
  const init: typeof plugin.init = (ctx) => Promise.race([plugin.init(ctx), Bun.sleep(PROVIDER_ANSWERS).then(() => ({ context: { socialProviders: ctx.socialProviders, genericOAuthPendingDiscovery: new Map([[app.providerId, app]]) } }))]);
  return { ...plugin, init };
}
/** Anyone may be able to register in the app, with the address of someone invited here. Whoever came before is known by their id. */
function checkNewcomer({ sub, id, email_verified: said }: Record<string, unknown>) {
  const isKnown = () => authDb.query("SELECT 1 FROM account WHERE providerId = 'app' AND accountId = ?").get(String(sub ?? id)) !== null;
  if (isUnverified(said) && !isKnown()) throw new APIError("FOUND", undefined, { location: toLogin("unverified_email", "Your e-mail address is not verified in the app you came from. Verify it there, then sign in again.") });
  return {};
}
const oidc = config.auth.oidcIssuer ? [appSignIn(config.auth.oidcIssuer)] : [];

/** Where the request comes from, written by `handleApp` and never taken from the visitor. */
export const ADDRESS_HEADER = "x-vigie-address";

const LOGIN = `${config.publicUrl}/login`;
const toLogin = (error: string, why: string) => `${LOGIN}?${new URLSearchParams({ error, error_description: why })}`;
const COMPANY_ONLY = { code: "COMPANY_ONLY", message: "Everyone here signs in with their company." };

/** What our page says of a sign-in with the app. The library takes more: a token of the app, past the nonce of a sign-in begun here, other rights to ask for, and anything to keep. */
const ASKS_THE_APP = new Set(["provider", "callbackURL", "errorCallbackURL"]);
function onlyOurWays({ path, body }: { path?: string; body?: Record<string, unknown> }) {
  if (path === "/sign-in/social" && Object.keys(body ?? {}).some((name) => !ASKS_THE_APP.has(name))) throw new APIError("BAD_REQUEST", { message: "Sign in on the page of the app." });
  // A cookie in place of the code.
  if (path?.startsWith("/two-factor/verify-") && body?.trustDevice) throw new APIError("BAD_REQUEST", { message: "Vigie asks for a code at every sign-in." });
}

/** The codes of two-factor people came in with, and when. One is right for a minute and a half, and somebody who saw it typed has that long. */
const codesUsed = new Map<string, number>();
const CODE_LIVES = 2 * 60_000;
/** Turning two-factor on is not coming in, so the same code may do both. */
function useCode(user: string, ctx: Asked) {
  if (ctx?.path !== "/two-factor/verify-totp" || ctx.context?.session) return;
  const now = Date.now();
  for (const [used, at] of codesUsed) if (at < now - CODE_LIVES) codesUsed.delete(used);
  const code = `${user} ${String(ctx.body?.code).trim()}`;
  if (codesUsed.has(code)) throw new APIError("UNAUTHORIZED", { code: "CODE_USED", message: "This code was used already. Sign in again with the next one." });
  codesUsed.set(code, now);
}

const LINK_LIVES = 60 * 60_000;
/** Anyone can ask for a link for anyone. Past these the mailbox holds one that still works, so nobody is kept out. */
const linksSent = new Guesses(5, LINK_LIVES);
/** Not waited for, and the page says the same either way: how long the mail takes would tell who has an account. */
function sendPasswordLink({ id, email }: { id: string; email: string }, token: string) {
  if (linksSent.try(id)) return;
  sendMail({ to: email, subject: "Choose a new password for Vigie", text: `Open this link within an hour to choose a new password:\n\n${passwordPage(token)}\n\nIf you did not ask for it, ignore this e-mail.` }).catch((error: Error) => console.error("Could not send a link for a new password:", error.message));
}

/** The library keeps everything a sign-in gave. Vigie acts in the app with one of them, and has no use for the token that makes new ones. */
const ofTheApp = <T extends { accessToken?: string | null; refreshToken?: string | null; idToken?: string | null }>(account: T): T => ({
  ...account,
  ...(account.accessToken && { accessToken: sealAppToken(account.accessToken) }),
  ...(account.refreshToken && { refreshToken: null }),
  ...(account.idToken && { idToken: null }),
});
/** Those kept before Vigie sealed them. */
function sealAppTokens() {
  authDb.query("UPDATE account SET refreshToken = NULL, idToken = NULL WHERE refreshToken IS NOT NULL OR idToken IS NOT NULL").run();
  for (const { id, accessToken } of authDb.query<{ id: string; accessToken: string }, []>("SELECT id, accessToken FROM account WHERE accessToken IS NOT NULL").all())
    if (sealAppToken(accessToken) !== accessToken) authDb.query("UPDATE account SET accessToken = ? WHERE id = ?").run(sealAppToken(accessToken), id);
}

const build = (company: BetterAuthPlugin[], sessionDays: number) => betterAuth({
  appName: "Vigie",
  // On a first boot Better Auth reports the tables migrateAuth() is about to create. Nobody can act on that line.
  // Typed as text, and an error comes all the same.
  logger: { log: (level, said: unknown) => { const message = String(said); if (!message.includes("Database schema mismatch") && !message.includes("Rate limiting could not determine a client IP")) console[level === "debug" ? "log" : level](`[auth] ${message}`); } },
  baseURL: config.publicUrl,
  secret: serverSecret(),
  database: authDb,
  emailAndPassword: {
    enabled: true,
    disableSignUp: false,
    minPasswordLength: 10,
    password: passwords,
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: LINK_LIVES / 1000,
    onPasswordReset: async ({ user }, request) => {
      endPasswordLinks(user.id);
      choseNewPassword(user.email, request);
      recordNewPassword(user);
    },
    ...(canSendMail() && { sendResetPassword: async ({ user, token }) => sendPasswordLink(user, token) }),
  },
  // No cookie cache: removing someone or changing their role must apply on their next request, not a minute later.
  session: { cookieCache: { enabled: false }, expiresIn: sessionDays * 86_400, updateAge: 3600, additionalFields: { through: { type: "string", required: false, input: false } } },
  advanced: { cookiePrefix: "vigie", useSecureCookies: config.publicUrl.startsWith("https://"), defaultCookieAttributes: { sameSite: "lax", httpOnly: true }, ipAddress: { ipAddressHeaders: [ADDRESS_HEADER] } },
  // Per address and path, and `guessLimit` counts wrong passwords per account. Behind a proxy nobody named in VIGIE_TRUSTED_PROXIES, everyone shares its address and so one limit.
  rateLimit: { enabled: true, window: 60, max: 30, storage: "memory" },
  trustedOrigins: async (request) => [config.publicUrl, ...companyOrigins(request)],
  onAPIError: { errorURL: LOGIN },
  plugins: [...oidc, twoFactor({ issuer: "Vigie" }), ...agentSignIn, ...company, guessLimit, signInLog],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      onlyOurWays(ctx);
      if (ctx.path === "/oauth2/register" && ctx.body && typeof ctx.body === "object" && (ctx.body as Record<string, unknown>).backchannel_logout_uri !== undefined) {
        throw new APIError("BAD_REQUEST", { error: "invalid_client_metadata", error_description: "Vigie does not use back-channel logout." });
      }
      if (ctx.path !== "/sign-up/email") return;
      if (!hasOwner()) {
        if (ctx.headers?.get("x-vigie-setup-code") !== setupCode()) throw new APIError("FORBIDDEN", { message: "The setup code is wrong. The installer printed it, and it is in the server's logs." });
        return;
      }
      if (policyOf(authDb).signIn === "company-only") throw new APIError("FORBIDDEN", COMPANY_ONLY);
      const invitation = invitationFor(authDb, ctx.headers?.get("x-vigie-invite") ?? "");
      if (invitation && String(ctx.body?.email ?? "").trim().toLowerCase() !== invitation.email) throw new APIError("FORBIDDEN", { message: "This invitation is for another email address." });
      if (!invitation && !config.auth.allowSignup) throw new APIError("FORBIDDEN", { message: "Sign-up is closed. Ask an owner to invite you." });
    }),
  },
  databaseHooks: {
    account: { create: { before: async (account) => ({ data: ofTheApp(account) }) }, update: { before: async (account) => ({ data: ofTheApp(account) }) } },
    user: { create: { after: async (user, ctx) => { welcome(authDb, user.id, arrivalOf(user.email, ctx)); if (hasOwner()) forgetSetupCode(); } } },
    session: {
      create: {
        before: async ({ userId }, ctx) => {
          if (isDisabled(authDb, userId)) throw turnedAway(ctx, { code: "TURNED_OFF", message: "This account is turned off. Ask an owner." });
          const through = wayIn(ctx);
          if (!mayComeThrough(authDb, userId, through)) throw turnedAway(ctx, COMPANY_ONLY);
          useCode(userId, ctx);
          return { data: { through } };
        },
      },
    },
  },
});

/** Rebuilt when a company sign-in or the length of sessions changes. Always read it as `auth`, never keep a copy. */
export let auth = build([], 14);
/** The last build asked for: the companies it is of, and when it is there. */
let latest = { of: "", ready: Promise.resolve() };
const companiesNow = () => JSON.stringify(companies(authDb).map(({ id, domains, settings, secret }) => [id, domains, settings, secret]));
export function rebuildAuth(): Promise<void> {
  const mine = { of: companiesNow(), ready: Promise.resolve() };
  mine.ready = companySignIn().then((company) => {
    // One asked for later knows more, even if this one took longer.
    if (latest === mine) auth = build(company, policyOf(authDb).sessionDays);
  });
  // One that failed is tried again by the next sign-in.
  mine.ready.catch(() => { if (latest === mine) latest = { of: "", ready: Promise.resolve() }; });
  latest = mine;
  return mine.ready;
}
/** The `vigie` command changes a company sign-in from a process of its own, so what is saved is compared before each one. */
export async function answerAuth(request: Request) {
  const { pathname } = new URL(request.url);
  if (!isEntrance(request.method, pathname)) return new Response(null, { status: 404 });
  if (!isCompanyPath(pathname)) return auth.handler(request);
  // Those who arrive while it is being built wait for it too.
  await (companiesNow() === latest.of ? latest.ready : rebuildAuth());
  const response = await comingBack(request, () => auth.handler(request));
  const plain = await withoutReason(response);
  if (!plain) return response;
  const actor = await actorOf(request);
  return actor && can(actor.access, "sign-in:manage") ? response : plain;
}

type Asked = { path?: string; body?: Record<string, unknown>; headers?: Headers; params?: Record<string, string | undefined>; context?: { session?: { session: Record<string, unknown> } | null } } | null;

const COMES_BACK = ["/sso/", "/callback/", "/oauth2/callback/"];
/** Someone who comes back from another site is in the middle of a page change, so the reason goes to the sign-in page. */
const turnedAway = (ctx: Asked, { code, message }: { code: string; message: string }) =>
  COMES_BACK.some((start) => ctx?.path?.startsWith(start)) ? new APIError("FOUND", undefined, { location: toLogin(code.toLowerCase(), message) }) : new APIError("FORBIDDEN", { code, message });

/** How this session begins. Turning two-factor on makes a new one, which began as the one before it. */
function wayIn(ctx: Asked): Through {
  const path = ctx?.path ?? "";
  if (path.startsWith("/sso/")) return ctx?.params?.providerId ?? "password";
  if (path.startsWith("/callback/") || path.startsWith("/oauth2/callback/")) return "app";
  const now = ctx?.context?.session?.session.through;
  return typeof now === "string" ? now : "password";
}

/** Before there is an owner, only someone with the setup code gets through the check above. */
function arrivalOf(email: string, ctx: Asked): Arrival {
  if (ctx?.path?.startsWith("/sso/")) return { as: "vouched for", email, gift: welcomeGift(authDb, wayIn(ctx)) };
  if (ctx?.path !== "/sign-up/email") return { as: "vouched for", email };
  return hasOwner() ? { as: "stranger", link: ctx.headers?.get("x-vigie-invite") ?? "" } : { as: "first owner" };
}

const passwordPage = (token: string) => `${LOGIN}?reset=${token}`;

/** For someone who forgot their password on a server that sends no e-mail. Works once, for a day. */
export async function passwordLink(by: Doer, userId: string) {
  mustOutrank(authDb, by, userId);
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
  const { internalAdapter } = await auth.$context;
  await internalAdapter.createVerificationValue({ identifier: `reset-password:${token}`, value: userId, expiresAt: new Date(Date.now() + 86_400_000) });
  return passwordPage(token);
}

/** What a command needs to write a key or a right. It waits for no one. */
export async function upgradeAuth() {
  await upgradeAccess(authDb, {
    identity: async () => (await getMigrations(auth.options)).runMigrations(),
    describeV1: async () => describeV1(db, { names: [...config.environments, ...(await environmentsSeen())], main: config.mode === "server" ? config.mainEnvironment : null }),
  });
  addEnvironments(authDb, DEFAULT_PROJECT, config.environments);
  nameFirstProject(authDb, process.env.VIGIE_APP_NAME);
}

export async function migrateAuth() {
  await upgradeAuth();
  await forgetLostSigningKeys();
  sealAppTokens();
  // Vigie starts whatever a company sign-in holds: the other ways in, and what apps send, do not depend on it.
  await rebuildAuth().catch((error: unknown) => console.error("Company sign-in is off until it can be read:", error));
  // The library writes down what may be asked for as it starts.
  await auth.$context;
  knowCommandLine(authDb);
}

/** False on a new server, until someone enters the setup code. */
export function hasOwner() {
  try {
    return ownerExists(authDb);
  } catch {
    return false;
  }
}
/** The name `vigie setup` still asks for. */

const isApiDoor = (path: string) => path.startsWith("/api/") && path !== "/api/session";
/** Each kind of token only opens the doors made for it: ingest and browser keys never become an actor, and no token calls page functions. */
const tokenMayOpen = (kind: TokenKind, path: string) => (kind === "mcp" ? path === "/mcp" : kind === "deploy" ? isApiDoor(path) : kind === "api" ? path === "/mcp" || isApiDoor(path) : false);

/** A program that signed in through the browser. An agent only ever talks to `/mcp`. The command line uses the API. */
async function agentOf(token: string, path: string): Promise<Actor | null> {
  const through = path === "/mcp" ? "mcp" : isApiDoor(path) ? "api" : null;
  if (!agentsSignIn || !through) return null;
  const { payload } = await auth.api.verifyJWT({ body: { token } });
  const holder = holderOf(payload);
  if (through === "api" && holder?.client !== COMMAND_LINE) return null;
  const agent = holder && accessOfAgent(authDb, holder.connection, holder.client);
  if (!agent) return null;
  const { person: user, name, access } = agent;
  return { id: holder.connection, name, access, through, twoFactorBy: twoFactorOf(authDb, user) };
}

async function callerIn(request: Request): Promise<Actor | null> {
  const header = request.headers.get("authorization") ?? "";
  if (header.toLowerCase().startsWith("bearer ")) {
    const secret = header.slice(7).trim();
    // It is not somebody yet: `/mcp` asks which session it is of.
    if (isAgentKey(secret)) return null;
    const path = new URL(request.url).pathname;
    const token = tokenOf(secret);
    if (!token) return agentOf(secret, path);
    const kind = kindOf(token.prefix);
    return tokenMayOpen(kind, path) ? { id: token.id, name: token.name, access: token.access, through: kind === "mcp" ? "mcp" : "api" } : null;
  }
  if (config.mode === "local") return { id: "local", name: process.env.USER ?? "You", access: localAccess(), through: "app" };
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const { user, session: now } = session;
  const access = accessOfPerson(authDb, user.id);
  const from: Through = now.through ?? "password";
  return { id: user.id, name: user.name || user.email, access, through: "app", session: { id: now.id, from, at: now.createdAt.getTime() }, twoFactorBy: twoFactorBy(authDb, { user: user.id, from, access }) };
}

/** Who is calling. Tokens are for machines, sessions for people. Someone past their two-factor deadline is treated as signed out unless the door says why they must turn it on. */
export async function actorOf(request: Request, { allowLate = false }: { allowLate?: boolean } = {}): Promise<Actor | null> {
  const actor = await callerIn(request);
  return allowLate ? actor : signedIn(actor);
}

/** For someone signed in who has no access yet: the people who can give it. */
export const waitingOn = ({ access }: Actor) => (access.allowances.length ? null : whoToAsk(authDb));

/** The person's own token from signing in with the app. Task actions run as them, or not at all. */
export function appAccessToken(userId: string) {
  try {
    const kept = authDb.query<{ accessToken: string | null }, [string]>(`SELECT accessToken FROM "account" WHERE userId = ? AND providerId = 'app' LIMIT 1`).get(userId)?.accessToken;
    return kept ? openAppToken(kept) : null;
  } catch {
    return null;
  }
}

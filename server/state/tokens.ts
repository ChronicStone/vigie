import { can, holdsAcross, localAccess } from "../access/can.ts";
import { environmentIn, noEnvironment } from "../api/environment-said.ts";
import { nowAsked } from "../access/asking.ts";
import { checkGift, missingToGive } from "../access/grants.ts";
import { isPermission, PERMISSIONS, type ProjectPermission } from "../access/permissions.ts";
import { Refused } from "../access/refused.ts";
import { APPLIES, RESPONDER } from "../access/roles.ts";
import { accessOfToken, addGrant, DEFAULT_PROJECT, ORG, policyOf } from "../access/store.ts";
import { type Doer, type Scope } from "../access/types.ts";
import { HttpError } from "../lib/http-error.ts";
import { KEYS } from "../../sdk/paths.ts";
import { type BrowserKey, siteNamed, USUAL_PER_MINUTE } from "../ingest/browser.ts";
import { authDb } from "./auth-db.ts";

export type TokenKind = "ingest" | "browser" | "api" | "mcp" | "deploy";
const PREFIX: Record<TokenKind, string> = KEYS;

/** What a new token may do. The role limits its account, and the permissions limit the token itself. */
type Rights = { role: string; permissions: readonly ProjectPermission[] };
const READS: Rights = { role: "responder", permissions: RESPONDER.filter((permission) => !permission.endsWith(":write")) };
const WRITES: Rights = { role: "responder", permissions: RESPONDER };
/** For the CI that keeps the definitions of a project. */
const APPLIED: Rights = { role: "maintainer", permissions: [...READS.permissions, ...APPLIES] };
/** For the one line of a CI: a release, its source maps, and what `vigie.ts` says. It reads nothing of what was sent. */
const DEPLOYS: Rights = { role: "maintainer", permissions: APPLIES };
export const SCOPES = ["read", "write", "apply"] as const;
export type TokenScope = (typeof SCOPES)[number];
const rightsOf = (kind: TokenKind, scope: TokenScope): Rights =>
  sends(kind) ? { role: "sender", permissions: ["telemetry:send"] } : kind === "deploy" ? DEPLOYS : { read: READS, write: WRITES, apply: APPLIED }[scope];

/** What sends, and never reads. */
const sends = (kind: TokenKind) => kind === "ingest" || kind === "browser";

const hash = (secret: string) => new Bun.CryptoHasher("sha256").update(secret).digest("hex");
/** Whoever can run a command on the server owns it. */
const onThisMachine = (name: string): Doer => ({ name, access: localAccess() });

const DAY = 86_400_000;
const USUAL_DAYS = 90;

/** When a new token stops working. A key that sends that expired would lose telemetry without a word, so by itself it does not. */
function expiryOf(kind: TokenKind, days: number | null | undefined, now: number) {
  const longest = policyOf(authDb).tokenMaxDays ?? Infinity;
  if (days === null || (days === undefined && sends(kind))) {
    if (!sends(kind) && longest !== Infinity) throw new HttpError(400, `Tokens stop working after ${longest} days at most here.`);
    return null;
  }
  const wanted = days ?? Math.min(USUAL_DAYS, longest);
  if (!Number.isInteger(wanted) || wanted < 1) throw new HttpError(400, "Say how many days the token works.");
  if (wanted > longest) throw new HttpError(400, `Tokens stop working after ${longest} days at most here.`);
  return now + wanted * DAY;
}

type Kept = { account: string; name: string; kind: TokenKind; permissions: string; project: string | null; environments: string | null; expires: number | null; browser?: string | null; replaces?: string; byOwner?: boolean };

/** Letters, digits and _ only: the address of a Sentry SDK holds the key, and it takes nothing else there. */
function random() {
  for (;;) {
    const text = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
    if (!text.includes("-")) return text;
  }
}

function keep(token: Kept, by: Doer, now: number) {
  const id = crypto.randomUUID();
  const secret = `${PREFIX[token.kind]}${random()}`;
  const byOwner = token.byOwner ?? can(by.access, "owners:manage");
  authDb
    .query("INSERT INTO token (id, service_account_id, name, prefix, hash, permissions, project_id, environments, created_by, created_at, expires_at, browser, replaces, by_owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, token.account, token.name, `${secret.slice(0, 7)}…${secret.slice(-2)}`, hash(secret), token.permissions, token.project, token.environments, by.name, now, token.expires, token.browser ?? null, token.replaces ?? null, byOwner ? 1 : 0);
  return { id, secret, expires: token.expires };
}

/** `days`: how long it works. Null is for as long as nobody revokes it. */
type NewToken = { kind: TokenKind; name: string; scope?: TokenScope; project?: string; environment?: string; days?: number | null; owner?: string; /** For a key that a page holds. */ sites?: readonly string[]; services?: readonly string[]; perMinute?: number };

/** What limits a key that everyone who opens the page can read. */
function browserKey({ kind, name, sites = [], services = [], perMinute = USUAL_PER_MINUTE }: NewToken): BrowserKey | null {
  if (kind !== "browser") return null;
  if (!sites.length) throw new HttpError(400, "Say which sites use this key, such as https://shop.example.");
  const origins = sites.map((site) => {
    const origin = siteNamed(site);
    if (!origin) throw new HttpError(400, `${site.slice(0, 200)} is not the address of a site. Write it as https://shop.example, or https://*.shop.example for all those under it.`);
    return origin;
  });
  if (!Number.isInteger(perMinute) || perMinute < 1) throw new HttpError(400, "Say how many requests a minute this key takes.");
  const wrong = services.find((service) => !/^[\w.-]{1,100}$/.test(service));
  if (wrong !== undefined) throw new HttpError(400, `${wrong.slice(0, 100) || "An empty name"} is not the name of a service. Write letters, digits, dots and dashes, as in shop-web.`);
  const own = name.trim().replace(/[^\w.-]+/g, "-");
  // A page that says another name is under that of the key: were it one of several apps, that one would have the errors of the others.
  if (new Set(services).size > 1 && services.includes(own)) throw new HttpError(400, `"${own}" is one of the services of this key. Give the key another name, such as "${own}-pages": what a page says under a name that is not in the list is kept under it.`);
  return { origins, perMinute, ...(services.length && { services: [...new Set(services)] }), service: own };
}

/** Each token gets a service account of its own, so it outlives the person who made it. The secret is only ever returned here, once. */
export function createToken(input: NewToken, by: Doer = onThisMachine(input.owner ?? "cli")) {
  const scope = input.scope ?? "read";
  if (!SCOPES.includes(scope)) throw new HttpError(400, `A key can ${SCOPES.join(", ")}. "${scope}" is none of them.`);
  const { role, permissions } = rightsOf(input.kind, scope);
  const project = input.project ?? DEFAULT_PROJECT;
  // A key says where all that it sends is filed: under a name that is no environment, no page would show it.
  const environment = input.environment ? environmentIn(project, input.environment) : undefined;
  const on: Scope = { project, environments: environment ? new Set([environment]) : null };
  // Before a word on which there are: who may not make a key here is told that, and nothing of the project.
  const gift = checkGift(authDb, by, "machine", { role, on });
  if (input.environment && !environment) throw noEnvironment(project, input.environment);
  const browser = browserKey(input);
  const now = Date.now();
  const expires = expiryOf(input.kind, input.days, now);
  const made = authDb.transaction(() => {
    const account = crypto.randomUUID();
    authDb.query("INSERT INTO service_account (id, org_id, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)").run(account, ORG, input.name, by.name, now);
    addGrant(authDb, { to: { service: account }, ...gift, source: "manual", by: by.name });
    return keep({ account, name: input.name, kind: input.kind, permissions: JSON.stringify(permissions), project: on.project, environments: environment ? JSON.stringify([environment]) : null, expires, browser: browser && JSON.stringify(browser) }, by, now);
  })();
  return { ...made, environment };
}

type Stored = { id: string; account: string; name: string; prefix: string; permissions: string; project: string | null; environments: string | null; expires: number | null; browser: string | null; revoked: number | null; by_owner: number };
const STORED = "SELECT id, service_account_id AS account, name, prefix, permissions, project_id AS project, environments, expires_at AS expires, browser, revoked_at AS revoked, by_owner FROM token";
const scopeOf = ({ project, environments }: Stored): Scope => ({ project, environments: environments === null ? null : new Set(JSON.parse(environments) as string[]) });
const stillWorks = (token: Stored, now: number) => token.revoked === null && (token.expires === null || token.expires > now);

/** A token this person may manage. */
/** A token this person may see and change. */
export function manageable(id: string, by: Doer) {
  const token = authDb.query<Stored, [string]>(`${STORED} WHERE id = ?`).get(id);
  if (!token) throw new HttpError(404, "This token does not exist.");
  if (!holdsAcross(by.access, "keys:manage", scopeOf(token))) throw new Refused("You cannot change this token.", "keys:manage", { ...(token.project && { project: token.project }) });
  return token;
}

const KEEP_HOURS = 24;
export type Rotation = { id: string; days?: number | null; keepHours?: number };

/**
 * A second secret for the same account, with the same rights. The first keeps working for a day, or as
 * long as asked, so what uses it can change over without stopping.
 */
export function rotateToken({ id, days, keepHours = KEEP_HOURS }: Rotation, by: Doer) {
  if (!(keepHours >= 0 && keepHours <= 24 * 30)) throw new HttpError(400, "The old token can keep working for 30 days at most.");
  const old = manageable(id, by);
  const now = Date.now();
  if (!stillWorks(old, now)) throw new HttpError(409, "This token no longer works. Create a new one.");
  const [missing] = missingToGive(by.access, (JSON.parse(old.permissions) as unknown[]).filter(isPermission), "machine", scopeOf(old));
  if (missing) throw new Refused(`You cannot make this token again, because you do not have this right yourself: ${PERMISSIONS[missing].says}.`, missing, { ...(old.project && { project: old.project }) });
  if (authDb.query<Stored, [string]>(`${STORED} WHERE replaces = ?`).all(id).some((next) => stillWorks(next, now))) throw new HttpError(409, "This token already has a newer one. Use that one, or revoke it first.");
  const kind = kindOf(old.prefix);
  return authDb.transaction(() => {
    const made = keep({ ...old, kind, expires: expiryOf(kind, days, now), replaces: id, byOwner: can(by.access, "owners:manage") }, by, now);
    const oldUntil = Math.min(old.expires ?? Infinity, now + keepHours * 3_600_000);
    authDb.query("UPDATE token SET expires_at = ? WHERE id = ?").run(oldUntil, id);
    return { ...made, oldUntil };
  })();
}

/** Whether this token was made by an owner or on the server itself, so its definitions may name private addresses. */
export const isOperatorToken = (id: string) => authDb.query<{ by_owner: number }, [string]>("SELECT by_owner FROM token WHERE id = ?").get(id)?.by_owner === 1;

const lastTouched = new Map<string, number>();

/** Which key a refused secret was, to say that it was revoked or that it ended. */
export const stoppedToken = (secret: string) => authDb.query<Pick<Stored, "name" | "prefix" | "project" | "expires" | "revoked">, [string]>(`${STORED} WHERE hash = ?`).get(hash(secret));

/** Who holds this secret and what they may do. Null when it opens nothing. */
export function tokenOf(secret: string) {
  const access = accessOfToken(authDb, hash(secret));
  if (access?.principal.type !== "service") return null;
  const id = access.principal.tokenId;
  const now = Date.now();
  if (now - (lastTouched.get(id) ?? 0) > 60_000) {
    lastTouched.set(id, now);
    authDb.query("UPDATE token SET last_used_at = ?, last_used_ip = ? WHERE id = ?").run(now, nowAsked()?.ip ?? null, id);
  }
  const { browser, ...named } = authDb.query<{ name: string; prefix: string; browser: string | null }, [string]>("SELECT name, prefix, browser FROM token WHERE id = ?").get(id)!;
  return { id, access, ...named, browser: browser === null ? null : (JSON.parse(browser) as BrowserKey) };
}

/** A name that a page asked for, and what it was given instead. */
export type Asked = { name: string; given: string; at: number };
const MOST_ASKED = 5;
const lastAsked = new Map<string, number>();
/** Kept for the page of the key. Everyone can read the key of a page and say any name with it: one write in ten seconds, whatever comes. */
export function askedFor(id: string, name: string, given: string, now = Date.now()) {
  if (now - (lastAsked.get(id) ?? 0) < 10_000) return;
  lastAsked.set(id, now);
  const { asked } = authDb.query<{ asked: string | null }, [string]>("SELECT asked FROM token WHERE id = ?").get(id) ?? { asked: null };
  const one: Asked = { name: name.slice(0, 100), given, at: now };
  authDb.query("UPDATE token SET asked = ? WHERE id = ?").run(JSON.stringify([one, ...(asked ? (JSON.parse(asked) as Asked[]) : []).filter((each) => each.name !== one.name)].slice(0, MOST_ASKED)), id);
}

const scopeFrom = (permissions: string[]): TokenScope => (permissions.includes("project:manage") ? "apply" : permissions.includes("issues:write") ? "write" : "read");
export type TokenRow = { id: string; kind: TokenKind; name: string; prefix: string; scope: TokenScope; environment: string | null; owner: string | null; created_at: number; last_used: number | null; last_used_ip: string | null; expires_at: number | null; replaces: string | null; revoked_at: number | null; browser: BrowserKey | null };
const kinds = Object.entries(PREFIX) as [TokenKind, string][];
export const kindOf = (prefix: string): TokenKind => kinds.find(([, start]) => prefix.startsWith(start))?.[0] ?? "api";

export const listTokens = () =>
  authDb
    .query<Omit<TokenRow, "kind" | "scope" | "environment" | "browser"> & { permissions: string; environments: string | null; browser: string | null }, []>("SELECT id, name, prefix, permissions, environments, created_by AS owner, created_at, last_used_at AS last_used, last_used_ip, expires_at, replaces, browser, revoked_at FROM token ORDER BY created_at DESC")
    .all()
    .map(({ permissions, environments, browser, ...row }): TokenRow => ({
      ...row,
      browser: browser === null ? null : (JSON.parse(browser) as BrowserKey),
      kind: kindOf(row.prefix),
      scope: scopeFrom(JSON.parse(permissions) as string[]),
      environment: environments === null ? null : (JSON.parse(environments) as string[]).join(", "),
    }));

export function revokeToken(id: string, by: Doer) {
  manageable(id, by);
  authDb.query("UPDATE token SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(Date.now(), id);
}

const WARN_DAYS = [3, 14] as const;
export type Ending = { id: string; name: string; project: string; expires: number; within: (typeof WARN_DAYS)[number] };

/** Tokens about to stop, whose next one is not made yet. `within` is the closest warning that is due. */
export const tokensEnding = (now = Date.now()) =>
  authDb
    .query<{ id: string; name: string; project: string | null; expires: number }, [number, number, number]>(
      `SELECT id, name, project_id AS project, expires_at AS expires FROM token t
       WHERE revoked_at IS NULL AND expires_at > ? AND expires_at <= ?
         AND NOT EXISTS (SELECT 1 FROM token n WHERE n.replaces = t.id AND n.revoked_at IS NULL AND (n.expires_at IS NULL OR n.expires_at > ?)) ORDER BY expires_at`,
    )
    .all(now, now + WARN_DAYS.at(-1)! * DAY, now)
    .map((token): Ending => ({ ...token, project: token.project ?? DEFAULT_PROJECT, within: WARN_DAYS.find((days) => token.expires <= now + days * DAY)! }));

import { type Database } from "bun:sqlite";
import { HttpError } from "../lib/http-error.ts";
import { administer } from "./door.ts";
import { checkGift, type Gift } from "./grants.ts";
import { mustOutrank } from "./people.ts";
import { ORG, owners } from "./store.ts";
import { type Doer, type Scope } from "./types.ts";

/**
 * A company's own sign-in, such as Entra, Okta or Keycloak. It vouches for people at its e-mail domains. It says who they
 * are, and Vigie decides what they may do.
 */
export type Oidc = { kind: "oidc"; issuer: string; clientId: string; emailField?: string; endpoints?: Endpoints };
/** Where it does each thing, as it said when it was set up. What it says later changes nothing until someone gives its client or its secret again. */
export type Endpoints = { authorizationEndpoint: string; tokenEndpoint: string; jwksEndpoint: string; userInfoEndpoint?: string; tokenEndpointAuthentication?: "client_secret_basic" | "client_secret_post" | "private_key_jwt" };
export type Saml = { kind: "saml"; metadata: string; emailField?: string; nameField?: string };
export type Settings = Oidc | Saml;
/** What happens to someone it sends who has no account here. An invitation always lets its person in. */
export type Newcomers = { let: "none" } | { let: "everyone"; gift?: { role: string; project: string | null; environments: string[] | null } };

export type Company = {
  id: string;
  name: string;
  kind: Settings["kind"];
  domains: string[];
  /** Null until the company's side has been filled in, which needs the addresses this side gives first. */
  settings: Settings | null;
  /** The OIDC client secret, encrypted. */
  secret: string | null;
  newcomers: Newcomers;
  /** The company asks for a second factor itself, so Vigie does not ask for another. */
  secondFactor: boolean;
  enabled: boolean;
  /** Its secret was sealed with another secret of this server. It is off then, whatever `enabled` says, and nothing stands in for it. */
  unreadable: boolean;
  /** The last time an owner came in through it. */
  provenAt: number | null;
  /** Whether an owner saved its issuer, so it may live on a private network. */
  allowPrivate: boolean;
};
/** Whether people can come in through it now. */
export const isOpen = ({ enabled, unreadable }: Pick<Company, "enabled" | "unreadable">) => enabled && !unreadable;

/** Kept secrets this server cannot open. Whoever reads one says so here: `lookAtSecrets` in server/auth/company.ts. */
const UNREADABLE = new Set<string>();
export const noteSecret = (secret: string, canRead: boolean) => void (canRead ? UNREADABLE.delete(secret) : UNREADABLE.add(secret));

type Row = Omit<Company, "unreadable" | "domains" | "settings" | "newcomers" | "secondFactor" | "enabled" | "allowPrivate"> & { domains: string; settings: string | null; newcomers: string; second_factor: number; enabled: number; allow_private: number };
const SELECT = "SELECT id, name, kind, domains, settings, secret, newcomers, second_factor, enabled, proven_at AS provenAt, allow_private FROM company_sign_in";
const read = ({ second_factor, enabled, allow_private, ...row }: Row): Company => ({ ...row, domains: JSON.parse(row.domains) as string[], settings: row.settings === null ? null : (JSON.parse(row.settings) as Settings), newcomers: JSON.parse(row.newcomers) as Newcomers, secondFactor: Boolean(second_factor), enabled: Boolean(enabled), allowPrivate: allow_private === 1, unreadable: row.secret !== null && UNREADABLE.has(row.secret) });

export const companies = (db: Database) => db.query<Row, []>(`${SELECT} ORDER BY name`).all().map(read);
export function companyNamed(db: Database, id: string) {
  const row = db.query<Row, [string]>(`${SELECT} WHERE id = ?`).get(id);
  if (!row) throw new HttpError(404, "This company sign-in does not exist.");
  return read(row);
}

/** Google signs in everyone's personal account too, with whatever e-mail they gave it. Only its Workspaces are companies. */
export const GOOGLE = "https://accounts.google.com";
export const isGoogle = (settings: Settings | null) => settings?.kind === "oidc" && settings.issuer.replace(/\/$/, "") === GOOGLE;

/**
 * The company that is Google here: the one with this client, else the first that has one, else one named Google that nobody
 * has filled in. Google asks for its address before anything is saved, so everyone who asks has to get the same one.
 */
export function googleHere(db: Database, clientId?: string) {
  const every = companies(db).filter(({ kind }) => kind === "oidc").sort((a, b) => (a.id < b.id ? -1 : 1));
  const filled = every.filter(({ settings }) => isGoogle(settings));
  const started = every.filter(({ id, settings }) => !settings && /^google(-|$)/.test(id));
  const same = filled.find(({ settings }) => clientId !== undefined && settings?.kind === "oidc" && settings.clientId === clientId);
  if (clientId !== undefined && !same && filled.length > 0 && filled.length + started.length > 1) throw new HttpError(409, `There are several Google sign-ins here: ${[...filled, ...started].map(({ name }) => name).join(", ")}. Change the one you mean in Settings, Security.`);
  return same ?? filled[0] ?? started[0];
}

/** These are how someone signed in, beside a company's id. */
const TAKEN = ["app", "credential", "password"];
const DOMAIN = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function cleanDomains(domains: readonly string[]) {
  const clean = [...new Set(domains.map((domain) => domain.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
  const wrong = clean.find((domain) => !DOMAIN.test(domain));
  if (wrong) throw new HttpError(400, `"${wrong}" is not an e-mail domain. It looks like northwind.com.`);
  if (!clean.length) throw new HttpError(400, "Say which e-mail domains this company signs in.");
  return clean;
}

/** The id a company of this name would get. */
export function freeId(db: Database, name: string) {
  const wanted = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "company";
  const isFree = (id: string) => !TAKEN.includes(id) && !db.query("SELECT 1 FROM company_sign_in WHERE id = ?").get(id);
  let id = wanted;
  for (let n = 2; !isFree(id); n++) id = `${wanted}-${n}`;
  return id;
}

/** Its id is in the addresses the company's side is set up with, so it is chosen once. */
export function addCompany(db: Database, by: Doer, { name, kind, domains }: { name: string; kind: Settings["kind"]; domains: readonly string[] }) {
  administer(by.access, "sign-in:manage");
  if (!name.trim()) throw new HttpError(400, "Give it the name people will see on the sign-in page.");
  const id = freeId(db, name);
  db.query("INSERT INTO company_sign_in (id, org_id, name, kind, domains, newcomers, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, ORG, name.trim(), kind, JSON.stringify(cleanDomains(domains)), JSON.stringify({ let: "none" } satisfies Newcomers), by.name, Date.now());
  return companyNamed(db, id);
}

export type CompanyChange = { name?: string; domains?: readonly string[]; settings?: Settings; secret?: string; newcomers?: Newcomers; secondFactor?: boolean; allowPrivate?: boolean };

/** What says which provider this is. For SAML it is in the metadata, and reading it wrong costs nothing: see `forget`. */
const providerOf = (settings: Settings | null) => (settings?.kind === "saml" ? (/entityID\s*=\s*["']([^"']+)/.exec(settings.metadata)?.[1] ?? settings.metadata) : settings?.issuer);

/**
 * Who the provider said people are, once another one may be speaking. All of it goes with the provider. New SAML metadata
 * can bring a new certificate and keep the name, and whoever holds that certificate speaks for everyone: owners go too,
 * because they may come in while it is closed. The others wait for an owner to have come back from it.
 */
function forget(db: Database, { id, settings }: Company, next: Settings | null) {
  db.query("DELETE FROM company_match WHERE company_id = ?").run(id);
  if (providerOf(settings) !== providerOf(next)) db.query("DELETE FROM account WHERE providerId = ?").run(id);
  else if (settings?.kind === "saml" && next?.kind === "saml" && settings.metadata !== next.metadata) for (const owner of owners(db)) db.query("DELETE FROM account WHERE providerId = ? AND userId = ?").run(id, owner);
}

const isEqual = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
/** What someone filled in. The screen and the command do not write it in the same order. */
const filledIn = (settings: Settings | null) => settings && (settings.kind === "oidc" ? [settings.issuer, settings.clientId, settings.emailField || null] : [settings.metadata, settings.emailField || null, settings.nameField || null]);
export const isSameSide = (one: Settings | null, other: Settings | null) => one?.kind === other?.kind && isEqual(filledIn(one), filledIn(other));
const placesOf = (settings: Settings | null) => (settings?.kind === "oidc" && settings.endpoints ? [settings.endpoints.authorizationEndpoint, settings.endpoints.tokenEndpoint, settings.endpoints.jwksEndpoint, settings.endpoints.userInfoEndpoint] : null);

/** The same people speak for the same e-mails, from the same places. A company saved before Vigie kept the places had none. */
function trustsTheSame(before: Company, next: Company) {
  const [was, now] = [placesOf(before.settings), placesOf(next.settings)];
  return isSameSide(before.settings, next.settings) && (!was || isEqual(was, now)) && (before.unreadable || before.secret === next.secret) && isEqual(before.domains.toSorted(), next.domains.toSorted());
}

/** `secret` arrives encrypted. A change of whom it trusts closes it, until an owner has come back from it and opens it again. */
export function changeCompany(db: Database, by: Doer, id: string, change: CompanyChange) {
  administer(by.access, "sign-in:manage");
  const before = companyNamed(db, id);
  if (change.settings && change.settings.kind !== before.kind) throw new HttpError(400, "OIDC and SAML are set up differently. Add another company sign-in instead.");
  if (change.newcomers?.let === "everyone" && change.newcomers.gift && !isEqual(change.newcomers, before.newcomers)) checkGift(db, by, "person", giftOf(change.newcomers.gift));
  // The same settings again, not read at the provider: the places it named are still the ones.
  const isRead = !change.settings || change.settings.kind === "saml" || change.settings.endpoints;
  const settings = change.settings && (isRead || !isSameSide(before.settings, change.settings)) ? change.settings : before.settings;
  const next = { ...before, ...change, settings, domains: change.domains ? cleanDomains(change.domains) : before.domains, name: change.name?.trim() || before.name };
  const same = trustsTheSame(before, next);
  // One that lets nobody in keeps nobody reachable: what mends it is never refused.
  if (!same && isOpen(before)) mustStayReachable(db, id);
  db.transaction(() => {
    if (!same) {
      forget(db, before, next.settings);
      db.query("DELETE FROM company_try WHERE company_id = ?").run(id);
    }
    db.query("UPDATE company_sign_in SET name = ?, domains = ?, settings = ?, secret = ?, newcomers = ?, second_factor = ?, proven_at = ?, enabled = ?, allow_private = ? WHERE id = ?").run(next.name, JSON.stringify(next.domains), next.settings && JSON.stringify(next.settings), next.secret, JSON.stringify(next.newcomers), next.secondFactor ? 1 : 0, same ? before.provenAt : null, same && before.enabled ? 1 : 0, (change.allowPrivate ?? before.allowPrivate) ? 1 : 0, id);
  })();
  return { before, after: companyNamed(db, id) };
}

/** Long enough to sign in and come back, short enough that the settings are still the ones that worked. */
export const PROOF_MS = 3_600_000;
const isProven = ({ provenAt }: Company) => provenAt !== null && Date.now() - provenAt < PROOF_MS;
export const provenCompanies = (db: Database) => companies(db).filter((company) => isOpen(company) && isProven(company));

export function openCompany(db: Database, by: Doer, id: string, open: boolean) {
  administer(by.access, "sign-in:manage");
  const company = companyNamed(db, id);
  if (open && !company.settings) throw new HttpError(409, "Fill in the company's side first.");
  if (open && !isProven(company)) throw new HttpError(409, `Try it first: an owner has to sign in with ${company.name} and come back.`);
  if (!open) mustStayReachable(db, id);
  db.query("UPDATE company_sign_in SET enabled = ? WHERE id = ?").run(open ? 1 : 0, id);
  return company;
}

/** People who came through it keep their account, and sign in another way. */
export function removeCompany(db: Database, by: Doer, id: string) {
  administer(by.access, "sign-in:manage");
  const company = companyNamed(db, id);
  mustStayReachable(db, id);
  db.transaction(() => {
    db.query("DELETE FROM company_sign_in WHERE id = ?").run(id);
    db.query("DELETE FROM account WHERE providerId = ?").run(id);
    db.query("DELETE FROM session WHERE through = ?").run(id);
  })();
  return company;
}

const isCompanyOnly = (db: Database) => db.query<{ how: string }, [string]>("SELECT policy ->> 'signIn' AS how FROM org WHERE id = ?").get(ORG)?.how === "company-only";
function mustStayReachable(db: Database, leaving: string) {
  if (isCompanyOnly(db) && !companies(db).some((company) => isOpen(company) && company.id !== leaving)) throw new HttpError(409, "Everyone signs in through this company now. Allow other ways to sign in first.");
}

const cleanEmail = (text: string) => text.trim().toLowerCase();
const isAt = (domains: readonly string[], email: string) => domains.includes(email.slice(email.lastIndexOf("@") + 1));

/**
 * "This e-mail at the company is this person here." Nobody is matched because two e-mails look the same: V1 never checked
 * the ones people typed. Either the person says so while signed in, or someone who could take over the account anyway does.
 */
function match(db: Database, by: string, company: Company, user: string, email: string, lasts: number) {
  const address = cleanEmail(email);
  if (!isAt(company.domains, address)) throw new HttpError(400, `${company.name} signs in people at ${company.domains.join(", ")}, not ${email}.`);
  db.query("INSERT INTO company_match (company_id, email, user_id, by, expires_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (company_id, email) DO UPDATE SET user_id = excluded.user_id, by = excluded.by, expires_at = excluded.expires_at").run(company.id, address, user, by, Date.now() + lasts);
}

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Someone signed in connects their own account. They have a few minutes to come back from the company. */
export function matchSelf(db: Database, by: Doer, id: string) {
  const { principal } = by.access;
  const me = principal.type === "person" && db.query<{ id: string; email: string }, [string]>("SELECT id, email FROM user WHERE id = ?").get(principal.userId);
  if (!me) throw new HttpError(403, "Only someone signed in can connect their account.");
  match(db, by.name, companyNamed(db, id), me.id, me.email, 10 * MINUTE);
}
/** Someone else's account, for the next time they come. */
export function matchPerson(db: Database, by: Doer, id: string, user: string, email: string) {
  administer(by.access, "sign-in:manage");
  mustOutrank(db, by, user);
  match(db, by.name, companyNamed(db, id), user, email, 30 * DAY);
}

export type ToMatch = { id: string; name: string; email: string; matched: string | null; connected: boolean };
/** Everyone at the company's domains who has an account, and whether the company knows them yet. */
export function peopleToMatch(db: Database, by: Doer, id: string): ToMatch[] {
  administer(by.access, "sign-in:manage");
  const { domains } = companyNamed(db, id);
  return db
    .query<Omit<ToMatch, "connected"> & { connected: number }, [string, number, string]>(
      `SELECT u.id, u.name, u.email, (SELECT m.email FROM company_match m WHERE m.company_id = ? AND m.user_id = u.id AND m.expires_at > ?) AS matched,
              EXISTS (SELECT 1 FROM account a WHERE a.providerId = ? AND a.userId = u.id) AS connected
       FROM user u ORDER BY u.name`,
    )
    .all(id, Date.now(), id)
    .filter(({ email, matched, connected }) => matched || connected || isAt(domains, email.toLowerCase()))
    .map((row) => ({ ...row, connected: Boolean(row.connected) }));
}

/** `claims`: what the provider signed about them. SAML has none. `verified`: each thing it said about whether the address is theirs. */
export type Arriving = { account: string; email: string; claims?: Readonly<Record<string, unknown>>; verified?: readonly unknown[] };
export type Decision = { action: "continue" } | { action: "link"; userId: string; profile: "preserve" } | { action: "reject"; code: string; message: string };

const mayTry = (db: Database, user: string) => owners(db).includes(user);
const reject = (code: string, message: string): Decision => ({ action: "reject", code, message });

/**
 * Anyone can make a personal Google account with an address at a company, and Google will say they own that address, even
 * after they left. `hd` is only there for an account its Workspace manages.
 */
function outsideWorkspace({ name, domains }: Company, { hd, email_verified }: NonNullable<Arriving["claims"]> = {}): Decision | null {
  if (typeof hd !== "string" || !hd) return reject("personal_account", "This is a personal Google account. Choose the one your company manages.");
  if (!domains.includes(hd.toLowerCase())) return reject("other_workspace", `This Google account belongs to ${hd}. ${name} signs in people at ${domains.join(", ")}.`);
  if (email_verified !== true) return reject("unverified_email", "Google has not verified the e-mail address of this account.");
  return null;
}

/**
 * Keycloak, Okta and others let people register with any address, and say when nobody checked it. Entra says nothing about
 * it, and silence is not a no. Whatever is neither silence nor a yes is a no.
 */
export const isUnverified = (said: unknown) => said !== undefined && said !== null && !/^(true|1)$/i.test(String(said));

/** Who the company has just sent. */
export function decide(db: Database, company: Company, { account, email, claims, verified = [] }: Arriving): Decision {
  const outside = isGoogle(company.settings) && outsideWorkspace(company, claims);
  if (outside) return outside;
  if (verified.some(isUnverified)) return reject("unverified_email", `${company.name} has not verified your e-mail address. Verify it there, then sign in again.`);
  // At each sign-in, also for those it knows: a domain that left the list no longer lets anyone in.
  const address = cleanEmail(email);
  if (!isAt(company.domains, address)) return reject("other_domain", `${company.name} signs in people at ${company.domains.join(", ")}.`);
  const closed = reject("not_open", `Signing in with ${company.name} is not open yet.`);
  const known = db.query<{ user: string }, [string, string]>("SELECT userId AS user FROM account WHERE providerId = ? AND accountId = ?").get(company.id, account);
  if (known) return company.enabled || mayTry(db, known.user) ? { action: "continue" } : closed;

  const matched = db.query<{ user: string }, [string, string, number]>("SELECT user_id AS user FROM company_match WHERE company_id = ? AND email = ? AND expires_at > ?").get(company.id, address, Date.now());
  if (matched) {
    if (!company.enabled && !mayTry(db, matched.user)) return closed;
    db.query("DELETE FROM company_match WHERE company_id = ? AND email = ?").run(company.id, address);
    return { action: "link", userId: matched.user, profile: "preserve" };
  }
  if (!company.enabled) return closed;
  if (db.query("SELECT 1 FROM user WHERE lower(email) = ?").get(address)) return reject("has_account", `This e-mail has an account already. Sign in as you usually do, then connect ${company.name} from your profile.`);
  const isInvited = db.query("SELECT 1 FROM invite WHERE email = ? AND used_at IS NULL AND expires > ?").get(address, Date.now()) !== null;
  if (company.newcomers.let === "none" && !isInvited) return reject("not_invited", "You have no account here yet. Ask an owner to invite you.");
  return { action: "continue" };
}

const giftOf = ({ role, project, environments }: { role: string; project: string | null; environments: string[] | null }): Gift => ({ role, on: { project, environments: environments && new Set(environments) } satisfies Scope });
/** What everyone new from this company starts with. */
export const welcomeGift = (db: Database, id: string): Gift | undefined => {
  const { newcomers } = companyNamed(db, id);
  return newcomers.let === "everyone" && newcomers.gift ? giftOf(newcomers.gift) : undefined;
};

/** What came of the last try from Settings: who came back, and why they were turned away. `code` is null when they got in. */
export type Tried = { at: number; code: string | null; why: string | null; cameAs: string | null };
/** Someone who may set it up goes to try it. The id comes back with them, and says that this return is theirs. What the try before gave stays until then. */
export function startTry(db: Database, company: string) {
  const id = crypto.randomUUID();
  db.query("INSERT INTO company_try (company_id, id) VALUES (?, ?) ON CONFLICT (company_id) DO UPDATE SET id = excluded.id").run(company, id);
  return id;
}
/** Counts once. Only a try started above does: a stranger who is turned away changes nothing. */
export const endTry = (db: Database, company: string, id: string, { code, why, cameAs }: Omit<Tried, "at">) => void db.query("UPDATE company_try SET id = NULL, at = ?, code = ?, why = ?, came_as = ? WHERE company_id = ? AND id = ?").run(Date.now(), code, why, cameAs, company, id);
export function lastTry(db: Database, by: Doer, company: string) {
  administer(by.access, "sign-in:manage");
  return db.query<Tried, [string]>("SELECT at, code, why, came_as AS cameAs FROM company_try WHERE company_id = ? AND at IS NOT NULL").get(company);
}

/** An owner came in through it, so it works. */
export const noteProof = (db: Database, id: string, user: string) => void (owners(db).includes(user) && db.query("UPDATE company_sign_in SET proven_at = ? WHERE id = ?").run(Date.now(), id));

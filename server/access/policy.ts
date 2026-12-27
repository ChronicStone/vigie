import { type Database } from "bun:sqlite";
import { HttpError } from "../lib/http-error.ts";
import { provenCompanies } from "./company.ts";
import { can } from "./can.ts";
import { administer } from "./door.ts";
import { canBeHeldBy, type OrganisationPermission, organisationPermissions } from "./permissions.ts";
import { accessOfPerson, ORG, type OrgPolicy, owners, policyOf } from "./store.ts";
import { type Session, type Through } from "./sessions.ts";
import { type Access, type Doer } from "./types.ts";

/** Who may change each rule. How long the audit log is kept is for owners, because it covers everyone else. */
export const RULE_RIGHT: Record<keyof OrgPolicy, OrganisationPermission> = {
  twoFactor: "sign-in:manage",
  twoFactorGraceDays: "sign-in:manage",
  signIn: "sign-in:manage",
  sessionDays: "sign-in:manage",
  tokenMaxDays: "sign-in:manage",
  agents: "agents:manage",
  agentMaxDays: "agents:manage",
  auditDays: "owners:manage",
  sharing: "sign-in:manage",
  shareMaxDays: "sign-in:manage",
};
const DAYS: Partial<Record<keyof OrgPolicy, readonly [least: number, most: number]>> = { twoFactorGraceDays: [0, 90], sessionDays: [1, 90], tokenMaxDays: [1, 3650], agentMaxDays: [1, 365], auditDays: [30, 3650], shareMaxDays: [1, 365] };

/** `session`: how whoever changes them came in. Absent in local mode, where nobody signs in. */
export function setPolicy(db: Database, by: Doer & { session?: Session }, change: Partial<OrgPolicy>) {
  const before = policyOf(db);
  const next = { ...before, ...change };
  const fields = (Object.keys(change) as (keyof OrgPolicy)[]).filter((field) => next[field] !== before[field]);
  for (const field of fields) {
    administer(by.access, RULE_RIGHT[field]);
    const [least, most] = DAYS[field] ?? [];
    const days = next[field];
    if (least !== undefined && typeof days === "number" && (!Number.isInteger(days) || days < least || days > most!)) throw new HttpError(400, `Choose between ${least} and ${most} days.`);
  }
  const { principal } = by.access;
  if (fields.includes("twoFactor") && next.twoFactor !== "optional" && by.session && principal.type === "person" && !hasShownSecond(db, { user: principal.userId, from: by.session.from })) throw new HttpError(409, "Turn on two-factor for yourself first, so that it cannot keep you out.");
  db.transaction(() => {
    if (fields.includes("signIn") && next.signIn === "company-only") closeOtherWays(db);
    if (fields.includes("sessionDays")) db.query("UPDATE session SET expiresAt = ?1 WHERE expiresAt > ?1").run(asStored(Date.now() + next.sessionDays * DAY));
    // Everyone gets the whole delay again, counted from their next visit.
    if (fields.includes("twoFactor") || fields.includes("twoFactorGraceDays")) db.query("UPDATE member SET two_factor_due = NULL").run();
    db.query("UPDATE org SET policy = ? WHERE id = ?").run(JSON.stringify(next), ORG);
  })();
  return { before, after: next };
}

const DAY = 86_400_000;
/** better-auth writes its dates as text. */
export const asStored = (at: number) => new Date(at).toISOString();

/** Owners who can come back with a password when the company's sign-in is down. */
export const hasWayBack = (db: Database, user: string) => owners(db).includes(user) && db.query("SELECT 1 FROM user u JOIN account a ON a.userId = u.id AND a.providerId = 'credential' WHERE u.id = ? AND u.twoFactorEnabled = 1").get(user) !== null;

function closeOtherWays(db: Database) {
  const companies = provenCompanies(db);
  if (!companies.length) throw new HttpError(409, "First, an owner has to sign in through the company. It counts for an hour.");
  const spared = owners(db).filter((id) => hasWayBack(db, id));
  if (!spared.length) throw new HttpError(409, "Keep a way back in: at least one owner needs a password and two-factor, for the day the company's sign-in is down.");
  const inside = db.query<{ id: string }, []>("SELECT id FROM company_sign_in WHERE enabled = 1").all().map(({ id }) => id);
  const list = (values: readonly string[]) => values.map(() => "?").join(", ");
  db.query(`DELETE FROM session WHERE coalesce(through, '') NOT IN (${list(inside)}) AND userId NOT IN (${list(spared)})`).run(...inside, ...spared);
}

/** Whether this person may come in this way. An owner with a way back always may. */
export function mayComeThrough(db: Database, user: string, through: Through) {
  if (policyOf(db).signIn === "any" || !["password", "app"].includes(through)) return true;
  return through === "password" && hasWayBack(db, user);
}

/** An agent works for someone who is not there. It counts as coming in the best way they have. */
export function bestWayOf(db: Database, user: string): Through {
  const company = db.query<{ id: string }, [string]>("SELECT c.id FROM company_sign_in c JOIN account a ON a.providerId = c.id WHERE a.userId = ? AND c.second_factor = 1 AND c.enabled = 1").get(user);
  return company?.id ?? "password";
}

const ADMINISTRATION = organisationPermissions.filter((permission) => !canBeHeldBy(permission, "machine"));
/** Who the rule "admins" is about. */
export const isAdmin = (access: Access) => ADMINISTRATION.some((permission) => can(access, permission));

type Visitor = { user: string; from: Through; access: Access };
/**
 * Whether this session showed a second factor. Vigie asks for its code after a password only, so any other way in counts
 * when that side asks for one itself.
 */
const hasShownSecond = (db: Database, { user, from }: Omit<Visitor, "access">) =>
  from === "password" ? db.query("SELECT 1 FROM user WHERE id = ? AND twoFactorEnabled = 1").get(user) !== null : db.query("SELECT 1 FROM company_sign_in WHERE id = ? AND second_factor = 1").get(from) !== null;

/** The same for whoever a program works for. The rule on two-factor holds for what is done in their name, too. */
export function twoFactorOf(db: Database, user: string, now = Date.now()) {
  const isKnown = db.query("SELECT 1 FROM user WHERE id = ?").get(user) !== null;
  return isKnown ? twoFactorBy(db, { user, from: bestWayOf(db, user), access: accessOfPerson(db, user, now) }, now) : null;
}

/** When someone must have two-factor by, or null when nothing is asked of them. The delay starts on their first visit after the rule. */
export function twoFactorBy(db: Database, visitor: Visitor, now = Date.now()) {
  const { twoFactor, twoFactorGraceDays } = policyOf(db);
  if (twoFactor === "optional" || (twoFactor === "admins" && !isAdmin(visitor.access)) || hasShownSecond(db, visitor)) return null;
  const known = db.query<{ due: number | null }, [string]>("SELECT two_factor_due AS due FROM member WHERE user_id = ?").get(visitor.user)?.due;
  if (known) return known;
  const due = now + twoFactorGraceDays * DAY;
  db.query("INSERT INTO member (user_id, two_factor_due) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET two_factor_due = excluded.two_factor_due").run(visitor.user, due);
  return due;
}

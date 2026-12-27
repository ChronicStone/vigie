import { type Database } from "bun:sqlite";
import { holdsAcross } from "./can.ts";
import { checkGift, type Gift, keepingAnOwner } from "./grants.ts";
import { Refused } from "./refused.ts";
import { OWNER } from "./roles.ts";
import { endSession } from "./sessions.ts";
import { addGrant, DEFAULT_PROJECT, heldAccessOfPerson, owners } from "./store.ts";
import { type Doer, EVERYWHERE, type Scope } from "./types.ts";

const INVITE_DAYS = 7;
const hashOf = (secret: string) => new Bun.CryptoHasher("sha256").update(secret).digest("hex");
const cleanEmail = (text: string) => text.trim().toLowerCase();
const scopeOf = (row: { project: string | null; environments: string | null }): Scope => ({ project: row.project, environments: row.environments === null ? null : new Set(JSON.parse(row.environments) as string[]) });

function mustManagePeople(by: Doer) {
  if (!holdsAcross(by.access, "people:manage", EVERYWHERE)) throw new Refused("You cannot manage people here.", "people:manage");
}

/**
 * A link that works once. Only its hash is stored, so a stolen database opens nothing. Without a gift, the person gets
 * an account that sees nothing until someone gives them access.
 */
export function invite(db: Database, by: Doer, email: string, gift: Omit<Gift, "expires"> | null) {
  mustManagePeople(by);
  const given = gift && checkGift(db, by, "person", gift);
  const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const now = Date.now();
  db.transaction(() => {
    db.query("DELETE FROM invite WHERE email = ? AND used_at IS NULL").run(cleanEmail(email));
    db.query("INSERT INTO invite (id, token_hash, email, role_id, project_id, environments, invited_by, at, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      crypto.randomUUID(), hashOf(secret), cleanEmail(email), given?.role ?? null, given?.on.project ?? null, given?.on.environments ? JSON.stringify([...given.on.environments]) : null, by.name, now, now + INVITE_DAYS * 86_400_000,
    );
  })();
  return secret;
}

/** Who it is for, who made it, and the project it opens: the first one when it opens them all. */
export const invitationFor = (db: Database, secret: string) => db.query<{ email: string; by: string; to: string }, [string, string, number]>("SELECT i.email, i.invited_by AS by, p.name AS \"to\" FROM invite i JOIN project p ON p.id = coalesce(i.project_id, ?) WHERE i.token_hash = ? AND i.used_at IS NULL AND i.expires > ?").get(DEFAULT_PROJECT, hashOf(secret), Date.now());

export type Invitation = { id: string; email: string; role: string | null; expires: number };
export const invitations = (db: Database) => db.query<Invitation, [number]>("SELECT i.id, i.email, r.name AS role, i.expires FROM invite i LEFT JOIN role r ON r.id = i.role_id WHERE i.used_at IS NULL AND i.expires > ? ORDER BY i.at DESC").all(Date.now());

export function cancelInvitation(db: Database, by: Doer, id: string) {
  mustManagePeople(by);
  db.query("DELETE FROM invite WHERE id = ? AND used_at IS NULL").run(id);
}

/** How someone got their account. A company's sign-in vouches for an e-mail; typing one proves nothing, so there the link itself is needed. */
export type Arrival = { as: "first owner" } | { as: "stranger"; link: string } | { as: "vouched for"; email: string; gift?: Gift };
type Invited = { id: string; role: string | null; project: string | null; environments: string | null; by: string };

/** Someone just got an account. The first owner has everything, someone invited has what was promised, and anyone else has nothing yet. */
export function welcome(db: Database, user: string, arrival: Arrival) {
  db.transaction(() => {
    db.query("INSERT INTO member (user_id) VALUES (?)").run(user);
    if (arrival.as === "first owner") return void addGrant(db, { to: { user }, role: OWNER, source: "manual" });
    const [column, value] = arrival.as === "stranger" ? ["token_hash", hashOf(arrival.link)] : ["email", cleanEmail(arrival.email)];
    const invited = db.query<Invited, [string, number]>(`SELECT id, role_id AS role, project_id AS project, environments, invited_by AS by FROM invite WHERE ${column} = ? AND used_at IS NULL AND expires > ?`).get(value!, Date.now());
    // What everyone from their company starts with. An invitation made for them says more.
    if (!invited) return void (arrival.as === "vouched for" && arrival.gift && addGrant(db, { to: { user }, ...arrival.gift, source: "manual" }));
    db.query("UPDATE invite SET used_at = ? WHERE id = ?").run(Date.now(), invited.id);
    if (invited.role) addGrant(db, { to: { user }, role: invited.role, on: scopeOf(invited), source: "manual", by: invited.by });
  })();
}

export type Member = { id: string; name: string; email: string; role: string | null; disabled: boolean; lastSeen: string | number | null };
/** `role` is the widest one given by hand. Someone with none is waiting for access, or has it through a team. */
export const members = (db: Database) =>
  db
    .query<Omit<Member, "disabled"> & { disabled: number }, []>(
      `SELECT u.id, u.name, u.email, m.disabled_at IS NOT NULL AS disabled,
              (SELECT g.role_id FROM access_grant g JOIN role r ON r.id = g.role_id WHERE g.user_id = u.id
               ORDER BY json_array_length(r.permissions) DESC, g.created_at LIMIT 1) AS role,
              (SELECT max(s.updatedAt) FROM session s WHERE s.userId = u.id) AS lastSeen
       FROM user u LEFT JOIN member m ON m.user_id = u.id ORDER BY u.createdAt`,
    )
    .all()
    .map((member): Member => ({ ...member, disabled: Boolean(member.disabled) }));

export const hasOwner = (db: Database) => owners(db).length > 0;

/** For someone waiting for access: who can give it. */
export const whoToAsk = (db: Database) => owners(db).slice(0, 3).map((id) => db.query<{ name: string; email: string }, [string]>("SELECT name, email FROM user WHERE id = ?").get(id)!);

export const isDisabled = (db: Database, id: string) => db.query("SELECT 1 FROM member WHERE user_id = ? AND disabled_at IS NOT NULL").get(id) !== null;

function mustManage(db: Database, by: Doer, id: string) {
  mustManagePeople(by);
  if (holdsAcross(heldAccessOfPerson(db, id), "owners:manage", EVERYWHERE) && !holdsAcross(by.access, "owners:manage", EVERYWHERE)) throw new Refused("Only an owner can do this to another owner.", "owners:manage");
}

/** Whoever can choose someone's password can become them, so this takes every right that person has. */
export function mustOutrank(db: Database, by: Doer, id: string) {
  mustManage(db, by, id);
  const beyond = heldAccessOfPerson(db, id).allowances.some((held) => [...held.permissions].some((permission) => !holdsAcross(by.access, permission, held)));
  if (beyond) throw new Refused("This person can do more than you, so ask an owner.", "owners:manage");
}

/** From here on their password alone lets them in, until they set up another one. */
export const forgetSecondFactor = (db: Database, id: string) => db.transaction(() => {
  db.query("DELETE FROM twoFactor WHERE userId = ?").run(id);
  db.query("UPDATE user SET twoFactorEnabled = 0 WHERE id = ?").run(id);
})();
/** For somebody who lost their phone. It opens a door that they had closed, so only an owner does it, and to somebody else. */
export const mayForgetSecondFactor = (by: Doer & { id?: string }, id: string) => by.id !== id && holdsAcross(by.access, "owners:manage", EVERYWHERE);

export function endSessions(db: Database, by: Doer, id: string) {
  mustManage(db, by, id);
  db.query("DELETE FROM session WHERE userId = ?").run(id);
}

export function endOneSession(db: Database, by: Doer, id: string, session: string) {
  mustManage(db, by, id);
  endSession(db, id, session);
}

/** Signs someone out and keeps them out. Their access comes back as it was when they are let in again. */
export const setDisabled = (db: Database, by: Doer, id: string, disabled: boolean) =>
  keepingAnOwner(db, () => {
    mustManage(db, by, id);
    db.query("INSERT INTO member (user_id, disabled_at, disabled_by) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET disabled_at = excluded.disabled_at, disabled_by = excluded.disabled_by").run(id, disabled ? Date.now() : null, disabled ? by.name : null);
    if (disabled) db.query("DELETE FROM session WHERE userId = ?").run(id);
  });

/** Everything of theirs in this database goes with them: sessions, sign-ins, teams and access. */
export const removePerson = (db: Database, by: Doer, id: string) =>
  keepingAnOwner(db, () => {
    mustManage(db, by, id);
    db.query("DELETE FROM user WHERE id = ?").run(id);
  });

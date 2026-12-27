import { type Database } from "bun:sqlite";
import { HttpError } from "../lib/http-error.ts";

/** How a session began: "password", "app" for the application's own sign-in, or a company's id. */
export type Through = string;
/** The session a request came with. */
export type Session = { id: string; from: Through; at: number };

/** Its token stays on the server: whoever reads this list could otherwise use another session. */
export type OwnSession = { id: string; from: Through; ip: string | null; userAgent: string | null; began: string; seen: string; isThis: boolean };

export const sessionsOf = (db: Database, user: string, current: string | undefined): OwnSession[] =>
  db
    .query<Omit<OwnSession, "isThis">, [string, string]>(
      `SELECT id, coalesce(through, 'password') AS "from", nullif(ipAddress, '') AS ip, nullif(userAgent, '') AS userAgent, createdAt AS began, updatedAt AS seen
       FROM session WHERE userId = ? AND expiresAt > ? ORDER BY updatedAt DESC`,
    )
    .all(user, new Date().toISOString())
    .map((session) => ({ ...session, isThis: session.id === current }));

export function endSession(db: Database, user: string, id: string) {
  if (!db.query("DELETE FROM session WHERE id = ? AND userId = ?").run(id, user).changes) throw new HttpError(404, "This session has ended already.");
}
export const endOtherSessions = (db: Database, user: string, current: string) => db.query("DELETE FROM session WHERE userId = ? AND id != ?").run(user, current).changes;

const FRESH_MS = 10 * 60_000;
/** The screen looks for this sentence, asks the person to sign in, and tries again. */
export const SIGN_IN_AGAIN = "Sign in again to do this.";
/** Long enough to go to one's company and back, and too short for a sign-in made for something else. */
export const FOR_THIS_MS = 2 * 60_000;
/** For what would let someone else keep a door open: a screen left unlocked is not enough. Local mode has no sessions. */
export function justSignedIn({ session }: { session?: Session }, within = FRESH_MS) {
  if (session && Date.now() - session.at > within) throw new HttpError(403, SIGN_IN_AGAIN);
}

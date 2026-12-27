import { endOtherSessions, endSession, sessionsOf } from "../access/sessions.ts";
import { audit } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { type Actor } from "./http.ts";

/** Where someone is signed in. Local mode has nobody signed in. */
export const mySessions = ({ id, session }: Actor) => (session ? sessionsOf(authDb, id, session.id) : []);

export function endMySession(id: string, actor: Actor) {
  endSession(authDb, actor.id, id);
  audit(actor, "Ended one of their sessions");
  return { ok: true };
}

export function endMyOtherSessions(actor: Actor) {
  const ended = actor.session ? endOtherSessions(authDb, actor.id, actor.session.id) : 0;
  audit(actor, "Ended their other sessions", { changes: { sessions: { before: ended, after: 0 } } });
  return { ended };
}

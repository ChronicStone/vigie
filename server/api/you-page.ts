import { agentsOf } from "../access/agents.ts";
import { companies, isOpen } from "../access/company.ts";
import { policyOf } from "../access/store.ts";
import { auth } from "../auth.ts";
import { config } from "../config.ts";
import { audit, changed } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { type Actor, HttpError } from "./http.ts";
import { cameThrough, mySelf } from "./people-page.ts";
import { mySessions } from "./sessions.ts";

/** Only how many are left ever leaves the server. */
async function codesLeft(userId: string) {
  const { backupCodes } = await auth.api.viewBackupCodes({ body: { userId } }).catch(() => ({ backupCodes: [] as string[] }));
  return backupCodes.length;
}

/** When they chose the password they have, and whether it is the first one. Nothing but a new password writes this row. */
function passwordOf(userId: string) {
  const kept = authDb.query<{ since: string; first: string }, [string]>("SELECT updatedAt AS since, createdAt AS first FROM account WHERE userId = ? AND providerId = 'credential'").get(userId);
  if (!kept) return null;
  const [at, first] = [Date.parse(kept.since), Date.parse(kept.first)];
  // An account is made with two clocks, read one after the other.
  return { at, isFirst: at - first < 1000 };
}

/** Someone's own account: who they are, how they get in, where they are signed in, and the agents that act for them. */
export async function youPage(actor: Actor) {
  const me = mySelf(actor);
  const known = new Set(me.companies.map(({ id }) => id));
  const offered = me.signedIn ? companies(authDb).filter(isOpen).map(({ id, name, domains }) => ({ id, name, domains, connected: known.has(id), seen: known.has(id) ? cameThrough(actor.id, id) : null })) : [];
  const isByServer = me.signedIn && authDb.query("SELECT 1 FROM account WHERE userId = ? AND providerId = 'app'").get(actor.id) !== null;
  return {
    ...me,
    companies: offered,
    /** The company that the server names, when they come in through it. */
    byServer: isByServer ? { name: config.auth.oidcName, seen: cameThrough(actor.id, "app") } : null,
    password: passwordOf(actor.id),
    codesLeft: me.twoFactor ? await codesLeft(actor.id) : 0,
    /** When a rule asks them to turn it on by. */
    twoFactorBy: actor.twoFactorBy ?? null,
    byCompanyOnly: policyOf(authDb).signIn === "company-only",
    sessions: mySessions(actor),
    agents: me.signedIn ? agentsOf(authDb, actor).filter(({ person }) => person.id === actor.id) : [],
  };
}

export function changeMyName(name: string, actor: Actor) {
  const { principal } = actor.access;
  if (principal.type !== "person" || actor.through !== "app") throw new HttpError(403, "Only someone signed in can change their name.");
  const before = authDb.query<{ name: string }, [string]>("SELECT name FROM user WHERE id = ?").get(principal.userId);
  if (!before) throw new HttpError(404, "This account no longer exists.");
  authDb.query("UPDATE user SET name = ?, updatedAt = ? WHERE id = ?").run(name, new Date().toISOString(), principal.userId);
  audit(actor, "Changed their name", { target: { type: "person", id: principal.userId, name }, changes: changed(before, { name }) });
  return { ok: true };
}

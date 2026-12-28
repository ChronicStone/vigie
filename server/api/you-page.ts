import { agentsOf } from "../access/agents.ts";
import { companies, isOpen } from "../access/company.ts";
import { heldByPerson } from "../access/grants.ts";
import { policyOf } from "../access/store.ts";
import { auth } from "../auth.ts";
import { config } from "../config.ts";
import { audit, changed } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { channelsPage } from "./channels-page.ts";
import { type Actor, HttpError } from "./http.ts";
import { mySelf } from "./people-page.ts";
import { mySessions } from "./sessions.ts";

/** Only how many are left ever leaves the server. */
async function codesLeft(userId: string) {
  const { backupCodes } = await auth.api.viewBackupCodes({ body: { userId } }).catch(() => ({ backupCodes: [] as string[] }));
  return backupCodes.length;
}

/** The channels that write to this person, and how many alerts tell each. Alone on their own machine, every one does. */
function reaching(email: string) {
  const { channels, alerts } = channelsPage();
  return channels.filter(({ kind, to }) => config.mode === "local" || (kind === "email" && to.toLowerCase() === email.toLowerCase())).map(({ id, name, last, refused }) => ({ id, name, last, isRefused: refused !== null, alerts: alerts.filter(({ tells }) => tells.includes(name)).length }));
}

/** Someone's own account: who they are, what they may do, how they get in, where they are signed in, what reaches them, and the agents that act for them. */
export async function youPage(actor: Actor) {
  const me = mySelf(actor);
  const known = new Set(me.companies.map(({ id }) => id));
  const offered = me.signedIn ? companies(authDb).filter(isOpen).map(({ id, name }) => ({ id, name, connected: known.has(id) })) : [];
  return {
    ...me,
    /** Each role they hold, and the team that gives it when it is not theirs. */
    roles: me.signedIn ? heldByPerson(authDb, actor.id).map(({ role, holder }) => ({ name: role.name, team: holder.type === "team" ? holder.name : null })) : [],
    reaches: reaching(me.email),
    companies: offered,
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

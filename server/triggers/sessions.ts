import { accessOfPerson } from "../access/store.ts";
import { agentAccess, localAccess } from "../access/can.ts";
import { allowedIn } from "../access/agents.ts";
import { twoFactorOf } from "../access/policy.ts";
import { type ProjectPermission } from "../access/permissions.ts";
import { type Access } from "../access/types.ts";
import { type Actor } from "../api/http.ts";
import { config } from "../config.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { type AgentChannel, type Rights } from "./model.ts";

/** What an agent did, from its start to its end. */
export type Session = {
  id: string; project_id: string; environment: string; trigger_id: string | null; happening_id: number | null;
  kind: string; about_kind: "issue" | "alert" | "test"; about: string; channel_id: string; agent: string; acts_for: string; rights: string;
  created_at: number; tries: number; next_try: number | null; refused: string | null; sent_at: number | null; heard_at: number | null; last_at: number | null; ended_at: number | null;
  state: State | null; says: string | null; pull: number | null; pull_url: string | null; thread_url: string | null; file: string | null; diff: string | null;
};
/** What says where it stands. */
type Told = Pick<Session, "about" | "agent" | "state" | "refused" | "sent_at" | "heard_at" | "ended_at" | "pull" | "pull_url">;
/** The last session about each issue, without what it wrote: a diff is long, and a list has many. */
export const lastOnIssues = (environment: string) => readable().query<Told, [string]>("SELECT about, agent, state, refused, sent_at, heard_at, ended_at, pull, pull_url, max(created_at) FROM agent_session WHERE about_kind = 'issue' AND environment = ? GROUP BY about ORDER BY max(created_at)").all(environment);
/** What an agent says of itself. The last four end its session. */
export const STATES = ["working", "tested", "fix", "no cause", "no fix", "needs you"] as const;
export type State = (typeof STATES)[number];
export const ENDS: readonly State[] = ["fix", "no cause", "no fix", "needs you"];

const MINUTE = 60_000;
/** From its first call. */
export const KEY_LIVES = 120 * MINUTE;
/** Accepted by the other program, and not a word: its machine may be asleep. The next one no longer waits for it. */
export const SILENT = 10 * MINUTE;
/** An agent called four hours late finds another world. */
export const TOO_LATE = 240 * MINUTE;

export const WAYS = { working: "Working", tested: "Working", fix: "Fix ready", "no cause": "No cause", "no fix": "No fix needed", "needs you": "Needs you" } as const satisfies Record<State, string>;
/** The one or two words for where it stands. `bad`: someone has to look at the agent, not at the issue. */
export function standsAt(session: Told, now = Date.now()): { word: string; bad?: true } {
  if (session.refused) return { word: `Refused, ${session.refused}`, bad: true };
  if (session.state && session.ended_at) return { word: WAYS[session.state] };
  if (session.ended_at || (session.heard_at && now - session.heard_at > KEY_LIVES)) return { word: "Stopped" };
  if (session.heard_at) return { word: "Working" };
  if (session.sent_at) return now - session.sent_at > SILENT ? { word: "Silent", bad: true } : { word: "Sent" };
  return { word: "Waiting" };
}

export type Result = { word: string; bad?: true; pull?: number; url?: string; release?: string };
/** What came of it: its own word, until what it did is out and holds. */
export function resultOf(one: Told, isResolved: boolean, now: number): Result {
  const stands = standsAt(one, now);
  const pull = one.pull && one.pull_url ? { pull: one.pull, url: one.pull_url } : {};
  if (one.state !== "fix" || !one.ended_at) return { ...stands, ...pull };
  const fix = one.pull && readable().query<{ version: string; state: string }, [number, string]>("SELECT version, state FROM github_fix WHERE number = ? AND issue = ?").get(one.pull, one.about);
  if (fix && fix.state === "came back") return { word: "Came back", release: fix.version };
  if (isResolved) return { word: "Fixed", ...(fix ? { release: fix.version } : pull) };
  return { ...stands, ...pull };
}

const inUse = db.query<Session, { $channel: string; $lives: number; $silent: number }>(`SELECT * FROM agent_session WHERE channel_id = $channel AND ended_at IS NULL AND refused IS NULL
  AND (heard_at > $lives OR (heard_at IS NULL AND sent_at > $silent) OR (sent_at IS NULL AND next_try IS NOT NULL)) ORDER BY created_at LIMIT 1`);
/** The session an agent is busy with. The next one starts after it. Whose call a call is, the call says: see `actorOfSession`. */
export const busyWith = (channel: string, now = Date.now()) => inUse.get({ $channel: channel, $lives: now - KEY_LIVES, $silent: now - SILENT });

export type NewSession = { project: string; environment: string; trigger: string | null; happening: number | null; kind: string; about: { kind: Session["about_kind"]; id: string }; agent: Pick<AgentChannel, "id" | "name">; actsFor: string; rights: Rights };
export function openSession({ project, environment, trigger, happening, kind, about, agent, actsFor, rights }: NewSession, now = Date.now()) {
  const id = `ses_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
  db.query("INSERT INTO agent_session (id, project_id, environment, trigger_id, happening_id, kind, about_kind, about, channel_id, agent, acts_for, rights, created_at, next_try) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, project, environment, trigger, happening, kind, about.kind, about.id, agent.id, agent.name, actsFor, JSON.stringify(rights), now, now);
  return session(id)!;
}
const one = db.query<Session, [string]>("SELECT * FROM agent_session WHERE id = ?");
export const session = (id: string) => one.get(id);
export const isSession = ({ principal }: Access) => principal.type === "agent" && principal.grantId.startsWith("ses_");

/** The person an agent acts for, as they may act now. On someone's own machine there is one. */
export const LOCAL = "local";
export function accessFor(person: string, now = Date.now()): Access {
  return person === LOCAL && config.mode === "local" ? localAccess() : accessOfPerson(authDb, person, now);
}
const PERMISSIONS: Record<keyof Rights, readonly ProjectPermission[]> = { names: ["personal-data:read"], requeue: ["tasks:act"], edit: ["issues:write", "alerts:write"] };

const KEY = "vs_";
const hash = (secret: string) => new Bun.CryptoHasher("sha256").update(secret).digest("hex");
export function newKey() {
  const secret = `${KEY}${Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex")}`;
  return { secret, hash: hash(secret) };
}
export const isAgentKey = (secret: string) => secret.startsWith(KEY);
const owner = db.query<{ id: string; name: string }, [string]>("SELECT id, name FROM channels WHERE key_hash = ?");

export type KeyHolder = { id: string; name: string };
/** The agent a key was given to. That alone opens nothing: see `actorOfSession`. */
export const holderOfKey = (secret: string): KeyHolder | null => owner.get(hash(secret));

const actorFor = (holder: KeyHolder, { id, project_id, environment, acts_for }: Pick<Session, "id" | "project_id" | "environment" | "acts_for">, rights: Rights, now: number): Actor => {
  const asked = new Set<ProjectPermission>(["telemetry:read", ...(Object.keys(PERMISSIONS) as (keyof Rights)[]).flatMap((right) => (rights[right] ? PERMISSIONS[right] : []))]);
  const allowed = new Set(allowedIn(authDb, holder.id)(project_id).filter((right) => asked.has(right)));
  const access = agentAccess({ userId: acts_for, grantId: id, clientId: holder.id }, accessFor(acts_for, now).allowances, [{ project: project_id, environments: new Set([environment]), permissions: allowed }]);
  return { id, name: holder.name, access, through: "mcp", twoFactorBy: twoFactorOf(authDb, acts_for, now) };
};

/**
 * Who calls: this session of this agent, which the call names itself. A machine that slept wakes several agents up at once,
 * long after another one began, and all have the same key: only what started each of them says which one it is.
 * Null: it is not one of its own, or it is over.
 */
export function actorOfSession(holder: KeyHolder, id: string, now = Date.now()): Actor | null {
  const open = session(id);
  if (!open || open.channel_id !== holder.id || open.ended_at || open.refused) return null;
  if (now - (open.heard_at ?? open.sent_at ?? now) > (open.heard_at ? KEY_LIVES : TOO_LATE)) return null;
  // Its program may work first and answer after. That it calls says that it took the start.
  db.query("UPDATE agent_session SET heard_at = coalesce(heard_at, ?1), last_at = ?1, sent_at = coalesce(sent_at, ?1), next_try = NULL, state = coalesce(state, 'working') WHERE id = ?2").run(now, id);
  db.query("UPDATE channels SET heard_at = ? WHERE id = ?").run(now, holder.id);
  return actorFor(holder, open, JSON.parse(open.rights) as Rights, now);
}

const givenTo = db.query<{ rights: string }, [string, string, number]>(`SELECT t.rights FROM triggers t JOIN channels c ON c.id = ? AND c.project_id = t.project_id WHERE t.rights IS NOT NULL AND t.is_on = 1 AND EXISTS (SELECT 1 FROM json_each(t.tells) WHERE value = c.name)
  UNION ALL SELECT rights FROM agent_session WHERE channel_id = ? AND ended_at IS NULL AND refused IS NULL AND created_at > ?`);
/** Whether some session of this agent could have a right: what the list of its tools goes by, before it says which one it is. */
export function rightsEver(holder: KeyHolder, now = Date.now()): Rights {
  const all = givenTo.all(holder.id, holder.id, now - TOO_LATE - KEY_LIVES).map(({ rights }) => JSON.parse(rights) as Rights);
  return { names: all.some(({ names }) => names), requeue: all.some(({ requeue }) => requeue), edit: all.some(({ edit }) => edit) };
}

export type Report = { state: State; says?: string; pull?: string; thread?: string; file?: string; diff?: string };
const numberOf = (address: string | undefined) => Number(/\/(?:pull|merge_requests|pull-requests)\/(\d+)/.exec(address ?? "")?.[1]) || null;
/** What it says of itself. A test it ran does not change where it stands, and an end is an end. */
export function noteReport(id: string, { state, says = "", pull, thread, file, diff }: Report, now = Date.now()) {
  db.transaction(() => {
    db.query("INSERT INTO agent_report (session_id, at, state, says) VALUES (?, ?, ?, ?)").run(id, now, state, says);
    db.query(`UPDATE agent_session SET state = ?, says = coalesce(nullif(?, ''), says), pull = coalesce(?, pull), pull_url = coalesce(?, pull_url), thread_url = coalesce(?, thread_url), file = coalesce(?, file), diff = coalesce(?, diff), ended_at = ? WHERE id = ?`)
      .run(state, state === "tested" ? "" : says, numberOf(pull), pull ?? null, thread ?? null, file ?? null, diff ?? null, ENDS.includes(state) ? now : null, id);
  })();
}

/**
 * Whoever changes where an agent is, what it is told or its key holds that agent from then on. So it acts for them, and no
 * longer for the person who turned it on: nobody gets the rights of a colleague by changing an address.
 */
export const heldBy = (person: string, { id, project, name }: { id: string; project: string; name: string }) =>
  db.transaction(() => {
    db.query("UPDATE triggers SET acts_for = ? WHERE project_id = ? AND acts_for IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(tells) WHERE value = ?)").run(person, project, name);
    db.query("UPDATE agent_session SET acts_for = ? WHERE channel_id = ? AND ended_at IS NULL").run(person, id);
  })();

/** Takes its key back. Its own program goes on, without Vigie. */
export const endSession = (id: string, now = Date.now()) => void db.query("UPDATE agent_session SET ended_at = coalesce(ended_at, ?), next_try = NULL WHERE id = ?").run(now, id);
const KEPT = 90 * 86_400_000;
export const forgetSessions = (now = Date.now()) => {
  db.query("DELETE FROM agent_session WHERE created_at < ?").run(now - KEPT);
  db.query("DELETE FROM trigger_look WHERE at < ?").run(now - KEPT);
};

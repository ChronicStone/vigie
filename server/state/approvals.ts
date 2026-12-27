import { type Permission, type ProjectPermission } from "../access/permissions.ts";
import { type Access, type Place } from "../access/types.ts";
import type { Json } from "../../sdk/v1.ts";
import { HttpError } from "../lib/http-error.ts";
import { oneLine } from "../lib/as-name.ts";
import { audit, type Comer } from "./audit.ts";
import { can } from "../access/can.ts";
import { isSession, session } from "../triggers/sessions.ts";
import { authDb } from "./auth-db.ts";
import { db } from "./db.ts";

/**
 * An agent may ask for a change, and the person it acts for decides. A yes is for one tool with exactly these arguments
 * in one place, works once, and for ten minutes. Asking with anything else is another request.
 */
export type Asked = {
  tool: string;
  arguments: unknown;
  permission: ProjectPermission;
  place: Required<Place>;
  /** What will change, as the person reads it: "Requeue 14 payment tasks", and which ones. */
  change: { says: string; items?: readonly string[] };
};

/**
 * An agent that Vigie started by itself has nobody beside it, and is gone when somebody answers. So its request waits a
 * day, whoever may make the change answers it, and Vigie makes it.
 */
const A_DAY = 24 * 60;
/** Approved, and waiting for the fix it depends on. */
const FOR_THE_FIX = 14 * A_DAY;

/** "vigie": the person must open Vigie. "window": the agent's own program may put the question to them. */
export type Where = "vigie" | "window";
export type Verdict = { is: "approved" } | { is: "refused" } | { is: "waiting"; id: string; where: Where; expires: number; /** It is of use only once the issue it comes from is fixed. */ after?: string };

const MINUTES = 10;
const MOST_WAITING = 20;
const DAYS_KEPT = 7;

type Status = "waiting" | "approved" | "refused" | "used" | "expired";
type Row = { id: string; agent_grant_id: string; user_id: string; tool: string; arguments: string; permission: ProjectPermission; project_id: string; environment: string; summary: string; status: Status; created_at: number; expires_at: number; decided_at: number | null; session_id: string | null; after_issue: string | null; decided_by: string | null; tried: string | null; outcome: string | null };

const agentIn = ({ principal }: Access) => (principal.type === "agent" ? principal : null);
/** A person who changes something decided to, and a token was given the right to. Only an agent asks. */
export const mustAsk = (access: Access) => agentIn(access) !== null;

/** Two requests are the same whatever order their arguments come in. */
const inOrder = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(inOrder) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, held]) => held !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, held]) => [key, inOrder(held)])) : value;
const digestOf = ({ tool, arguments: args, place }: Asked) => new Bun.CryptoHasher("sha256").update(JSON.stringify([tool, place.project, place.environment, inOrder(args)])).digest("hex");

/** A question in the agent's window is only as reliable as that program, so what matters most is decided in Vigie. */
function whereToAsk(permission: Permission, { project, environment }: Required<Place>): Where {
  const known = authDb.query<{ protected: number }, [string, string]>("SELECT protected FROM environment WHERE project_id = ? AND key = ?").get(project, environment);
  return permission !== "tasks:act" && known?.protected === 0 ? "window" : "vigie";
}

/** What a person agrees to is on one line each, with nothing in it that hides or turns a word around. */
const readable = ({ says, items }: Asked["change"]): Asked["change"] => ({ says: oneLine(says), ...(items && { items: items.map(oneLine) }) });

/** What the person said about this change, asking them when they were not asked yet. A yes is spent by reading it: run the change now. */
export function ask(by: Comer, request: Asked, now = Date.now()): Verdict {
  const asked = { ...request, change: readable(request.change) };
  const agent = agentIn(by.access);
  if (!agent) throw new Error("Only an agent asks for approval.");
  const digest = digestOf(asked);
  const from = isSession(by.access) ? session(agent.grantId) : null;
  const spent = from ? null : db.query<{ id: string }, [number, string, string, number]>("UPDATE approval SET status = 'used', used_at = ? WHERE agent_grant_id = ? AND digest = ? AND status = 'approved' AND expires_at > ? RETURNING id").get(now, agent.grantId, digest, now);
  if (spent) return { is: "approved" };

  const where = whereToAsk(asked.permission, asked.place);
  const known = db.query<Row, [string, string, number]>("SELECT * FROM approval WHERE agent_grant_id = ? AND digest = ? AND status IN ('waiting', 'refused', 'approved') AND expires_at > ? ORDER BY created_at DESC LIMIT 1").get(agent.grantId, digest, now);
  if (known) return known.status === "refused" ? { is: "refused" } : { is: "waiting", id: known.id, where, expires: known.expires_at, ...(known.after_issue && { after: known.after_issue }) };

  const { waiting } = db.query<{ waiting: number }, [string, number]>("SELECT count(*) AS waiting FROM approval WHERE agent_grant_id = ? AND status = 'waiting' AND expires_at > ?").get(agent.grantId, now)!;
  if (waiting >= MOST_WAITING) throw new HttpError(429, `${MOST_WAITING} changes already wait for an answer. Wait for those first.`);
  const id = crypto.randomUUID();
  const expires = now + (from ? A_DAY : MINUTES) * 60_000;
  // Its runs stopped on an error that is still there: run again today, they would stop again.
  const after = from?.about_kind === "issue" && asked.permission === "tasks:act" && isOpenIssue(from.about) ? from.about : null;
  db.query("INSERT INTO approval (id, agent_grant_id, user_id, tool, arguments, digest, permission, project_id, environment, summary, created_at, expires_at, session_id, after_issue) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, agent.grantId, agent.userId, asked.tool, JSON.stringify(asked.arguments ?? {}), digest, asked.permission, asked.place.project, asked.place.environment, JSON.stringify(asked.change), now, expires, from?.id ?? null, after,
  );
  audit(by, "Asked to make a change", { target: { type: "approval", id, name: asked.change.says }, permission: asked.permission, at: asked.place });
  return { is: "waiting", id, where, expires, ...(after && { after }) };
}
const isOpenIssue = (fp: string) => db.query("SELECT 1 FROM issues WHERE fingerprint = ? AND status != 'resolved'").get(fp) !== null;

export type Approval = Pick<Row, "id" | "tool" | "permission"> & {
  agent: { name: string | null; host: string | null };
  arguments: Json;
  place: Required<Place>;
  change: { says: string; items?: string[] };
  status: Status;
  asked: number;
  expires: number;
  /** The session it comes from, and what it was about. */
  session: { id: string; about: string; pull: number | null } | null;
  /** The issue that has to be fixed first. */
  after: string | null;
  outcome: string | null;
};

export function shown(row: Row, now: number): Approval {
  const from = row.session_id ? session(row.session_id) : null;
  const agent = from ? { name: from.agent, host: null } : authDb.query<{ name: string | null; host: string | null }, [string]>("SELECT client_name AS name, client_host AS host FROM agent_grant WHERE id = ?").get(row.agent_grant_id) ?? { name: null, host: null };
  return {
    id: row.id,
    tool: row.tool,
    permission: row.permission,
    agent,
    arguments: JSON.parse(row.arguments) as Json,
    place: { project: row.project_id, environment: row.environment },
    change: JSON.parse(row.summary) as Approval["change"],
    status: (row.status === "waiting" || row.status === "approved") && row.expires_at <= now ? "expired" : row.status,
    asked: row.created_at,
    expires: row.expires_at,
    session: from && { id: from.id, about: from.about, pull: from.pull },
    after: row.after_issue,
    outcome: row.outcome,
  };
}

const personIn = ({ principal }: Access) => (principal.type === "person" ? principal.userId : null);

/** Vigie makes the change with the rights of whoever said yes, so that has to be somebody and not a token. */
const isSomebody = ({ principal }: Access) => principal.type === "person" || principal.type === "local";
const mayAnswer = (access: Access, row: Row) => (row.session_id ? isSomebody(access) && can(access, row.permission, { project: row.project_id, environment: row.environment }) : row.user_id === personIn(access));
/** What this person's agents wait for, and those that started by themselves, the oldest first. */
export const approvalsWaiting = ({ access }: Comer, now = Date.now()) =>
  db.query<Row, [number]>("SELECT * FROM approval WHERE status = 'waiting' AND expires_at > ? ORDER BY created_at").all(now).filter((row) => mayAnswer(access, row)).map((row) => shown(row, now));

/** What agents that started by themselves asked over one issue, the newest first: what waits, what was allowed and what came of it. */
export const approvalsOver = (issue: string, { access }: Comer, now = Date.now()) =>
  db.query<Row, [string]>("SELECT a.* FROM approval a JOIN agent_session s ON s.id = a.session_id WHERE s.about_kind = 'issue' AND s.about = ? AND a.status != 'refused' ORDER BY a.created_at DESC LIMIT 20").all(issue).filter((row) => mayAnswer(access, row)).map((row) => shown(row, now)).filter(({ status }) => status !== "expired");

/** For anyone who may not answer it, it does not exist. */
function mine(id: string, access: Access) {
  const row = db.query<Row, [string]>("SELECT * FROM approval WHERE id = ?").get(id);
  if (!row || !mayAnswer(access, row)) throw new HttpError(404, "This request does not exist, or it was not made for you.");
  return row;
}
export const approval = (id: string, { access }: Comer, now = Date.now()) => shown(mine(id, access), now);

function settle(row: Row, yes: boolean, by: Comer, now: number) {
  // Counted again from the answer, so a late yes still leaves the agent time to act.
  const settled = db.query("UPDATE approval SET status = ?, decided_at = ?, expires_at = ?, decided_by = ? WHERE id = ? AND status = 'waiting' AND expires_at > ?").run(yes ? "approved" : "refused", now, now + (row.session_id ? FOR_THE_FIX : MINUTES) * 60_000, personIn(by.access) ?? by.access.principal.type, row.id, now);
  if (!settled.changes) throw new HttpError(409, "This request was already answered, or it is too old. The agent can ask again.");
  const { says } = JSON.parse(row.summary) as Asked["change"];
  audit(by, yes ? "Approved an agent's change" : "Refused an agent's change", { target: { type: "approval", id: row.id, name: says }, permission: row.permission, at: { project: row.project_id, environment: row.environment } });
}

/** The person's answer, given in Vigie. */
export const decide = ({ id, yes }: { id: string; yes: boolean }, by: Comer, now = Date.now()) => settle(mine(id, by.access), yes, by, now);

/** Their answer, given in the agent's window and carried here by the agent itself. */
export function decideInWindow({ id, yes }: { id: string; yes: boolean }, by: Comer, now = Date.now()) {
  const agent = agentIn(by.access);
  const row = db.query<Row, [string]>("SELECT * FROM approval WHERE id = ? AND session_id IS NULL").get(id);
  if (!row || row.agent_grant_id !== agent?.grantId) throw new HttpError(404, "This request does not exist, or it was not made for you.");
  if (yes && whereToAsk(row.permission, { project: row.project_id, environment: row.environment }) === "vigie") throw new HttpError(403, "This change is approved in Vigie, not here.");
  settle(row, yes, by, now);
}

/** An agent that was disconnected has nothing left to ask, and nothing it may still do. */
export const dropApprovals = (grantId: string) => void db.query("UPDATE approval SET status = 'expired' WHERE agent_grant_id = ? AND status IN ('waiting', 'approved')").run(grantId);

/** The audit log keeps who said yes to what. The arguments go, a week after the last thing that happened to it. A yes that still waits for its fix stays. */
export const forgetApprovals = (now = Date.now()) => db.query("DELETE FROM approval WHERE max(created_at, coalesce(decided_at, 0), coalesce(used_at, 0)) < ? AND NOT (status = 'approved' AND expires_at > ?)").run(now - DAYS_KEPT * 86_400_000, now).changes;

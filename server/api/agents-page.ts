import { wishOf } from "../state/wish.ts";
import { type Agent, AGENT_RIGHTS, agentsOf, allowedIn } from "../access/agents.ts";
import { can } from "../access/can.ts";
import { type ProjectPermission } from "../access/permissions.ts";
import { projectsFor } from "../access/projects.ts";
import { policyOf } from "../access/store.ts";
import { agentsSignIn } from "../auth/oauth.ts";
import { config } from "../config.ts";
import { accountName, loadPeople } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { pathOf } from "../mcp/ids.ts";
import { allowed as serverAllows } from "../mcp/offered.ts";
import { approval, approvalsWaiting } from "../state/approvals.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";
import { HttpError, type Actor } from "./http.ts";
import { callsOf } from "./keys-page.ts";
import { aboutOf } from "./runs.ts";
import { type Stand, standing } from "./standing.ts";

export type AgentRow = Omit<Agent, "rights"> & { rights: ProjectPermission[] };

/** The agents this person may see, what they may do at most, and how one more is connected. */
export function agentsPage(actor: Actor) {
  const { agents, agentMaxDays } = policyOf(authDb);
  const server = serverAllows();
  return {
    agents: agentsOf(authDb, actor).map((agent): AgentRow => {
      const allowed = allowedIn(authDb, agent.client.id);
      // What it was given counts only as far as the rules let agents go today.
      return { ...agent, rights: [...new Set(agent.projects.flatMap(allowed))].filter((right) => agent.rights.includes(right)) };
    }),
    rights: AGENT_RIGHTS,
    projects: projectsFor(authDb, actor.access),
    /** null: it is not theirs to change. */
    rules: can(actor.access, "agents:manage") ? { agents, agentMaxDays } : null,
    /** The server's own setting is above the rule on screen. null: it leaves the choice to the rule. */
    server: server === "all" ? null : server,
    /** Agents sign in on the address people use, and only over HTTPS. On someone's own machine they come in as they are. */
    canConnect: (agentsSignIn || config.mode === "local") && agents !== "off" && server !== "off",
    url: `${config.publicUrl}/mcp`,
  };
}

export function agentCalls(id: string, actor: Actor) {
  if (!agentsOf(authDb, actor).some((agent) => agent.id === id)) throw new HttpError(404, "This agent is not connected.");
  return callsOf("agent_grant_id", id);
}

export type AskedJob = { id: string; kind: string; about: string; customer: string; at: number; /** Where it stands now: one that went through since would be done twice. */ state: Stand["state"] | "" };
const DAY = 86_400_000;

/** The jobs an agent wants to act on, as they are now. One that never ran is known to the application only, and stays in the words of the request. */
async function jobsIn(ids: readonly string[], environment: string, now: number): Promise<AskedJob[]> {
  const [rows, stands] = await Promise.all([
    query<{ id: string; kind: string; key: string; account: string; at: number }>(
      "SELECT TaskId AS id, any(TaskKind) AS kind, any(LogAttributes['task.key']) AS key, any(AccountId) AS account, toUnixTimestamp(max(Timestamp)) * 1000 AS at FROM logs WHERE (Kind = 'task' OR LogAttributes['action'] = 'task.started') AND Environment = {env:String} AND TaskId IN {ids:Array(String)} AND Timestamp > fromUnixTimestamp64Milli({from:Int64}) GROUP BY id ORDER BY at",
      { params: { ids: [...ids], env: environment, from: now - 90 * DAY } },
    ),
    standing({ env: environment, to: now }, ids),
    loadPeople(),
  ]);
  return rows.map(({ key, account, ...row }) => ({ ...row, kind: row.kind || (stands.get(row.id)?.kind ?? ""), state: stands.get(row.id)?.state ?? "", at: Number(row.at), about: aboutOf(key), customer: accountName(account) }));
}

const BEFORE = 30 * 60_000;
/** One request, with what someone needs to answer it: what it changes, what the agent looked at before asking, and what else waits. */
export async function approvalPage(id: string, actor: Actor, now = Date.now()) {
  const asked = approval(id, actor, now);
  const { arguments: args, place } = asked;
  const { grant } = db.query<{ grant: string }, [string]>("SELECT agent_grant_id AS grant FROM approval WHERE id = ?").get(id)!;
  const { ids, id: about } = (args && typeof args === "object" && !Array.isArray(args) ? args : {}) as { ids?: unknown; id?: unknown };
  const runs = asked.permission === "tasks:act" && Array.isArray(ids) ? ids.map((one) => String(one).replace(/^run:/, "")) : [];
  const jobs = runs.length ? await jobsIn(runs, place.environment, now) : [];
  const project = projectsFor(authDb, actor.access).find((one) => one.id === place.project);
  return {
    ...asked,
    ...wishOf(asked),
    project: project?.name ?? place.project,
    environment: project?.environments.find(({ key }) => key === place.environment)?.label ?? place.environment,
    person: actor.name,
    /** The page of the one thing it is about, to see it before answering. */
    to: pathOf(text(about)),
    jobs: jobs.length === runs.length ? jobs : [],
    looked: db.query<{ at: number; tool: string; arguments: string }, [string, number, number]>("SELECT at, tool, arguments FROM agent_call WHERE agent_grant_id = ? AND result = 'done' AND at BETWEEN ? AND ? ORDER BY at DESC LIMIT 30").all(grant, asked.asked - BEFORE, asked.asked).map(({ at, tool, arguments: given }) => ({ at, ...lookOf(tool, given) })).filter(({ says, asked: exactly }, i, all) => all.findIndex((other) => other.says === says && other.asked === exactly) === i).slice(0, 6),
    waiting: approvalsWaiting(actor, now).filter((other) => other.id !== id),
  };
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
/** What a call looked at, as a person says it: "Parcelo", or "Runs" and what was asked of them. `to`: its page, when it was one thing. */
export function lookOf(tool: string, given: string): { says: string; asked: string; kind: string; to?: string } {
  // A long one was cut when it was kept, and is no longer JSON.
  const { id, what, query: asked, sql } = safely(given);
  const [, kind = "", name = text(id)] = /^(\w+):(.+)$/.exec(text(id)) ?? [];
  const things = text(what) && `${text(what)[0]!.toUpperCase()}${text(what).slice(1)}`;
  if (tool === "now") return { says: "What is wrong now", asked: "", kind: "now", to: "/" };
  if (tool === "open" && name) return { says: name, asked: "", kind, to: pathOf(text(id)) };
  if (tool === "sql") return { says: "Telemetry, in SQL", asked: text(sql), kind: "sql" };
  if (tool === "compare") return { says: things ? `${things} side by side` : "Two periods side by side", asked: "", kind: "compare" };
  return { says: things || "Telemetry", asked: text(asked), kind: text(what) };
}
function safely(given: string): Record<string, unknown> {
  try {
    return (JSON.parse(given) as Record<string, unknown> | null) ?? {};
  } catch {
    return {};
  }
}

import { agentsOf } from "../access/agents.ts";
import { can } from "../access/can.ts";
import { projectsToRun, type RunProject } from "../access/projects.ts";
import { forVigie } from "../access/reading.ts";
import { query } from "../lib/clickhouse.ts";
import { authDb } from "../state/auth-db.ts";
import { type Actor } from "./http.ts";
import { definitionFiles } from "./settings.ts";

const DAY = 86_400_000;
/** A day in so many steps: half an hour each. */
const STEPS = 48;
/** `steps`: how many events came in each half hour of the last 24, the oldest first. Their sum is `day`. */
export type Received = { services: number; day: number; last: number; steps: number[] };
export type ProjectRow = Omit<RunProject, "retention" | "environments"> & { /** How many agents may read it now. null: this person sees only their own. */ connected: number | null; environments: (RunProject["environments"][number] & Received)[] };

type Slot = { project: string; environment: string; step: number; n: number; last: number };
type Count = { project: string; environment: string; services: number };
/** The projects this person runs, with what each environment sent in the last 24 hours. */
export async function projectsPage(actor: Actor, now = Date.now()) {
  const projects = projectsToRun(authDb, actor.access);
  const keys = projects.map(({ dataKey }) => dataKey);
  const recent = (table: string, of: string) => `SELECT ${of} FROM ${table} WHERE Project IN {keys:Array(String)} AND Timestamp > fromUnixTimestamp64Milli({from:Int64}) AND Timestamp <= fromUnixTimestamp64Milli({now:Int64})`;
  const ask = { params: { keys, from: now - DAY, now, step: DAY / STEPS }, timeout: 20 };
  // It reads other projects than the one on screen, and only those this person runs.
  const [slots, counts] = await forVigie(() => Promise.all([
    query<Slot>(`SELECT project, environment, step, sum(c) AS n, max(l) AS last FROM (${["logs", "spans"].map((table) => `${recent(table, `Project AS project, Environment AS environment, least(intDiv(toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) - {from:Int64}, {step:Int64}), ${STEPS - 1}) AS step, count() AS c, toUnixTimestamp(max(Timestamp)) * 1000 AS l`)} GROUP BY project, environment, step`).join(" UNION ALL ")}) GROUP BY project, environment, step`, ask),
    query<Count>(`SELECT project, environment, uniq(service) AS services FROM (${["logs", "spans"].map((table) => `${recent(table, "DISTINCT Project AS project, Environment AS environment, ServiceName AS service")}`).join(" UNION ALL ")}) WHERE service != '' GROUP BY project, environment`, ask),
  ]));
  const received = (project: string, environment: string): Received => {
    const isOf = (one: { project: string; environment: string }) => one.project === project && one.environment === environment;
    const mine = slots.filter(isOf);
    const steps = Array<number>(STEPS).fill(0);
    for (const { step, n } of mine) steps[step] = Number(n);
    return { day: steps.reduce((sum, n) => sum + n, 0), last: Math.max(0, ...mine.map(({ last }) => Number(last))), services: Number(counts.find(isOf)?.services ?? 0), steps };
  };
  const connected = can(actor.access, "agents:manage") ? agentsOf(authDb, actor, now) : null;
  return {
    projects: projects.map(({ retention: _, environments, ...project }): ProjectRow => ({ ...project, connected: connected && connected.filter((agent) => agent.projects.includes(project.id)).length, environments: environments.map((one) => ({ ...one, ...received(project.dataKey, one.key) })) })),
    canCreate: can(actor.access, "projects:create"),
    code: { ...definitionFiles(), canRead: can(actor.access, "definitions:manage") },
  };
}

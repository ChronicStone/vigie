import { can } from "../access/can.ts";
import { projectsToRun, type RunProject } from "../access/projects.ts";
import { forVigie } from "../access/reading.ts";
import { query } from "../lib/clickhouse.ts";
import { authDb } from "../state/auth-db.ts";
import { type Actor } from "./http.ts";
import { definitionFiles } from "./settings.ts";

const DAY = 86_400_000;
export type Received = { services: number; day: number; last: number };
export type ProjectRow = Omit<RunProject, "retention" | "environments"> & { environments: (RunProject["environments"][number] & Received)[] };

type Slot = { project: string; environment: string; n: number; last: number };
type Count = { project: string; environment: string; services: number };
/** The projects this person runs, with what each environment sent in the last 24 hours. */
export async function projectsPage(actor: Actor, now = Date.now()) {
  const projects = projectsToRun(authDb, actor.access);
  const keys = projects.map(({ dataKey }) => dataKey);
  const recent = (table: string, of: string) => `SELECT ${of} FROM ${table} WHERE Project IN {keys:Array(String)} AND Timestamp > fromUnixTimestamp64Milli({from:Int64}) AND Timestamp <= fromUnixTimestamp64Milli({now:Int64})`;
  const ask = { params: { keys, from: now - DAY, now }, timeout: 20 };
  // It reads other projects than the one on screen, and only those this person runs.
  const [slots, counts] = await forVigie(() => Promise.all([
    query<Slot>(`SELECT project, environment, sum(c) AS n, max(l) AS last FROM (${["logs", "spans"].map((table) => `${recent(table, `Project AS project, Environment AS environment, count() AS c, toUnixTimestamp(max(Timestamp)) * 1000 AS l`)} GROUP BY project, environment`).join(" UNION ALL ")}) GROUP BY project, environment`, ask),
    query<Count>(`SELECT project, environment, uniq(service) AS services FROM (${["logs", "spans"].map((table) => `${recent(table, "DISTINCT Project AS project, Environment AS environment, ServiceName AS service")}`).join(" UNION ALL ")}) WHERE service != '' GROUP BY project, environment`, ask),
  ]));
  const received = (project: string, environment: string): Received => {
    const [mine, count] = [slots, counts].map((all) => all.find((one) => one.project === project && one.environment === environment)) as [Slot | undefined, Count | undefined];
    return { day: Number(mine?.n ?? 0), last: Number(mine?.last ?? 0), services: Number(count?.services ?? 0) };
  };
  return {
    projects: projects.map(({ retention: _, environments, ...project }): ProjectRow => ({ ...project, environments: environments.map((one) => ({ ...one, ...received(project.dataKey, one.key) })) })),
    canCreate: can(actor.access, "projects:create"),
    code: { ...definitionFiles(), canRead: can(actor.access, "definitions:manage") },
  };
}

import { can } from "../access/can.ts";
import { projectsToRun, type RunProject } from "../access/projects.ts";
import { forVigie } from "../access/reading.ts";
import { query } from "../lib/clickhouse.ts";
import { authDb } from "../state/auth-db.ts";
import { type Actor } from "./http.ts";
import { definitionFiles } from "./settings.ts";

const DAY = 86_400_000;
export type Received = { /** The one that sends the most first. */ services: { name: string; day: number }[]; day: number; last: number };
export type ProjectRow = Omit<RunProject, "retention" | "environments"> & { environments: (RunProject["environments"][number] & Received)[] };

type Slot = { project: string; environment: string; service: string; n: number; last: number };
/** The projects this person runs, with what each environment sent in the last 24 hours. */
export async function projectsPage(actor: Actor, now = Date.now()) {
  const projects = projectsToRun(authDb, actor.access);
  const keys = projects.map(({ dataKey }) => dataKey);
  const recent = (table: string) => `SELECT Project AS project, Environment AS environment, ServiceName AS service, count() AS c, toUnixTimestamp(max(Timestamp)) * 1000 AS l FROM ${table} WHERE Project IN {keys:Array(String)} AND Timestamp > fromUnixTimestamp64Milli({from:Int64}) AND Timestamp <= fromUnixTimestamp64Milli({now:Int64}) GROUP BY project, environment, service`;
  // It reads other projects than the one on screen, and only those this person runs.
  const slots = await forVigie(() => query<Slot>(`SELECT project, environment, service, sum(c) AS n, max(l) AS last FROM (${["logs", "spans"].map(recent).join(" UNION ALL ")}) GROUP BY project, environment, service ORDER BY n DESC`, { params: { keys, from: now - DAY, now }, timeout: 20 }));
  const received = (project: string, environment: string): Received => {
    const mine = slots.filter((one) => one.project === project && one.environment === environment);
    return { day: mine.reduce((sum, { n }) => sum + Number(n), 0), last: Math.max(0, ...mine.map(({ last }) => Number(last))), services: mine.flatMap(({ service, n }) => (service ? [{ name: service, day: Number(n) }] : [])) };
  };
  return {
    projects: projects.map(({ retention: _, environments, ...project }): ProjectRow => ({ ...project, environments: environments.map((one) => ({ ...one, ...received(project.dataKey, one.key) })) })),
    canCreate: can(actor.access, "projects:create"),
    code: { ...definitionFiles(), canRead: can(actor.access, "definitions:manage") },
  };
}

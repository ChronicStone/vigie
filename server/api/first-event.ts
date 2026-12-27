import { type OpenProject } from "../access/projects.ts";
import { forVigie } from "../access/reading.ts";
import { type OfProject } from "../access/types.ts";
import { projectNamed } from "../access/store.ts";
import { ClickHouseError, query } from "../lib/clickhouse.ts";
import { authDb } from "../state/auth-db.ts";

type First = { project: string; environment: string; at: number };
const [SECOND, HOUR] = [1000, 3_600_000];
const EVERY_FIRST = `SELECT project, environment, toUnixTimestamp64Milli(min(at)) AS at FROM (
  SELECT Project AS project, Environment AS environment, min(Timestamp) AS at FROM logs GROUP BY project, environment
  UNION ALL
  SELECT Project AS project, Environment AS environment, min(Start) AS at FROM trace_index GROUP BY project, environment
) GROUP BY project, environment`;

let known: { until: number; first: Promise<First[]> } | undefined;

/** The first event of every environment. It is read again often while one of them is new, then once an hour. Without ClickHouse nothing is known. */
function everyFirst(): Promise<First[]> {
  const now = Date.now();
  if (known && known.until > now) return known.first;
  const mine = { until: now + 5 * SECOND, first: forVigie(() => query<First>(EVERY_FIRST, { timeout: 5 })).catch((error: unknown): First[] => {
    // Each page asks it. While the store is busy, as after an upgrade, asking what was too much once more keeps it busy.
    if (error instanceof ClickHouseError && error.problem !== "unreachable") mine.until = Date.now() + 60 * SECOND;
    return [];
  }) };
  known = mine;
  void mine.first.then((all) => {
    if (all.length) mine.until = now + Math.max(5 * SECOND, Math.min(HOUR, (now - Math.max(...all.map(({ at }) => at))) / 10));
  });
  return mine.first;
}

const of = (all: readonly First[], dataKey: string, key: string) => all.find((one) => one.project === dataKey && one.environment === key)?.at ?? null;

export const firstEvent = async (project: OfProject, environment: string) => of(await everyFirst(), project.dataKey, environment);

/** Projects with the first event of each environment, so that a page of a new application opens on its short life and not on an empty hour. */
export async function withFirstEvents(projects: readonly OpenProject[]) {
  // The first screen waits for this answer: never long.
  const all = projects.length ? await Promise.race([everyFirst(), Bun.sleep(SECOND).then(() => [])]) : [];
  return projects.map((project) => {
    const { dataKey } = projectNamed(authDb, project.id)!;
    return { ...project, environments: project.environments.map((one) => ({ ...one, first: of(all, dataKey, one.key) })) };
  });
}

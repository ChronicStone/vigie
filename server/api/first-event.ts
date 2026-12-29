import { type OpenProject } from "../access/projects.ts";
import { forVigie } from "../access/reading.ts";
import { type OfProject } from "../access/types.ts";
import { projectNamed } from "../access/store.ts";
import { ClickHouseError, query } from "../lib/clickhouse.ts";
import { authDb } from "../state/auth-db.ts";
import { keep } from "./keep.ts";

type First = { project: string; environment: string; at: number };
const [SECOND, HOUR] = [1000, 3_600_000];
const firstIn = (which = "") => `SELECT project, environment, toUnixTimestamp64Milli(min(at)) AS at FROM (
  SELECT Project AS project, Environment AS environment, min(Timestamp) AS at FROM logs ${which} GROUP BY project, environment
  UNION ALL
  SELECT Project AS project, Environment AS environment, min(Start) AS at FROM trace_index ${which} GROUP BY project, environment
) GROUP BY project, environment`;

let known: { until: number; first: Promise<First[]> } | undefined;

/** The first event of every environment. It is read again often while one of them is new, then once an hour. That there is none is not kept: it costs nothing to ask, and somebody waits for it to change. Without ClickHouse nothing is known. */
function everyFirst(): Promise<First[]> {
  const now = Date.now();
  if (known && known.until > now) return known.first;
  let hasFailed = false;
  const mine = { until: now + 5 * SECOND, first: forVigie(() => query<First>(firstIn(), { timeout: 5 })).catch((error: unknown): First[] => {
    hasFailed = true;
    // Each page asks it. While the store is busy, as after an upgrade, asking what was too much once more keeps it busy.
    if (error instanceof ClickHouseError && error.problem !== "unreachable") mine.until = Date.now() + 60 * SECOND;
    return [];
  }) };
  known = mine;
  void mine.first.then((all) => {
    if (all.length) mine.until = now + Math.max(5 * SECOND, Math.min(HOUR, (now - Math.max(...all.map(({ at }) => at))) / 10));
    else if (!hasFailed) mine.until = now;
  });
  return mine.first;
}

const of = (all: readonly First[], dataKey: string, key: string) => all.find((one) => one.project === dataKey && one.environment === key)?.at ?? null;

/** The list can be an hour old: one that is not in it may have begun since, and its pages would say that no app is connected. It alone is asked again, which costs nothing while it has nothing. */
export async function firstEvent({ dataKey }: OfProject, environment: string) {
  const all = await everyFirst();
  const told = of(all, dataKey, environment);
  if (told !== null || !all.length) return told;
  const [came] = await forVigie(() => keep(`first ${dataKey} ${environment}`, 5 * SECOND, () => query<First>(firstIn("WHERE Project = {project:String} AND Environment = {environment:String}"), { params: { project: dataKey, environment }, timeout: 5 }), (found) => found.length > 0)).catch(() => []);
  return came?.at ?? null;
}

/** Projects with the first event of each environment, so that a page of a new application opens on its short life and not on an empty hour. */
export async function withFirstEvents(projects: readonly OpenProject[]) {
  // The first screen waits for this answer: never long.
  const all = projects.length ? await Promise.race([everyFirst(), Bun.sleep(SECOND).then(() => [])]) : [];
  return projects.map((project) => {
    const { dataKey } = projectNamed(authDb, project.id)!;
    return { ...project, environments: project.environments.map((one) => ({ ...one, first: of(all, dataKey, one.key) })) };
  });
}

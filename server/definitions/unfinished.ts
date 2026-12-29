import { scopeOf } from "../api/http.ts";
import { openRuns, type OpenRun } from "../api/open-runs.ts";
import { lateAfter } from "../api/queues.ts";
import { type EntityJson } from "../../sdk/json/index.ts";
import { idIn, placesOf } from "./one.ts";

export type Unfinished = Pick<OpenRun, "id" | "kind" | "state" | "since" | "started" | "worker" | "tries" | "next" | "code" | "traceId"> & { late: boolean };

const WORST = ["held", "waiting", "running", "scheduled"] as const;
/** The jobs about one thing that are not over: the ones its events name, and the ones whose key does. What needs a person first. */
export async function unfinished(entity: Pick<EntityJson, "ids">, id: string, tasks: ReadonlySet<string>, env: string): Promise<Unfinished[]> {
  const now = Date.now();
  const keys = placesOf(entity).filter(({ attribute }) => attribute === "task.key");
  const runs = await openRuns(scopeOf({ env, from: now - 86_400_000, to: now }), { find: id, ids: [...tasks] });
  return runs
    .filter((run) => tasks.has(run.id) || keys.some((place) => idIn(place, run.key) === id))
    .map(({ key: _, accountId: __, ...run }) => ({ ...run, late: run.state === "held" || (run.state === "waiting" && now - Math.max(run.since, run.next) > lateAfter()) }))
    .toSorted((a, b) => Number(b.late) - Number(a.late) || WORST.indexOf(a.state) - WORST.indexOf(b.state) || a.since - b.since);
}

/** Those with a job that a worker took and has said nothing of since, and which job. */
export async function heldOf(entity: Pick<EntityJson, "ids">, env: string): Promise<Map<string, string>> {
  const now = Date.now();
  const keys = placesOf(entity).filter(({ attribute }) => attribute === "task.key");
  if (!keys.length) return new Map();
  const runs = await openRuns(scopeOf({ env, from: now - 86_400_000, to: now }));
  return new Map(runs.filter(({ state }) => state === "held").flatMap(({ key, kind }) => keys.flatMap((place) => { const id = idIn(place, key); return id === undefined ? [] : [[id, kind] as const]; })));
}

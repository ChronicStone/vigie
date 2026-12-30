import { appDb } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { scopeOf } from "./http.ts";
import { type Life, openRuns, type OpenRun, standsOf } from "./open-runs.ts";
import { SETTLES } from "./queues.ts";

const DAY = 86_400_000;
/** Where it stands in the words of its queue, which is what can be asked of it. */
export const inQueue = ({ state, left }: Pick<Stand, "state" | "left">) => left ?? state;
/** As it is said to a person and to an agent: the worker of a run that is held is silent, so the run cannot go on. */
export const toldAs = (state: string) => (state === "held" ? "blocked" : state);
export type Stand = { kind: string; state: OpenRun["state"] | "failed" | "refused" | "done" | "skipped" | "cancelled"; /** How its queue left it, when its own work refused it: a queue has no such word. */ left?: "failed" | "done"; /** Held because its queue went on without it, not by a silent worker. */ passed: boolean; /** Who took it last. */ worker: string; /** The switch that is off, when it waits behind one. */ heldBy: string };

/** Of two that ended in the same millisecond, the one that went through is the later. */
const AT = "(Timestamp, Outcome = 'succeeded')";
const ENDS = `Kind = 'task' AND ${SETTLES}`;
type Ended = { id: string; kind: string; how: string; type: string; over: number };
/** The try that ended them last, in the words of the app. */
const endedAs = ({ how, type }: Pick<Ended, "how" | "type">) => {
  if (how === "succeeded") return "done";
  if (how === "denied") return "refused";
  // A skip is the job deciding there is nothing to do. It is not a failure and must never read as one.
  if (type === "SKIP" || type === "SKIPPED") return "skipped";
  // A failure that someone chose to leave needs nothing more either.
  if (type === "CANCELLED" || type === "IGNORED") return "cancelled";
  return how === "skipped" ? "skipped" : "failed";
};

/** Where each of these runs stands at that moment: what the lists, the page of a run, find, open and the actions say. Those that nothing is known of are not in the answer. */
export async function standing({ env, to }: { env: string; to: number }, ids: readonly string[], life?: Map<string, Life>): Promise<Map<string, Stand>> {
  const found = new Map<string, Stand>();
  if (!ids.length) return found;
  const scope = scopeOf({ env, from: to - DAY, to });
  const [unsaid, unheard] = [new Set(ids), new Set(ids)];
  for (const { id, kind, open, how, failed, worker } of await standsOf(scope, ids, life)) {
    unheard.delete(id);
    const state = open?.state ?? (how === "succeeded" ? "done" : failed ? "failed" : null);
    // Whether it was cancelled or had nothing to do is only in its logs.
    if (!state) continue;
    unsaid.delete(id);
    found.set(id, { kind, state, passed: Boolean(open?.passed), worker, heldBy: open?.heldBy ?? "" });
  }
  if (!unsaid.size) return found;
  // So are the runs of more than a month ago.
  const [ended, pending] = await Promise.all([
    query<Ended>(
      `SELECT TaskId AS id, argMax(toString(TaskKind), (Kind = 'task', Timestamp)) AS kind, argMaxIf(toString(Outcome), ${AT}, ${ENDS}) AS how, argMaxIf(LogAttributes['taskOutcome.type'], ${AT}, ${ENDS}) AS type, countIf(${ENDS}) AS over
      FROM logs WHERE TaskId IN {ids:Array(String)} AND Environment = {env:String} AND (Kind = 'task' OR LogAttributes['action'] = 'task.started') GROUP BY id`,
      { params: { ids: [...unsaid], env } },
    ),
    unheard.size && appDb() ? openRuns(scope, { ids: [...unheard], life }) : [],
  ]);
  for (const { id, kind, state, worker, heldBy } of pending) found.set(id, { kind, state, passed: false, worker, heldBy });
  for (const row of ended) {
    const state = Number(row.over) ? endedAs(row) : "held";
    found.set(row.id, { kind: row.kind, state, ...(state === "refused" && { left: row.type === "DONE" ? "done" : "failed" }), passed: !Number(row.over), worker: "", heldBy: "" });
  }
  return found;
}

/** Which of them went through, and were not run again since. */
export async function wentThrough(ids: readonly string[], env: string): Promise<string[]> {
  const stands = await standing({ env, to: Date.now() }, ids);
  return ids.filter((id) => stands.get(id)?.state === "done");
}

import { DEFAULT_PROJECT } from "../access/store.ts";
import { asked } from "../definitions/asked.ts";
import { vocabularyOf } from "../definitions/flow-lines.ts";
import { boundsOf } from "../definitions/show.ts";
import { registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { DAY } from "./clock.ts";
import { type Actor, dt } from "./http.ts";
import { projectHere } from "./place.ts";
import { kindsOf } from "./things.ts";

/**
 * When something last began each flow, in the last 30 days: 0 when nothing did. One whose steps are still being worked out is not here.
 * A page asks it only for those nothing went through in its period.
 */
export async function flowsLast({ env, now = Date.now() }: { env: string; now?: number }, by: Actor): Promise<Record<string, number>> {
  const project = projectHere() ?? DEFAULT_PROJECT;
  const { flows, journeys } = vocabularyOf(project);
  const from = now - 30 * DAY;
  const kept = Object.entries(journeys).flatMap(([key, { kept }]) => (kept ? [[key.slice("flow:".length), kept] as const] : []));
  const params = { env, from: dt(from), to: dt(now), flows: kept.map(([, name]) => name) };
  const [lines, ofSignals, ofJobs] = await Promise.all([
    kept.length ? query<{ flow: string; last: number }>("SELECT toString(Flow) AS flow, toUnixTimestamp64Milli(max(Timestamp)) AS last FROM flow_lines PREWHERE Environment = {env:String} AND Flow IN {flows:Array(String)} AND Step = 1 AND Timestamp BETWEEN toDateTime64({from:String}, 3) AND toDateTime64({to:String}, 3) WHERE Ok GROUP BY flow", { params, timeout: 8 }) : [],
    Promise.all(Object.entries(flows).map(async ([id, { start, by: field }]) => [id, Number((await asked("rows", { ...start, rows: [field], limit: 1 }, boundsOf(project, { env, from, to: now }, by)))?.rows[0]?.at ?? 0)] as const)),
    Promise.all(registry.processes.map(async (process) => [process.id, (await query<{ last: number }>("SELECT toUnixTimestamp(max(Minute)) * 1000 AS last FROM task_1m WHERE Environment = {env:String} AND TaskKind IN {kinds:Array(String)} AND Minute BETWEEN toDateTime64({from:String}, 3) AND toDateTime64({to:String}, 3)", { params: { ...params, kinds: kindsOf(process) }, timeout: 8 }))[0]?.last ?? 0] as const)),
  ]);
  const last = new Map(lines.map((line) => [line.flow, line.last]));
  // One that was written again as a flow, under the same id, takes the place of the first.
  return Object.fromEntries([...ofJobs, ...ofSignals, ...kept.map(([id, name]) => [id, last.get(name) ?? 0] as const)]);
}

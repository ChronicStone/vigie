import { query } from "../lib/clickhouse.ts";
import { DAY } from "./clock.ts";
import { dt } from "./http.ts";

/** When each queue last ran, in the last 30 days: the ones that did not are not here. A page asks it only when some did not run in its period. */
export async function queuesLast({ env, now = Date.now() }: { env: string; now?: number }): Promise<Record<string, number>> {
  const rows = await query<{ queue: string; last: number }>("SELECT toString(TaskKind) AS queue, toUnixTimestamp(max(Minute)) * 1000 AS last FROM task_1m WHERE Environment = {env:String} AND Minute BETWEEN toDateTime({from:String}) AND toDateTime({to:String}) AND TaskKind != '' GROUP BY queue", { params: { env, from: dt(now - 30 * DAY).slice(0, 19), to: dt(now).slice(0, 19) }, timeout: 8 });
  return Object.fromEntries(rows.map(({ queue, last }) => [queue, last]));
}

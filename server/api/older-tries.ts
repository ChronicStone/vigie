import { GOES_ON } from "../answers/tries.ts";
import { query } from "../lib/clickhouse.ts";
import { ACTS } from "./acts.ts";

/** What a run said before the first line that was read of it: since when, how many tries of it ended, and how many of those were too early. */
export type Older = { began: number; tries: number; putOff: number };

/** For some runs, by their id. Others with the same id that ended before are not of it. One that said nothing before is not in the answer. */
export async function olderOf(env: string, runs: readonly { id: string; before: number }[], timeout = 15): Promise<Map<string, Older>> {
  if (!runs.length) return new Map();
  const rows = await query<Older & { id: string }>(
    `SELECT id, toInt64(min(at)) AS began, toUInt32(countIf(Ended)) AS tries, toUInt32(countIf(Ended AND type = 'WAIT')) AS putOff FROM (
      SELECT TaskId AS id, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, LogAttributes['taskOutcome.type'] AS type, Kind = 'task' AS Ended,
        max(if(Ended AND type NOT IN {goesOn:Array(String)} AND (Outcome != 'failed' OR type != ''), at, 0)) OVER (PARTITION BY id) AS over
      FROM logs WHERE TaskId IN {ids:Array(String)} AND Environment = {env:String} AND (Kind = 'task' OR LogAttributes['action'] = 'task.started') AND LogAttributes['action'] NOT IN {acts:Array(String)}
        AND at < transform(TaskId, {ids:Array(String)}, arrayMap(before -> toInt64(before), {befores:Array(String)}), toInt64(0))
    ) WHERE at > over GROUP BY id`,
    { params: { env, ids: runs.map(({ id }) => id), befores: runs.map(({ before }) => String(before)), acts: ACTS, goesOn: [...GOES_ON] }, timeout },
  );
  return new Map(rows.map(({ id, began, tries, putOff }) => [id, { began: Number(began), tries: Number(tries), putOff: Number(putOff) }]));
}

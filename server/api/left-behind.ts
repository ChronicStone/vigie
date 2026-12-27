import { limits } from "../access/reading.ts";
import { query } from "../lib/clickhouse.ts";
import { dt } from "./http.ts";
import { keep } from "./keep.ts";
import { LOOK_BACK } from "./open-runs.ts";
import type { StepOf } from "./things.ts";

type Row = { key: string; kind: string; account: string; first: number; last: number; done: number; outcome: string; run: string; code: string };
const MOST = 5000;
const KEPT = 5 * 60_000;

/**
 * The things of a process of which nothing was heard since `since`, and that are not through: the step after the last one
 * never came. What gave up before is history. `over` are the steps after which none has to come. The longest first.
 */
export function leftBehind({ kinds, over, prefix, env, to, since }: { kinds: string[]; over: string[]; prefix: string; env: string; to: number; since: number }): Promise<StepOf[]> {
  if (since <= to - LOOK_BACK) return Promise.resolve([]);
  const HERE = "Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND TaskKind IN {kinds:Array(String)} AND Subject != '' AND ({prefix:String} = '' OR startsWith(TaskKey, {prefix:String}))";
  // A week is much to read, and what is stuck since a day is stuck in five minutes. One that moves on is read with what is recent.
  return keep(`left behind ${env} ${kinds.join()} ${prefix} ${JSON.stringify(limits())} ${Math.round((to - since) / KEPT)} ${Math.floor(to / KEPT)}`, KEPT, async () => (await query<Row>(
    `SELECT key, kind, argMax(began, ended) AS first, max(ended) AS last, argMax(worked, ended) AS done, argMax(how, ended) AS outcome, argMax(id, ended) AS run, argMax(why, ended) AS code, any(who) AS account
    FROM (
      SELECT Subject AS key, TaskKind AS kind, Run, any(TaskId) AS id, intDiv(min(Place), 4000) AS began, intDiv(max(Place), 4000) AS ended, countIf(Outcome = 'succeeded') > 0 AS worked, argMax(Outcome, Place) AS how, argMax(Reason, Place) AS why, any(AccountId) AS who
      FROM run_events WHERE ${HERE} AND Said = 'ended' AND Subject IN (
        SELECT Subject FROM run_events WHERE ${HERE} GROUP BY Subject
        HAVING max(Timestamp) < toDateTime64({since:String}, 3) AND countIf(Outcome = 'skipped' OR (Settled AND NOT Failed AND TaskKind IN {over:Array(String)})) = 0 AND argMax(Failed, Place) = 0
        ORDER BY max(Timestamp) LIMIT ${MOST}
      )
      GROUP BY key, kind, Run
    ) GROUP BY key, kind`,
    { params: { env, from: dt(to - LOOK_BACK), to: dt(to), since: dt(since + KEPT), kinds, over, prefix } },
  )).map(({ key, kind, account, done, outcome, ...row }) => ({ key, kind, account, seen: { ...row, done: Boolean(done), skipped: !done && outcome === "skipped", failed: !done && outcome === "failed" } })));
}

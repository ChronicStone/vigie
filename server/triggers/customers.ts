import { dt } from "../api/http.ts";
import { query } from "../lib/clickhouse.ts";
import { occurrences } from "../mcp/problems.ts";

const DAY = 86_400_000;
export type Began = { id: number; about: string; at: number; environment: string };

/** How many customers each of these met in the day after it began: at its first second, an issue has one. */
export async function customersHit(began: readonly Began[], now = Date.now()): Promise<Map<number, number>> {
  const hit = new Map<number, number>();
  await Promise.all([...Map.groupBy(began, ({ environment }) => environment)].map(async ([env, those]) => {
    const params = { env, from: dt(Math.min(...those.map(({ at }) => at)) - 1000), to: dt(now), ids: those.map(({ id }) => String(id)), issues: those.map(({ about }) => about), ats: those.map(({ at }) => String(at)) };
    const rows = await query<{ id: number; n: number }>(
      `SELECT id, uniqExact(who) AS n FROM (SELECT Fingerprint, Timestamp, if(AccountId != '', AccountId, UserId) AS who FROM ${occurrences(env)} WHERE who != '') AS o
       INNER JOIN (SELECT toInt64(one.1) AS id, one.2 AS issue, toInt64(one.3) AS at FROM (SELECT arrayJoin(arrayZip({ids:Array(String)}, {issues:Array(String)}, {ats:Array(String)})) AS one)) AS b ON o.Fingerprint = b.issue
       WHERE toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) BETWEEN at AND at + ${DAY} GROUP BY id`,
      { params },
    );
    for (const { id, n } of rows) hit.set(Number(id), Number(n));
  }));
  return hit;
}

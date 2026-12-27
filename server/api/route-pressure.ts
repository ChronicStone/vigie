import { query } from "../lib/clickhouse.ts";
import { IN_UNITS } from "./backend.ts";
import { where, type Scope } from "./http.ts";

/** A machine is held up when its loop runs 100 ms late, when the loop has no moment free, or when it uses nearly all of its processor. */
const HELD = "multiIf(MetricName = 'nodejs.eventloop.delay.p99', 100, 90)";
const READ = "'nodejs.eventloop.delay.p99', 'nodejs.eventloop.utilization', 'process.cpu.utilization'";
/** Of each kind. With fewer, a few slow calls would pass for a difference. */
const CALLS = 40;

/** The minutes in which a machine was held up. Most periods have none, and nothing more is read for them. */
export const heldMinutes = (scope: Scope, params: Record<string, unknown>) =>
  query<{ machine: string; minute: number }>(`SELECT Attributes['service.instance.id'] AS machine, toUnixTimestamp(toStartOfMinute(TimeUnix)) AS minute FROM metrics_gauge WHERE ${where(scope, "TimeUnix")} AND MetricName IN (${READ}) AND ${IN_UNITS} >= ${HELD} GROUP BY machine, minute LIMIT 100000`, { params: params as never });

/**
 * How long the usual call takes on a machine that is held up in that minute, and how long the others take. Null without a real difference:
 * half as long again, by 20 ms or more, with three in four of the calls on a held machine slower than the usual one elsewhere.
 */
export async function underPressure(minutes: Awaited<ReturnType<typeof heldMinutes>>, mine: string, params: Record<string, unknown>) {
  if (!minutes.length) return null;
  const [found] = await query<{ n: number; held: number; quick: number; others: number; free: number }>(
    `SELECT countIf(busy) AS n, quantileIf(0.5)(took, busy) AS held, quantileIf(0.25)(took, busy) AS quick, countIf(NOT busy) AS others, quantileIf(0.5)(took, NOT busy) AS free FROM (
      SELECT DurationMs AS took, concat(InstanceId, ' ', toString(toUnixTimestamp(toStartOfMinute(Timestamp)))) IN {busy:Array(String)} AS busy
      FROM logs WHERE ${mine} AND InstanceId != '' AND Status < 500
    )`,
    { params: { ...params, busy: minutes.map(({ machine, minute }) => `${machine} ${minute}`) } as never },
  );
  if (!found || found.n < CALLS || found.others < CALLS) return null;
  const { held: took, free, quick } = found;
  return took >= free * 1.5 && took - free >= 20 && quick > free ? { held: took, free } : null;
}

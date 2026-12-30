import type { AlertWhen } from "../sdk/v1.ts";
import { labelFor } from "./access/environment-words.ts";
import { nowReading } from "./access/reading.ts";
import type { Needed } from "./definitions/watching.ts";
import { query } from "./lib/clickhouse.ts";
import { deafIn, said } from "./state/hearing.ts";

/** What an app sends, and where its time is. What Vigie writes about itself says nothing of it. */
const EVENTS = { logs: "Timestamp", trace_index: "Start" };
const METRICS = { metrics_gauge: "TimeUnix", metrics_sum: "TimeUnix", metrics_histogram: "TimeUnix" };
const began = new Map<string, number>();
/** When this environment first sent something of that kind. Kept once it is known: it does not change. */
async function firstOf(tables: Record<string, string>, project: string, env: string): Promise<number | null> {
  const key = JSON.stringify([project, env, Object.keys(tables)]);
  const known = began.get(key);
  if (known) return known;
  const each = Object.entries(tables).map(([table, at]) => `SELECT toUnixTimestamp64Milli(toDateTime64(min(${at}), 3)) AS at FROM ${table} WHERE Environment = {env:String}${table === "trace_index" ? "" : " AND ServiceName != 'vigie'"} HAVING count() > 0`);
  const [row] = await query<{ at: number }>(`SELECT min(at) AS at FROM (${each.join(" UNION ALL ")}) HAVING count() > 0`, { params: { env } });
  const at = row ? Number(row.at) : null;
  if (at) began.set(key, at);
  return at;
}

/** Alerts watch one environment. When nothing ever came from it, that is why, and the others that send are named. */
async function neverSpoke(env: string): Promise<string> {
  const others = await query<{ env: string }>("SELECT DISTINCT Environment AS env FROM trace_index UNION DISTINCT SELECT DISTINCT Environment AS env FROM logs WHERE ServiceName != 'vigie' ORDER BY env LIMIT 4");
  const names = others.map((one) => labelFor(one.env)).filter((name) => name !== labelFor(env));
  return `Nothing has come from ${labelFor(env)} yet, and alerts watch no other environment.${names.length ? ` ${names.join(", ")} ${names.length === 1 ? "sends" : "send"}.` : ""}`;
}
/** Why there is nothing to measure at all. Null: something came once, so it is only that nothing matched. */
export async function whyNothing(when: AlertWhen, env: string): Promise<string | null> {
  const what = nowReading();
  if (when.source === "address" || typeof what === "string") return null;
  return (await firstOf(isOfMetrics(when) ? METRICS : EVENTS, what.project.id, env)) === null ? neverSpoke(env) : null;
}

/** What an alert looks at is a metric, and not an event. */
export const isOfMetrics = (when: AlertWhen) => when.source === "metric" || (when.source === "question" && /^(?:metric|gauge|counter|histogram|all:queues)(?::|$)/.test(when.ask.from));

/**
 * The one question of every kind of alert: did Vigie hear for all of the time that this takes? Null: it did, so what did not
 * come was not sent. Otherwise why not, and when it will be known. Rows that wait on disk are the other half of the answer:
 * see `waitsOnDisk` where alerts are checked.
 */
export async function whyNotHeard(needed: readonly Needed[], when: AlertWhen, env: string): Promise<string | null> {
  for (const { from, to, began: mustBeKnown } of needed) {
    const deaf = deafIn(from, to);
    if (deaf) {
      const again = deaf.to + Date.now() - from;
      return deaf.from === 0 ? `Vigie listens since ${said(deaf.to)}. This is known at ${said(again, deaf.to)}.` : `Vigie could not hear ${said(deaf.from) === said(deaf.to) ? `at ${said(deaf.from)}` : `from ${said(deaf.from)} to ${said(deaf.to, deaf.from)}`}. This is known again at ${said(again, deaf.from)}.`;
    }
    const what = nowReading();
    if (!mustBeKnown || typeof what === "string") continue;
    const first = await firstOf(isOfMetrics(when) ? METRICS : EVENTS, what.project.id, env);
    if (first === null) return neverSpoke(env);
    if (first > from) return `The first events came at ${said(first)}. This is known at ${said(first + to - from, first)}.`;
  }
  return null;
}

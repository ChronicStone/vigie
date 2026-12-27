import { environmentSaid } from "./place.ts";
import { lasting } from "../answers/answer.ts";
import { config } from "../config.ts";
import { query } from "../lib/clickhouse.ts";
import { type Call, type Nothing } from "./tool.ts";
import { iso } from "./period.ts";

/** What Vigie listens to, and where the last sign of each is written. */
const SOURCES = {
  requests: { table: "logs", time: "Timestamp", where: "Kind = 'request'" },
  "job runs": { table: "logs", time: "Timestamp", where: "Kind = 'task'" },
  logs: { table: "logs", time: "Timestamp", where: "1" },
  traces: { table: "spans", time: "Timestamp", where: "1" },
  "calls to providers": { table: "spans", time: "Timestamp", where: "PeerHost != '' AND DbStatement = ''" },
  people: { table: "logs", time: "Timestamp", where: "UserId != ''" },
  releases: { table: "logs", time: "Timestamp", where: "ServiceVersion != ''" },
  "queue levels": { table: "metrics_gauge", time: "TimeUnix", where: `MetricName = '${config.taskMetrics}.backlog'` },
  "AI calls": { table: "(SELECT Timestamp, Environment FROM spans WHERE AiKind = 'model' UNION ALL SELECT Timestamp, Environment FROM logs WHERE LogAttributes['ai.feature'] != '')", time: "Timestamp", where: "1" },
} as const;
export type Source = keyof typeof SOURCES;

/** When this source was last heard in 30 days. Undefined when it never was. */
export async function lastHeard(source: Source, call: Call): Promise<number | undefined> {
  const { table, time, where } = SOURCES[source];
  const [row] = await query<{ at: number }>(`SELECT toUnixTimestamp(max(${time})) * 1000 AS at FROM ${table} WHERE ${time} >= now() - INTERVAL 30 DAY AND Environment = {env:String} AND ${where}`, { params: { env: call.environment } });
  return row?.at || undefined;
}

/**
 * Why an answer is empty. Zero is a measurement only when Vigie was hearing from the source in that period: an agent that
 * reads "none" stops looking, so silence must not look like it.
 */
export async function nothing(source: Source, call: Call, what: string = source): Promise<Nothing> {
  const last = await lastHeard(source, call);
  if (!last) return { because: "not collected", says: `Vigie received no ${source} from ${environmentSaid(call)} in the last 30 days, so it cannot say there were none. Either the app does not send them or it stopped.` };
  if (last < call.from) return { because: "not collected", says: `Vigie received no ${source} from ${environmentSaid(call)} in this period. The last one came at ${iso(last)}, ${lasting(call.now - last)} ago.` };
  return { because: "none", says: `No ${what} in this period. Vigie was receiving ${source} from ${environmentSaid(call)}.` };
}


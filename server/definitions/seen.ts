import { dt } from "../api/http.ts";
import { query } from "../lib/clickhouse.ts";
import { IS_LINE } from "../lib/counted.ts";
import { type Kinds } from "../lib/field-kinds.ts";
import { type Seen, shapeOf } from "./log-types.ts";

const DAY = 86_400_000;
const DAYS = 7;
/** Logs that are read of each name: the newest of as many equal parts of a minute, enough to meet what is there only sometimes. */
const OF_EACH = 16;
/** More names than that are ids. The rest of them teaches nothing. */
const MOST_NAMES = 20_000;
/** One of every name comes before the second of any. */
const MOST_LOGS = 10_000;
/** Names that hold a number are one here: a map by id has as many as it has things. */
const ALIKE = "replaceRegexpAll(name, '[A-Za-z0-9-]*[0-9]{3}[A-Za-z0-9-]*', '0')";

/** The names that the logs of an environment carried lately, and what each holds. The names are read of all logs, and values of a few. */
export async function seenIn(env: string, now = Date.now()): Promise<Seen> {
  const params = { env, from: dt(now - DAYS * DAY), to: dt(now) };
  const which = `Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND ${IS_LINE}`;
  const picked = await query<{ service: string; kind: string; at: string }>(
    `SELECT toString(ServiceName) AS service, toString(Kind) AS kind, toString(toUnixTimestamp64Nano(max(Timestamp))) AS at, toUnixTimestamp(Timestamp) % ${OF_EACH} AS part
     FROM logs ARRAY JOIN mapKeys(LogAttributes) AS name WHERE ${which} GROUP BY ServiceName, Kind, ${ALIKE}, part ORDER BY part, at DESC LIMIT ${MOST_LOGS}`,
    { params, timeout: 60, settings: { max_rows_to_group_by: MOST_NAMES * OF_EACH, group_by_overflow_mode: "any" } },
  );
  if (!picked.length) return { environment: env, days: DAYS, shape: {} };
  const once = [...new Map(picked.map((one) => [`${one.service} ${one.kind} ${one.at}`, one])).values()];
  const rows = await query<{ attrs: Record<string, string>; kinds: Kinds }>(
    `SELECT LogAttributes AS attrs, Kinds AS kinds FROM logs WHERE ${which} AND toUnixTimestamp64Nano(Timestamp) IN (SELECT toInt64(arrayJoin({at:Array(String)})))
       AND (ServiceName, Kind, toDateTime(Timestamp)) IN (SELECT one.1, one.2, toDateTime(fromUnixTimestamp64Nano(toInt64(one.3))) FROM (SELECT arrayJoin(arrayZip({services:Array(String)}, {kinds:Array(String)}, {at:Array(String)})) AS one))`,
    { params: { ...params, services: once.map(({ service }) => service), kinds: once.map(({ kind }) => kind), at: once.map(({ at }) => at) }, timeout: 60 },
  );
  return { environment: env, days: DAYS, shape: shapeOf(rows) };
}

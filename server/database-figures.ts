import { query } from "./lib/clickhouse.ts";
import { appDb, isAway, readOnly } from "./lib/appdb.ts";
import { HttpError } from "./lib/http-error.ts";
import { config } from "./config.ts";
import { keepOwn } from "./ingest/pipeline.ts";
import { HERE } from "./ingest/origin.ts";
import { bucketOf, bucketTimes, dt, scopeParams, type Scope } from "./api/http.ts";
import { linedOn } from "./api/routes.ts";

/** The names of OpenTelemetry's receiver for Postgres, which a collector sends by itself. Without one, Vigie measures the database it is connected to. */
const [SIZE, DEADLOCKS, HIT, READ] = ["postgresql.db_size", "postgresql.deadlocks", "postgresql.blks_hit", "postgresql.blks_read"] as const;
const NAMES = [SIZE, DEADLOCKS, HIT, READ];
/** A receiver measures every ten seconds, or every minute. Five minutes without a word: it is gone. */
const QUIET = 5 * 60_000;
const MEASURED_BY = "vigie";

/** One measure of the connected database, as a collector would send it. False when there is none, or when someone else measures it. */
export async function measureDatabase(now = Date.now()) {
  if (!appDb()) return false;
  const others = await query(`SELECT 1 FROM metrics_sum WHERE MetricName = {name:String} AND Environment = {env:String} AND ServiceName != {me:String} AND TimeUnix >= toDateTime64({since:String}, 3) LIMIT 1`, { params: { name: SIZE, env: config.mainEnvironment, me: MEASURED_BY, since: dt(now - QUIET) } });
  if (others.length) return false;
  const [found] = await readOnly<{ name: string } & Record<"size" | "deadlocks" | "hit" | "read", number>>(`SELECT datname AS name, pg_database_size(datname)::float8 AS size, deadlocks::float8 AS deadlocks, blks_hit::float8 AS hit, blks_read::float8 AS read FROM pg_stat_database WHERE datname = current_database()`, [], 5000).catch((error) => {
    // Away for a moment: the next minute asks again.
    if (error instanceof HttpError || isAway(error)) return [];
    throw error;
  });
  if (!found) return false;
  const text = (key: string, value: string) => ({ key, value: { stringValue: value } });
  const total = (name: string, unit: string, value: number) => ({ name, unit, sum: { aggregationTemporality: 2, isMonotonic: name !== SIZE, dataPoints: [{ timeUnixNano: String(BigInt(now) * 1_000_000n), asDouble: value, attributes: [text("postgresql.database.name", found.name)] }] } });
  keepOwn({ resourceMetrics: [{ resource: { attributes: [text("service.name", MEASURED_BY)] }, scopeMetrics: [{ metrics: [total(SIZE, "By", found.size), total(DEADLOCKS, "{deadlock}", found.deadlocks), total(HIT, "{blks_hit}", found.hit), total(READ, "{blks_read}", found.read)] }] }] }, { ...HERE, environment: config.mainEnvironment });
  return true;
}

type Slot = { service: string; t: number; size: number; sized: number; deadlocks: number; hit: number; read: number };
/**
 * What the database holds, the share of its reads that its own memory answered, and the deadlocks of the period. Null when nobody measures it.
 * The counters run since Postgres first started, so only their steps count. One that goes down began again: that step is not known, and not counted.
 */
export async function databaseFigures(scope: Scope) {
  const measured = await query<Slot>(
    `SELECT service, t, sumIf(v, name = '${SIZE}') AS size, countIf(name = '${SIZE}') AS sized, sumIf(v, name = '${DEADLOCKS}') AS deadlocks, sumIf(v, name = '${HIT}') AS hit, sumIf(v, name = '${READ}') AS read FROM (
      SELECT service, name, ${bucketOf("at")} AS t, if(name = '${SIZE}', argMax(value, at), sum(if(delta, value, if(nth = 1, 0, greatest(0, value - before))))) AS v FROM (
        SELECT service, name, at, value, delta, lagInFrame(value) OVER own AS before, row_number() OVER own AS nth FROM (
          SELECT ServiceName AS service, MetricName AS name, TimeUnix AS at, sum(Value) AS value, any(AggregationTemporality) = 1 AS delta FROM metrics_sum
          WHERE MetricName IN {names:Array(String)} AND Environment = {env:String} AND TimeUnix >= toDateTime64({from:String}, 3) - INTERVAL 2 MINUTE AND TimeUnix <= toDateTime64({to:String}, 3) GROUP BY service, name, at
        ) WINDOW own AS (PARTITION BY service, name ORDER BY at ROWS BETWEEN 1 PRECEDING AND CURRENT ROW)
      ) WHERE at >= toDateTime64({from:String}, 3) GROUP BY service, name, t
    ) GROUP BY service, t ORDER BY t`,
    { params: { ...scopeParams(scope), names: NAMES } },
  );
  // Around the moment a collector takes over from Vigie, or stops, both have measured the same database.
  const rows = [...Map.groupBy(measured, ({ t }) => t)].map(([t, all]) => {
    const own = all.filter(({ service }) => all.length === 1 || service !== MEASURED_BY);
    const sum = (key: "size" | "sized" | "deadlocks" | "hit" | "read") => own.reduce((total, one) => total + one[key], 0);
    return { t, size: sum("size"), sized: sum("sized"), deadlocks: sum("deadlocks"), hit: sum("hit"), read: sum("read") };
  });
  const last = rows.findLast(({ sized }) => sized);
  if (!last) return null;
  const lined = linedOn(bucketTimes(scope));
  const sum = (key: "deadlocks" | "hit" | "read") => rows.reduce((all, row) => all + row[key], 0);
  const share = (hit: number, read: number) => (hit + read ? hit / (hit + read) : null);
  return {
    now: { size: last.size, deadlocks: sum("deadlocks"), cached: share(sum("hit"), sum("read")) },
    series: { size: lined(rows, (row): number | null => (row.sized ? row.size : null), null), deadlocks: lined(rows, (row) => row.deadlocks, 0), cached: lined(rows, (row) => share(row.hit, row.read), null) },
  };
}

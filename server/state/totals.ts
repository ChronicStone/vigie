import { reading } from "../access/reading.ts";
import { exec, query, whenFree } from "../lib/clickhouse.ts";
import { db } from "./db.ts";
import { uncounted } from "./uncounted.ts";
import { ON_DISK } from "./migrations/on-disk.ts";
import { HOURS_OF_COUNTERS, HOURS_OF_HISTOGRAMS } from "./migrations/counted.ts";

/** Sendings put in order at once. Their labels and their steps are in memory with them. */
const AT_ONCE = { metrics_sum: 400_000, metrics_histogram: 60_000 };
const SLOWLY = { max_threads: 2, max_insert_threads: 1, max_block_size: 8192, min_insert_block_size_rows: 65_536, min_insert_block_size_bytes: 33_554_432, max_bytes_before_external_sort: 100_000_000 };

type Table = keyof typeof AT_ONCE;
const HOURS = { metrics_sum: { table: "metrics_sum_1h", fill: HOURS_OF_COUNTERS }, metrics_histogram: { table: "metrics_histogram_1h", fill: HOURS_OF_HISTOGRAMS } };
/** The same rules as `SinceLast`, for sendings that are stored already: the hour before says what is new in this one. */
const SERIES: Record<Table, { now: string; is: string; steps: string; /** What it says, besides whose it is and when. */ same: string; made: string }> = {
  metrics_sum: { now: "Value", is: "AggregationTemporality = 2 AND IsMonotonic", steps: "", same: "Value", made: "* EXCEPT (Total, Before, SeenAt, Heard, Named, How) REPLACE (multiIf(How = 1, Value, How = 2, Value - Before, 0) AS Added)" },
  metrics_histogram: {
    now: "Count", is: "AggregationTemporality = 2", steps: ", ExplicitBounds", same: "Count, Sum, BucketCounts",
    made: `* EXCEPT (Total, Before, SeenAt, Heard, Named, How, SumBefore, CountsBefore) REPLACE (toUInt8(if(How = 2 AND Count = Before, 0, How)) AS Holds, multiIf(How = 1, Count, How = 2, toUInt64(Count - Before), toUInt64(0)) AS NewCount, multiIf(How = 1, Sum, How = 2 AND Count > Before, Sum - SumBefore, 0) AS NewSum,
      if(How = 2 AND Count > Before, arrayMap((now, was) -> if(now > was, toUInt64(now - was), 0), BucketCounts, arrayResize(CountsBefore, length(BucketCounts))), []) AS NewCounts)`,
  },
};

const worked = (table: Table, hour: number, part: string) => {
  const { now, is, steps, same, made } = SERIES[table];
  const own = `(PARTITION BY Project, Environment, MetricName, ServiceName, Attributes${steps} ORDER BY TimeUnix ROWS BETWEEN 1 PRECEDING AND CURRENT ROW)`;
  const more = table === "metrics_histogram" ? `, lagInFrame(Sum) OVER own AS SumBefore, lagInFrame(BucketCounts) OVER own AS CountsBefore` : "";
  // Each process is in one part whole, or it would look as if it had just begun to count what is in another.
  return `INSERT INTO ${table}_new SELECT ${made} FROM (
    SELECT *, multiIf(NOT Total, 1, SeenAt = toDateTime64(0, 9), if(StartUnix >= TimeUnix - INTERVAL 10 MINUTE OR (Attributes['service.instance.id'] != '' AND (Named < TimeUnix - INTERVAL 1 SECOND OR (Heard < TimeUnix - INTERVAL 1 SECOND AND Heard <= StartUnix + INTERVAL 10 MINUTE) OR Heard <= TimeUnix - INTERVAL 1 HOUR)), 1, 0), StartUnix > SeenAt OR ${now} < Before, 1, 2) AS How FROM (
      SELECT *, ${is} AS Total, lagInFrame(${now}) OVER own AS Before, lagInFrame(TimeUnix) OVER own AS SeenAt${more},
        min(TimeUnix) OVER (PARTITION BY Project, Environment, ServiceName, Attributes['service.instance.id']) AS Heard, min(TimeUnix) OVER (PARTITION BY Project, Environment, ServiceName, Attributes['service.instance.id'], MetricName) AS Named
      FROM (SELECT * FROM ${table} WHERE TimeUnix >= toDateTime(${hour}) - INTERVAL 1 HOUR AND TimeUnix < toDateTime(${hour}) + INTERVAL 1 HOUR AND ${part} LIMIT 1 BY cityHash64(Project, Environment, MetricName, ServiceName, Attributes${steps}, ${same}), TimeUnix) WINDOW own AS ${own}
    )) WHERE TimeUnix >= toDateTime(${hour})`;
};

/**
 * One day of a store from before. It is made aside, one hour at a time, and takes the place of the one that was there: it
 * holds the same sendings, and what was new in each. Done twice, it finds the same, also when the power went as one took
 * the place of the other: both are there then, and a sending counts once.
 */
async function workOut(table: Table, day: string): Promise<void> {
  const aside = `${table}_new`;
  const { table: hours, fill } = HOURS[table];
  const each = await ask<{ hour: number; n: number }>(`SELECT intDiv(toUnixTimestamp(TimeUnix), 3600) * 3600 AS hour, count() AS n FROM ${table} WHERE toDate(TimeUnix) = '${day}' GROUP BY hour ORDER BY hour`);
  await exec(`DROP TABLE IF EXISTS ${aside} SYNC`);
  await exec(`CREATE TABLE ${aside} AS ${table}`);
  await exec(`ALTER TABLE ${aside} MODIFY SETTING ${ON_DISK}`);
  for (const { hour, n } of each) {
    const parts = Math.max(1, Math.ceil((2 * n) / AT_ONCE[table]));
    for (let part = 0; part < parts; part++) await exec(worked(table, hour, parts === 1 ? "1" : `cityHash64(Project, Environment, ServiceName, Attributes['service.instance.id'], if(Attributes['service.instance.id'] = '', cityHash64(MetricName, Attributes), 0)) % ${parts} = ${part}`), { settings: SLOWLY });
  }
  const [now] = await ask<{ n: number }>(`SELECT count() AS n FROM ${table} WHERE toDate(TimeUnix) = '${day}'`);
  // Something of that day came late, while it was made. It would be lost.
  if (now!.n !== each.reduce((sum, { n }) => sum + n, 0)) return workOut(table, day);
  await exec(`ALTER TABLE ${table} REPLACE PARTITION '${day}' FROM ${aside}`);
  await exec(`ALTER TABLE ${hours} DROP PARTITION '${day}'`);
  await exec(`INSERT INTO ${hours} ${fill.replace(`FROM ${table} `, `FROM ${aside} `)}`.replaceAll(`${table}.`, `${aside}.`), { settings: SLOWLY });
  // A merge is written to the disk. Only then is the day done, and is not looked at again.
  await exec(`OPTIMIZE TABLE ${hours} PARTITION '${day}' FINAL`);
  await exec(`DROP TABLE IF EXISTS ${aside} SYNC`);
}
const ask = <T>(sql: string) => reading("everything", () => whenFree(() => query<T>(sql, { timeout: 60 }), 12));
const daysOf = (table: Table, which: string) => ask<{ day: string }>(`SELECT DISTINCT toString(toDate(TimeUnix)) AS day FROM ${table} WHERE toDate(TimeUnix) ${which} ORDER BY day DESC`);
const TABLES = Object.keys(AT_ONCE) as Table[];

/** The day that is not over, before anything more is added to it. The others wait until Vigie answers. */
export async function workOutToday() {
  // Once the days before it are done, what comes says itself what is new in it.
  for (const table of TABLES) if (!read.get(`${DONE} ${table}`)) for (const { day } of await daysOf(table, ">= today()")) await workOut(table, day);
}

/** The store removes a day that was replaced a moment later. Until it surely has, that day is not called done. */
const GONE = 60_000;
const DONE = "metrics worked out until";
/** Older than anything that is kept. */
const ALL = "1970-01-01";
const read = db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?");
const write = db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
async function daysLeft(table: Table) {
  const done = read.get(`${DONE} ${table}`)?.value;
  return done === ALL ? null : daysOf(table, done ? `< '${done}'` : "< today()");
}
/** Said before the first of them is worked out, which may be a while. */
export async function findPast(tables = TABLES) {
  const left = await Promise.all(tables.map(daysLeft));
  uncounted.metrics = left.some((days) => days?.length) ? new Date().toISOString().slice(0, 10) : null;
}

/** Every day before the upgrade, the last one first, while Vigie runs. It goes on from where it stopped. Until its turn, the counters of a day say 0. */
export async function workOutPast(gone = GONE) {
  for (const [nth, table] of TABLES.entries()) {
    const days = await daysLeft(table);
    if (!days) continue;
    // Nothing from before, or all of it: nobody looks again, and tomorrow is not a day from before.
    if (!days.length) { write.run(`${DONE} ${table}`, ALL); continue; }
    const made: { day: string; at: number }[] = [];
    const settle = () => {
      const sure = made.findLast(({ at }) => at <= Date.now() - gone);
      if (sure) write.run(`${DONE} ${table}`, sure.day === days.at(-1)!.day ? ALL : sure.day);
    };
    for (const [i, { day }] of days.entries()) {
      await workOut(table, day);
      uncounted.metrics = day;
      made.push({ day, at: Date.now() });
      settle();
      console.warn(`Working out once what was new in ${table}: ${day}, ${i + 1} of ${days.length} days.`);
    }
    await findPast(TABLES.slice(nth + 1));
    await Bun.sleep(gone);
    settle();
  }
}

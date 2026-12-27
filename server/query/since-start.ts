import { every, join, raw, sql, type Sql } from "./sql.ts";

/** A step is drawn as so many values, evenly laid from its start to its end. */
const PARTS = 10;
const HOUR = 3_600_000;
/** Under this, the sendings themselves are as quick. */
const LONG = 6 * HOUR;

export type Asking = {
  environment: string;
  from: number;
  to: number;
  /** How long each moment of the answer is, 0 for one answer over all of it. Left out, each sending is on its own. */
  cell?: number;
  /** The attributes the question reads. The others are not, and what differs only by them is one. Left out, all of them. */
  reads?: readonly string[];
};
/** A sending, or an hour of them. What is new in each was worked out when it arrived: `server/ingest/since-last.ts`. */
type Part = "sendings" | "hours";
const NAMED = raw("ServiceName, MetricName, MetricUnit");

/** The whole hours of a period are read from the tables that hold them summed up, when no moment of the answer is shorter. */
function partsOf({ from, to, cell }: Asking): { part: Part; from: number; to: number }[] {
  const [first, last] = [Math.ceil(from / HOUR) * HOUR, Math.floor(to / HOUR) * HOUR];
  if (cell === undefined || cell % HOUR || to - from < LONG) return [{ part: "sendings", from, to }];
  return [{ part: "sendings", from, to: first }, { part: "hours", from: first, to: last }, { part: "sendings", from: last, to } as const].filter((one): one is { part: Part; from: number; to: number } => one.to > one.from);
}
const during = ({ environment }: Asking, part: Part, from: number, to: number) =>
  part === "hours" ? sql`Environment = ${environment} AND Hour >= toDateTime(${from / 1000}) AND Hour < toDateTime(${to / 1000})` : sql`Environment = ${environment} AND TimeUnix >= fromUnixTimestamp64Milli(${from}) AND TimeUnix < fromUnixTimestamp64Milli(${to})`;
const labels = ({ reads }: Asking) => (reads ? sql`CAST(${reads.length ? sql`map(${join(reads.flatMap((name) => [sql`${name}`, sql`Attributes[${name}]`]))})` : raw("map()")}, 'Map(LowCardinality(String), String)')` : raw("Attributes"));

/** Counters: `Value` is what was sent, `Added` how much more that is than the time before, for each `Weight` of sendings. A total that also goes down is a level, and adds nothing: `Added` is null. */
export function counters(asking: Asking, conditions: readonly Sql[]): Sql {
  const read = partsOf(asking).map(({ part, from, to }) =>
    part === "hours"
      ? sql`SELECT toDateTime64(Hour, 9) AS TimeUnix, ${labels(asking)} AS Labels, ${NAMED}, Total / Sendings AS Value, Sendings AS Weight, Least, Most, if(AggregationTemporality = 2 AND NOT IsMonotonic, NULL, metrics_sum_1h.Added) AS Added, IsMonotonic, AggregationTemporality FROM metrics_sum_1h PREWHERE ${during(asking, part, from, to)} WHERE ${every(conditions)}`
      : sql`SELECT TimeUnix, ${labels(asking)} AS Labels, ${NAMED}, Value, toUInt64(1) AS Weight, Value AS Least, Value AS Most, if(AggregationTemporality = 2 AND NOT IsMonotonic, NULL, metrics_sum.Added) AS Added, IsMonotonic, AggregationTemporality FROM metrics_sum PREWHERE ${during(asking, part, from, to)} WHERE ${every(conditions)}`);
  // One name for one thing: inside, the conditions speak of the labels as they were sent.
  return sql`SELECT * EXCEPT Labels, Labels AS Attributes FROM (${join(read, " UNION ALL ")})`;
}

/**
 * Histograms, as the values they were made of: `Value`, and how many of them, `Weight`. So apps whose steps are not the
 * same add up, and every question on a number is asked of them as of any other.
 *
 * A histogram says how many fell between two steps, and not where. Within a step they are taken as evenly spread, as
 * everyone does. What it does say exactly stays exact: `Mean` is the true average, `Least` and `Most` its ends.
 *
 * `spread` false gives one row for each sending, with its average: for a list, or for SQL written by hand. Otherwise those
 * of one moment that have the same steps and the same labels are one histogram, however many sent it.
 */
export function histograms(asking: Asking, conditions: readonly Sql[], spread: boolean): Sql {
  const { from, cell } = asking;
  if (!spread) return sql`SELECT TimeUnix, Attributes, ${NAMED}, NewSum / NewCount AS Value, NewCount AS Weight, Value AS Mean, Value AS Least, Value AS Most FROM metrics_histogram PREWHERE ${during(asking, "sendings", asking.from, asking.to)} WHERE ${every([raw("NewCount > 0"), ...conditions])}`;
  const read = partsOf(asking).map(({ part, from, to }) =>
    part === "hours"
      ? sql`SELECT toInt64(toUnixTimestamp(Hour)) * 1000 AS At, ${labels(asking)} AS Labels, ${NAMED}, Steps, Count AS Weighs, metrics_histogram_1h.Sum AS Summed, finalizeAggregation(Counts) AS Counted, Least AS Min, Most AS Max, Endless FROM metrics_histogram_1h PREWHERE ${during(asking, part, from, to)} WHERE ${every(conditions)}`
      : sql`SELECT toUnixTimestamp64Milli(TimeUnix) AS At, ${labels(asking)} AS Labels, ${NAMED}, ExplicitBounds AS Steps, NewCount AS Weighs, NewSum AS Summed, if(Holds = 1, BucketCounts, NewCounts) AS Counted, Min, Max, toUInt64(AggregationTemporality = 2 OR Min IS NULL OR Max IS NULL) AS Endless FROM metrics_histogram PREWHERE ${during(asking, part, from, to)} WHERE ${every([raw("NewCount > 0"), ...conditions])}`);
  // Those without steps say an average, and nothing else tells how they were spread: they stay apart, up to fifty in a moment.
  const apart = cell === undefined ? raw("At") : sql`if(empty(Steps), intDiv(At, ${Math.max(1, Math.floor((cell || asking.to - from) / 50))}), 0)`;
  const moment = cell === undefined ? raw("At") : cell ? sql`intDiv(At, ${cell}) * ${cell}` : sql`${from}`;
  const merged = sql`SELECT fromUnixTimestamp64Milli(toInt64(${moment})) AS TimeUnix, ${apart} AS Apart, Labels AS Attributes, ${NAMED}, Steps,
      sum(Weighs) AS Weighed, sum(Summed) / Weighed AS Mean, sumForEach(Counted) AS Counts, min(Min) AS Lower, max(Max) AS Upper, sum(Endless) = 0 AS Ends
    FROM (${join(read, " UNION ALL ")}) GROUP BY TimeUnix, Apart, Labels, ${NAMED}, Steps`;
  // The first step has no start and the last no end, unless the app says its lowest and its highest.
  const filled = sql`SELECT TimeUnix, Attributes, ${NAMED}, Weighed, Mean, Lower, Upper, Ends,
      arrayFilter(step -> step.3 > 0, arrayMap((count, i) -> (
        if(i = 1, least(ifNull(Lower, least(0, Steps[1])), Steps[1]), greatest(Steps[i - 1], ifNull(Lower, Steps[i - 1]))),
        if(i > length(Steps), ifNull(Upper, Steps[-1]), least(Steps[i], ifNull(Upper, Steps[i]))),
        count), Counts, arrayEnumerate(Counts))) AS Filled,
      empty(Steps) OR empty(Filled) AS Bare
    FROM (${merged})`;
  const valued = sql`SELECT TimeUnix, Attributes, ${NAMED}, Mean,
      if(Bare, Mean, Filled[1].1) AS Lowest, if(Bare, Mean, greatest(Filled[-1].1, Filled[-1].2)) AS Highest,
      if(Ends, ifNull(Lower, Lowest), Lowest) AS Least, if(Ends, ifNull(Upper, Highest), Highest) AS Most,
      if(Bare, [(Mean, Weighed)], arrayFlatten(arrayMap(step -> arrayMap(part -> (
        step.1 + greatest(step.2 - step.1, 0) * (part - 0.5) / least(step.3, ${raw(String(PARTS))}),
        toUInt64(intDiv(step.3 * part, least(step.3, ${raw(String(PARTS))})) - intDiv(step.3 * (part - 1), least(step.3, ${raw(String(PARTS))})))
      ), range(1, least(step.3, ${raw(String(PARTS))}) + 1)), Filled))) AS Points
    FROM (${filled})`;
  return sql`SELECT TimeUnix, Attributes, ${NAMED}, Point.1 AS Value, Point.2 AS Weight, Mean, Least, Most FROM (${valued}) ARRAY JOIN Points AS Point`;
}

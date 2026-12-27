import { type TelemetryMigration } from "./telemetry.ts";

/** One hour of each series: how much was added, and where it stood. */
export const HOURS_OF_COUNTERS = `SELECT toDateTime(intDiv(toUnixTimestamp(TimeUnix), 3600) * 3600) AS Hour, MetricName, MetricUnit, ServiceName, Environment, Project, IsMonotonic, AggregationTemporality, Attributes,
    sum(metrics_sum.Added) AS Added, count() AS Sendings, sum(Value) AS Total, min(Value) AS Least, max(Value) AS Most
  FROM metrics_sum GROUP BY Hour, MetricName, MetricUnit, ServiceName, Environment, Project, IsMonotonic, AggregationTemporality, Attributes`;
/** One hour of each series, as one histogram of what was new. */
export const HOURS_OF_HISTOGRAMS = `SELECT toDateTime(intDiv(toUnixTimestamp(TimeUnix), 3600) * 3600) AS Hour, MetricName, MetricUnit, ServiceName, Environment, Project, ExplicitBounds AS Steps, Attributes,
    sum(NewCount) AS Count, sum(NewSum) AS Sum, sumForEachState(if(Holds = 1, BucketCounts, NewCounts)) AS Counts,
    min(Min) AS Least, max(Max) AS Most, countIf(AggregationTemporality = 2 OR Min IS NULL OR Max IS NULL) AS Endless
  FROM metrics_histogram WHERE NewCount > 0 GROUP BY Hour, MetricName, MetricUnit, ServiceName, Environment, Project, Steps, Attributes`;

const series = `Hour DateTime CODEC(Delta, ZSTD(1)),
      MetricName LowCardinality(String),
      MetricUnit LowCardinality(String),
      ServiceName LowCardinality(String),
      Environment LowCardinality(String),
      Project LowCardinality(String)`;
const kept = (after: string, days: string) => `ENGINE = AggregatingMergeTree PARTITION BY toDate(Hour) ORDER BY (MetricName, Environment, Project, ServiceName, Hour, ${after}) TTL Hour + INTERVAL ${days} DAY SETTINGS ttl_only_drop_parts = 1, non_replicated_deduplication_window = 1000`;

/**
 * What is new in each sending is kept in it, and summed up by the hour. Rows from before are worked out once, by
 * `server/state/totals.ts`: today's before Vigie starts, the other days while it runs.
 */
export const COUNTED_ONCE: TelemetryMigration = {
  name: "what is new in each metric",
  statements: ({ expiries = {} }) => {
    /** As long as the sendings themselves, which their owner may keep longer than we do. */
    const daysOf = (table: string) => /toIntervalDay\((\d+)\)/.exec(expiries[table] ?? "")?.[1] ?? "30";
    return [
    "ALTER TABLE metrics_sum ADD COLUMN IF NOT EXISTS Added Float64 DEFAULT if(AggregationTemporality = 2 AND IsMonotonic, 0, Value) CODEC(ZSTD(1))",
    `ALTER TABLE metrics_histogram ADD COLUMN IF NOT EXISTS Holds UInt8 DEFAULT if(AggregationTemporality = 2, 0, 1), ADD COLUMN IF NOT EXISTS NewCount UInt64 DEFAULT if(Holds = 1, Count, 0) CODEC(ZSTD(1)),
      ADD COLUMN IF NOT EXISTS NewSum Float64 DEFAULT if(Holds = 1, Sum, 0) CODEC(ZSTD(1)), ADD COLUMN IF NOT EXISTS NewCounts Array(UInt64) CODEC(ZSTD(1))`,
    "DROP VIEW IF EXISTS metrics_sum_1h_mv",
    "DROP VIEW IF EXISTS metrics_histogram_1h_mv",
    `CREATE TABLE IF NOT EXISTS metrics_sum_1h (
      ${series},
      IsMonotonic Bool,
      AggregationTemporality UInt8,
      Attributes Map(LowCardinality(String), String) CODEC(ZSTD(1)),
      Added SimpleAggregateFunction(sum, Float64) CODEC(ZSTD(1)),
      Sendings SimpleAggregateFunction(sum, UInt64) CODEC(ZSTD(1)),
      Total SimpleAggregateFunction(sum, Float64) CODEC(ZSTD(1)),
      Least SimpleAggregateFunction(min, Float64) CODEC(ZSTD(1)),
      Most SimpleAggregateFunction(max, Float64) CODEC(ZSTD(1))
    ) ${kept("IsMonotonic, AggregationTemporality, MetricUnit, Attributes", daysOf("metrics_sum"))}`,
    `CREATE TABLE IF NOT EXISTS metrics_histogram_1h (
      ${series},
      Steps Array(Float64) CODEC(ZSTD(1)),
      Attributes Map(LowCardinality(String), String) CODEC(ZSTD(1)),
      Count SimpleAggregateFunction(sum, UInt64) CODEC(ZSTD(1)),
      Sum SimpleAggregateFunction(sum, Float64) CODEC(ZSTD(1)),
      Counts AggregateFunction(sumForEach, Array(UInt64)) CODEC(ZSTD(1)),
      Least SimpleAggregateFunction(min, Nullable(Float64)) CODEC(ZSTD(1)),
      Most SimpleAggregateFunction(max, Nullable(Float64)) CODEC(ZSTD(1)),
      Endless SimpleAggregateFunction(sum, UInt64) CODEC(ZSTD(1))
    ) ${kept("MetricUnit, Steps, Attributes", daysOf("metrics_histogram"))}`,
    `CREATE MATERIALIZED VIEW metrics_sum_1h_mv TO metrics_sum_1h AS ${HOURS_OF_COUNTERS}`,
    `CREATE MATERIALIZED VIEW metrics_histogram_1h_mv TO metrics_histogram_1h AS ${HOURS_OF_HISTOGRAMS}`,
    ];
  },
};

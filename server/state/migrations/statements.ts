import { type TelemetryMigration } from "./telemetry.ts";

/**
 * Statements that differ only in their values count as one. ClickHouse takes a quoted name with several digits for a
 * value too: `"parcels_2024"` became `?`, and was the same as `"parcels_2025"`. Names are kept from here on. A statement
 * without such a name keeps the number it had, so its history goes on.
 */
export const NAMES_KEPT: TelemetryMigration = {
  name: "names of tables in statements",
  statements: () => [
    "ALTER TABLE spans MODIFY COLUMN DbStatementHash UInt64 MATERIALIZED cityHash64(normalizeQueryKeepNames(DbStatement))",
    "DROP VIEW IF EXISTS query_1m_mv",
    `CREATE MATERIALIZED VIEW query_1m_mv TO query_1m AS SELECT toStartOfMinute(Timestamp) AS Minute, Environment, Project, ServiceName, DbStatementHash AS Hash,
      any(normalizeQueryKeepNames(DbStatement)) AS Statement,
      any(splitByChar(' ', upper(trimLeft(DbStatement)))[1]) AS Operation,
      count() AS Calls, countIf(StatusCode = 'Error') AS Errors,
      sum(spans.Duration / 1e6) AS Duration,
      quantilesTDigestState(0.5, 0.95)(toFloat64(spans.Duration / 1e6)) AS Quantiles,
      max(toDateTime(Timestamp)) AS LastSeen
    FROM spans WHERE DbStatement != ''
    GROUP BY Minute, Environment, Project, ServiceName, Hash`,
  ],
};

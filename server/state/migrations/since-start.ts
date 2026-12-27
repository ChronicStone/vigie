import { type TelemetryMigration } from "./telemetry.ts";

/**
 * Most OpenTelemetry clients send how much there was since the app started, and not since the last time. Without these, a
 * histogram was counted again at each sending, and what a new app had already counted was lost. Rows from before say 0 and
 * 1970: a histogram is read as it always was, and the first total of a counter as one that nobody knows the start of.
 */
export const SINCE_START: TelemetryMigration = {
  name: "metrics that count since the start",
  statements: () => [
    "ALTER TABLE metrics_histogram ADD COLUMN IF NOT EXISTS AggregationTemporality UInt8, ADD COLUMN IF NOT EXISTS StartUnix DateTime64(9) CODEC(Delta, ZSTD(1))",
    "ALTER TABLE metrics_sum ADD COLUMN IF NOT EXISTS StartUnix DateTime64(9) CODEC(Delta, ZSTD(1))",
  ],
};

import { type TelemetryMigration } from "./telemetry.ts";

const RECEIVED = ["spans", "logs", "metrics_gauge", "metrics_sum", "metrics_histogram"];

/**
 * The limit on who may read what is a condition on the project, and rows of V1 have none written down: every read then
 * worked it out again. ClickHouse writes them on its own time, after the server has started.
 */
export const PROJECT_WRITTEN: TelemetryMigration = {
  name: "the project of rows from before",
  statements: () => RECEIVED.flatMap((table) => [`ALTER TABLE ${table} MODIFY COLUMN Project LowCardinality(String) DEFAULT ''`, `ALTER TABLE ${table} MATERIALIZE COLUMN Project`]),
};

/** What is counted as rows arrive. */
const COUNTED = ["trace_index", "req_1m", "task_1m", "query_1m", "edges_5m"];
/** The store remembers its last batches. One it took without its answer reaching Vigie is sent again, and is then known. */
export const EACH_BATCH_ONCE: TelemetryMigration = {
  name: "each batch once",
  statements: () => [...RECEIVED, ...COUNTED].map((table) => `ALTER TABLE ${table} MODIFY SETTING non_replicated_deduplication_window = 1000`),
};

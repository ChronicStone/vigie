import { type TelemetryMigration } from "./telemetry.ts";

/** What a span is to an AI model: a call to it, an agent, or a tool. Written on arrival, so rows from before are read as '' without opening their attributes. */
export const MODEL_CALLS: TelemetryMigration = {
  name: "calls to AI models",
  statements: () => ["ALTER TABLE spans ADD COLUMN IF NOT EXISTS AiKind LowCardinality(String) AFTER StatusMessage, ADD INDEX IF NOT EXISTS idx_ai AiKind TYPE set(4) GRANULARITY 4"],
};

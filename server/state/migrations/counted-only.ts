import { type TelemetryMigration } from "./telemetry.ts";

/** What stands for a request or a run whose line the app did not keep. Rows from before are lines: an absent column reads as false, for nothing. */
export const COUNTED_ONLY: TelemetryMigration = {
  name: "what is counted and is no line",
  statements: () => ["ALTER TABLE logs ADD COLUMN IF NOT EXISTS Counted Bool DEFAULT false AFTER Kinds"],
};

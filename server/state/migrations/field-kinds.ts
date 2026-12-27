import { type TelemetryMigration } from "./telemetry.ts";

/**
 * What the text of a field does not say by itself: `server/lib/field-kinds.ts` says how it is read. Only the fields that
 * would be misread have an entry, so an event takes no more place than before. Rows from before have none.
 */
export const FIELD_KINDS: TelemetryMigration = {
  name: "what each field is",
  statements: () => ["ALTER TABLE logs ADD COLUMN IF NOT EXISTS Kinds Map(LowCardinality(String), LowCardinality(String)) CODEC(ZSTD(1)) AFTER LogAttributes"],
};

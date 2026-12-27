import { type TelemetryMigration } from "./telemetry.ts";

/**
 * An event that the SDK sends says what it is. One whose field is called `method`, such as a card or a transfer, was counted
 * as a request, and it is none. Rows from before keep the kind they have.
 */
export const SAID_BY_APP: TelemetryMigration = {
  name: "an event of the app is no request",
  statements: () => ["ALTER TABLE logs MODIFY COLUMN Kind LowCardinality(String) MATERIALIZED multiIf(LogAttributes['vigie.is'] != '', 'operation', LogAttributes['method'] != '', 'request', LogAttributes['task.kind'] != '', 'task', LogAttributes['operation'] != '', 'operation', 'log')"],
};

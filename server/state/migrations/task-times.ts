import { TIMED } from "../../lib/took.ts";
import { type TelemetryMigration } from "./telemetry.ts";

/** A run that did not say how long it took was summed up as one of 0 ms. What fills the summary now leaves it out of the times, and still counts it. */
export const TASK_TIMES: TelemetryMigration = {
  name: "jobs that did not say how long",
  statements: () => [
    "DROP VIEW IF EXISTS task_1m_mv",
    `CREATE MATERIALIZED VIEW task_1m_mv TO task_1m AS SELECT toStartOfMinute(Timestamp) AS Minute, Environment, Project, TaskKind, Outcome,
      count() AS Attempts, sum(toFloat64(DurationMs)) AS Duration,
      quantilesTDigestStateIf(0.5, 0.95)(DurationMs, ${TIMED}) AS Quantiles
    FROM logs WHERE Kind = 'task'
    GROUP BY Minute, Environment, Project, TaskKind, Outcome`,
  ],
};

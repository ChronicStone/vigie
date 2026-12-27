import { type TelemetryMigration } from "./telemetry.ts";

/**
 * The moment something was said, as one number: numbers compare many times faster than pairs. Of two things said at the
 * same moment, the one that comes later in the life of a run is the larger.
 */
const place = (moment: string, rank: string) => `toUnixTimestamp64Micro(toDateTime64(${moment}, 6)) * 4 + ${rank}`;
/** A try that ended with one of these is followed by another. */
const GOES_ON = "'RETRY', 'WAIT', 'AGAIN', 'LEASE_LOST', 'REQUEUED'";
/** The other tries that failed without their job having failed: somebody stopped it, or it had nothing to do. */
const NOT_ITS_FAULT = "'SKIP', 'SKIPPED', 'CANCELLED'";

/** A worker took the run, or a try of it ended. */
const FROM_LOGS = `SELECT Timestamp, Environment, Project, cityHash64(TaskId) AS Run, TaskId, if(Kind = 'task', toString(TaskKind), substring(toString(Operation), 6)) AS TaskKind,
    if(Kind = 'task', 'ended', 'started') AS Said, ${place("Timestamp", "if(Kind = 'task', 2, 1)")} AS Place,
    toUInt8(Kind = 'task' AND LogAttributes['taskOutcome.type'] NOT IN (${GOES_ON})) AS Settled,
    toUInt8(Kind = 'task' AND logs.Outcome = 'failed' AND LogAttributes['taskOutcome.type'] NOT IN (${GOES_ON}, ${NOT_ITS_FAULT})) AS Failed, if(Kind = 'task', toString(logs.Outcome), '') AS Outcome,
    LogAttributes['task.key'] AS TaskKey, if(LogAttributes['task.subject.id'] != '', LogAttributes['task.subject.id'], LogAttributes['task.key']) AS Subject, AccountId,
    LogAttributes['task.retryAt'] AS RunAt, LogAttributes['workerId'] AS Worker,
    if(LogAttributes['taskOutcome.code'] != '', LogAttributes['taskOutcome.code'], LogAttributes['taskOutcome.reason']) AS Reason, TraceId
  FROM logs WHERE TaskId != '' AND (Kind = 'task' OR LogAttributes['action'] = 'task.started')`;
/** It entered its queue. */
const FROM_SPANS = `SELECT Timestamp, Environment, Project, cityHash64(facts['task.id']) AS Run, facts['task.id'] AS TaskId, facts['task.kind'] AS TaskKind,
    'recorded' AS Said, ${place("happened", "0")} AS Place, toUInt8(0) AS Settled, toUInt8(0) AS Failed, '' AS Outcome,
    facts['task.key'] AS TaskKey, if(facts['task.subject.id'] != '', facts['task.subject.id'], facts['task.key']) AS Subject, facts['workspace.accountId'] AS AccountId,
    facts['task.runAt'] AS RunAt, '' AS Worker, '' AS Reason, TraceId
  FROM spans ARRAY JOIN EventsName AS event, EventsAttributes AS facts, EventsTimestamp AS happened
  WHERE has(EventsName, 'task.recorded') AND event = 'task.recorded' AND facts['task.id'] != ''`;

const LITTLE_AT_A_TIME = "SETTINGS max_threads = 1, max_insert_threads = 1, max_block_size = 8192, min_insert_block_size_rows = 65536, min_insert_block_size_bytes = 33554432, max_bytes_before_external_group_by = 100000000";
/** What was written before the upgrade is read again, from what each run said in the logs and in the spans. `runs`: of these alone. */
export const saidBefore = (when: string, runs?: string) => [
  `${runs ? FROM_LOGS.replace("FROM logs WHERE", `FROM logs PREWHERE TaskId != '' AND cityHash64(TaskId) IN (${runs}) WHERE`) : FROM_LOGS} AND ${when} ${LITTLE_AT_A_TIME}`,
  `${FROM_SPANS} AND ${when}${runs ? ` AND cityHash64(facts['task.id']) IN (${runs})` : ""} ${LITTLE_AT_A_TIME}`,
];
/** In days. Vigie starts with these, and `server/state/run-past.ts` writes the older ones while it runs. */
export const AT_START = 7;
/** As far back as the traces that say when a run entered its queue. The store refuses a batch of more than a hundred days. */
export const HISTORY = 31;
const OLDER = `toDate(Timestamp) < today() - ${AT_START} AND toDate(Timestamp) >= today() - ${HISTORY}`;
/**
 * What waits, runs or is planned is asked from the first second, by the alerts too. Of these runs all is known then, however
 * old: those that were not over when last heard of, and those that somebody planned long before their time.
 */
const NOT_OVER = `SELECT Run FROM run_events GROUP BY Run HAVING maxIf(Place, Settled) < max(Place)
  UNION ALL SELECT cityHash64(facts['task.id']) AS Run FROM spans ARRAY JOIN EventsName AS event, EventsAttributes AS facts WHERE has(EventsName, 'task.recorded') AND event = 'task.recorded' AND ${OLDER} AND parseDateTime64BestEffortOrZero(facts['task.runAt'], 3) >= now() - INTERVAL ${AT_START} DAY`;

/**
 * What was said of each run, next to what else was said of it. `Run` is its id as a number: a day of half a million runs is
 * summed in half the time and a third of the memory. Which runs are not over is asked by half of the pages, and
 * read from the logs and the spans it took the memory of a small server.
 */
export const RUN_EVENTS: TelemetryMigration = {
  name: "what was said of each run",
  statements: () => [
    "DROP VIEW IF EXISTS run_events_logs_mv",
    "DROP VIEW IF EXISTS run_events_spans_mv",
    "DROP TABLE IF EXISTS run_events",
    `CREATE TABLE run_events (
      Timestamp DateTime64(9) CODEC(Delta, ZSTD(1)),
      Environment LowCardinality(String),
      Project LowCardinality(String),
      Run UInt64 CODEC(Delta, ZSTD(1)),
      TaskId String CODEC(ZSTD(1)),
      TaskKind LowCardinality(String),
      Said LowCardinality(String),
      Place Int64 CODEC(ZSTD(1)),
      Settled UInt8,
      Failed UInt8,
      Outcome LowCardinality(String),
      TaskKey String CODEC(ZSTD(1)),
      Subject String CODEC(ZSTD(1)),
      AccountId String CODEC(ZSTD(1)),
      RunAt String CODEC(ZSTD(1)),
      Worker LowCardinality(String),
      Reason LowCardinality(String),
      TraceId String CODEC(ZSTD(1))
    ) ENGINE = MergeTree PARTITION BY toDate(Timestamp)
    ORDER BY (Environment, Run)
    TTL toDateTime(Timestamp) + INTERVAL 30 DAY
    SETTINGS ttl_only_drop_parts = 1, index_granularity = 512, non_replicated_deduplication_window = 1000`,
    ...[...saidBefore(`toDate(Timestamp) >= today() - ${AT_START}`), ...saidBefore(OLDER, NOT_OVER)].map((sql) => `INSERT INTO run_events ${sql}`),
    `CREATE MATERIALIZED VIEW run_events_logs_mv TO run_events AS ${FROM_LOGS}`,
    `CREATE MATERIALIZED VIEW run_events_spans_mv TO run_events AS ${FROM_SPANS}`,
  ],
};

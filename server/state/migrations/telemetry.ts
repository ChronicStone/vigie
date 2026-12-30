import { AS_USUAL, ON_DISK } from "./on-disk.ts";
import { COUNTED_ONCE } from "./counted.ts";
import { COUNTED_ONLY } from "./counted-only.ts";
import { FIELD_KINDS } from "./field-kinds.ts";
import { TASK_TIMES } from "./task-times.ts";
import { FLOW_DAYS, FLOW_LINES } from "./flow-lines.ts";
import { VISITS } from "./visits.ts";
import { MODEL_CALLS } from "./models.ts";
import { EACH_BATCH_ONCE, PROJECT_WRITTEN } from "./reading.ts";
import { RUN_EVENTS } from "./run-events.ts";
import { SAID_BY_APP } from "./said-by-app.ts";
import { SINCE_START } from "./since-start.ts";
import { NAMES_KEPT } from "./statements.ts";

/**
 * One step of ClickHouse's history. A released step never changes. ClickHouse has no transactions, so a step that
 * stopped halfway runs again from its first statement: each one must accept having already been done.
 */
export type TelemetryMigration = { name: string; statements(server: { mainEnvironment: string; /** How each table lets go of old rows now: an owner may have changed it. */ expiries?: Readonly<Record<string, string>> }): string[] };

/** The tables as V1 made them, with the column names of the OpenTelemetry ClickHouse exporter. */
const V1 = [
  `CREATE TABLE IF NOT EXISTS spans (
    Timestamp DateTime64(9) CODEC(Delta, ZSTD(1)),
    TraceId String CODEC(ZSTD(1)),
    SpanId String CODEC(ZSTD(1)),
    ParentSpanId String CODEC(ZSTD(1)),
    SpanName LowCardinality(String),
    SpanKind LowCardinality(String),
    ServiceName LowCardinality(String),
    Environment LowCardinality(String),
    ServiceVersion LowCardinality(String),
    InstanceId LowCardinality(String),
    Duration UInt64 CODEC(ZSTD(1)),
    StatusCode LowCardinality(String),
    StatusMessage String CODEC(ZSTD(1)),
    SpanAttributes Map(LowCardinality(String), String) CODEC(ZSTD(1)),
    ResourceAttributes Map(LowCardinality(String), String) CODEC(ZSTD(1)),
    EventsTimestamp Array(DateTime64(9)) CODEC(ZSTD(1)),
    EventsName Array(LowCardinality(String)) CODEC(ZSTD(1)),
    EventsAttributes Array(Map(LowCardinality(String), String)) CODEC(ZSTD(1)),
    HttpRoute LowCardinality(String) MATERIALIZED SpanAttributes['http.route'],
    HttpStatus UInt16 MATERIALIZED toUInt16OrZero(if(SpanAttributes['http.response.status_code'] != '', SpanAttributes['http.response.status_code'], SpanAttributes['http.status_code'])),
    DbStatement String MATERIALIZED if(SpanAttributes['db.query.text'] != '', SpanAttributes['db.query.text'], SpanAttributes['db.statement']) CODEC(ZSTD(1)),
    DbStatementHash UInt64 MATERIALIZED cityHash64(normalizeQuery(DbStatement)),
    PeerHost LowCardinality(String) MATERIALIZED if(SpanAttributes['server.address'] != '', SpanAttributes['server.address'], SpanAttributes['net.peer.name']),
    TaskKind LowCardinality(String) MATERIALIZED SpanAttributes['task.kind'],
    TaskId String MATERIALIZED SpanAttributes['task.id'],
    UserId String MATERIALIZED SpanAttributes['user.id'],
    AccountId String MATERIALIZED SpanAttributes['workspace.accountId'],
    INDEX idx_trace TraceId TYPE bloom_filter(0.01) GRANULARITY 1,
    INDEX idx_task TaskId TYPE bloom_filter(0.01) GRANULARITY 1
  ) ENGINE = MergeTree
  PARTITION BY toDate(Timestamp)
  ORDER BY (ServiceName, SpanName, toDateTime(Timestamp))
  TTL toDateTime(Timestamp) + INTERVAL 30 DAY
  SETTINGS ttl_only_drop_parts = 1`,

  `CREATE TABLE IF NOT EXISTS logs (
    Timestamp DateTime64(9) CODEC(Delta, ZSTD(1)),
    EventId String CODEC(ZSTD(1)),
    TraceId String CODEC(ZSTD(1)),
    SpanId String CODEC(ZSTD(1)),
    SeverityText LowCardinality(String),
    SeverityNumber UInt8,
    ServiceName LowCardinality(String),
    Environment LowCardinality(String),
    ServiceVersion LowCardinality(String),
    InstanceId LowCardinality(String),
    Body String CODEC(ZSTD(1)),
    LogAttributes Map(LowCardinality(String), String) CODEC(ZSTD(1)),
    ResourceAttributes Map(LowCardinality(String), String) CODEC(ZSTD(1)),
    Kind LowCardinality(String) MATERIALIZED multiIf(LogAttributes['method'] != '', 'request', LogAttributes['task.kind'] != '', 'task', LogAttributes['operation'] != '', 'operation', 'log'),
    Operation LowCardinality(String) MATERIALIZED LogAttributes['operation'],
    Outcome LowCardinality(String) MATERIALIZED LogAttributes['outcome'],
    Status UInt16 MATERIALIZED toUInt16OrZero(LogAttributes['status']),
    Method LowCardinality(String) MATERIALIZED LogAttributes['method'],
    Route LowCardinality(String) MATERIALIZED LogAttributes['route.pattern'],
    DurationMs Float32 MATERIALIZED toFloat32OrZero(if(LogAttributes['durationMs'] != '', LogAttributes['durationMs'], LogAttributes['duration'])),
    DbQueries UInt32 MATERIALIZED toUInt32OrZero(LogAttributes['db.queries']),
    TaskKind LowCardinality(String) MATERIALIZED LogAttributes['task.kind'],
    TaskId String MATERIALIZED LogAttributes['task.id'],
    UserId String MATERIALIZED LogAttributes['user.id'],
    AccountId String MATERIALIZED LogAttributes['workspace.accountId'],
    Fingerprint String MATERIALIZED LogAttributes['vigie.fingerprint'],
    INDEX idx_trace TraceId TYPE bloom_filter(0.01) GRANULARITY 1,
    INDEX idx_event EventId TYPE bloom_filter(0.01) GRANULARITY 1,
    INDEX idx_body Body TYPE tokenbf_v1(32768, 3, 0) GRANULARITY 1,
    INDEX idx_fp Fingerprint TYPE bloom_filter(0.01) GRANULARITY 1
  ) ENGINE = MergeTree
  PARTITION BY toDate(Timestamp)
  ORDER BY (ServiceName, Kind, toDateTime(Timestamp))
  TTL toDateTime(Timestamp) + INTERVAL 90 DAY
  SETTINGS ttl_only_drop_parts = 1`,

  `CREATE TABLE IF NOT EXISTS metrics_gauge (
    TimeUnix DateTime64(9) CODEC(Delta, ZSTD(1)),
    MetricName LowCardinality(String),
    MetricUnit LowCardinality(String),
    MetricDescription LowCardinality(String),
    ServiceName LowCardinality(String),
    Environment LowCardinality(String),
    Attributes Map(LowCardinality(String), String) CODEC(ZSTD(1)),
    Value Float64 CODEC(ZSTD(1))
  ) ENGINE = MergeTree PARTITION BY toDate(TimeUnix) ORDER BY (MetricName, ServiceName, toDateTime(TimeUnix))
  TTL toDateTime(TimeUnix) + INTERVAL 30 DAY SETTINGS ttl_only_drop_parts = 1`,

  `CREATE TABLE IF NOT EXISTS metrics_sum (
    TimeUnix DateTime64(9) CODEC(Delta, ZSTD(1)),
    MetricName LowCardinality(String),
    MetricUnit LowCardinality(String),
    MetricDescription LowCardinality(String),
    ServiceName LowCardinality(String),
    Environment LowCardinality(String),
    Attributes Map(LowCardinality(String), String) CODEC(ZSTD(1)),
    Value Float64 CODEC(ZSTD(1)),
    IsMonotonic Bool,
    AggregationTemporality UInt8
  ) ENGINE = MergeTree PARTITION BY toDate(TimeUnix) ORDER BY (MetricName, ServiceName, toDateTime(TimeUnix))
  TTL toDateTime(TimeUnix) + INTERVAL 30 DAY SETTINGS ttl_only_drop_parts = 1`,

  `CREATE TABLE IF NOT EXISTS metrics_histogram (
    TimeUnix DateTime64(9) CODEC(Delta, ZSTD(1)),
    MetricName LowCardinality(String),
    MetricUnit LowCardinality(String),
    MetricDescription LowCardinality(String),
    ServiceName LowCardinality(String),
    Environment LowCardinality(String),
    Attributes Map(LowCardinality(String), String) CODEC(ZSTD(1)),
    Count UInt64 CODEC(ZSTD(1)),
    Sum Float64 CODEC(ZSTD(1)),
    BucketCounts Array(UInt64) CODEC(ZSTD(1)),
    ExplicitBounds Array(Float64) CODEC(ZSTD(1)),
    Min Nullable(Float64),
    Max Nullable(Float64)
  ) ENGINE = MergeTree PARTITION BY toDate(TimeUnix) ORDER BY (MetricName, ServiceName, toDateTime(TimeUnix))
  TTL toDateTime(TimeUnix) + INTERVAL 30 DAY SETTINGS ttl_only_drop_parts = 1`,

  // One row per trace, so the Traces explorer never scans spans.
  `CREATE TABLE IF NOT EXISTS trace_index (
    TraceId String,
    Environment LowCardinality(String),
    Day Date,
    Start SimpleAggregateFunction(min, DateTime64(9)),
    End SimpleAggregateFunction(max, DateTime64(9)),
    Spans SimpleAggregateFunction(sum, UInt64),
    Errors SimpleAggregateFunction(sum, UInt64),
    Services SimpleAggregateFunction(groupUniqArrayArray, Array(String)),
    Root AggregateFunction(argMinIf, String, DateTime64(9), UInt8),
    RootKind AggregateFunction(argMinIf, String, DateTime64(9), UInt8),
    RootStatus AggregateFunction(maxIf, UInt16, UInt8),
    RootRoute AggregateFunction(argMinIf, String, DateTime64(9), UInt8),
    RootMethod AggregateFunction(argMinIf, String, DateTime64(9), UInt8),
    RootTask AggregateFunction(argMinIf, String, DateTime64(9), UInt8)
  ) ENGINE = AggregatingMergeTree PARTITION BY Day ORDER BY (Environment, TraceId)
  TTL Day + INTERVAL 30 DAY SETTINGS ttl_only_drop_parts = 1`,
  `CREATE MATERIALIZED VIEW IF NOT EXISTS trace_index_mv TO trace_index AS
    SELECT TraceId, Environment, toDate(Timestamp) AS Day,
      min(Timestamp) AS Start,
      max(addNanoseconds(Timestamp, Duration)) AS End,
      count() AS Spans,
      countIf(StatusCode = 'Error') AS Errors,
      groupUniqArray(toString(ServiceName)) AS Services,
      argMinIfState(toString(SpanName), Timestamp, toUInt8(ParentSpanId = '')) AS Root,
      argMinIfState(toString(SpanKind), Timestamp, toUInt8(ParentSpanId = '')) AS RootKind,
      maxIfState(HttpStatus, toUInt8(ParentSpanId = '')) AS RootStatus,
      argMinIfState(toString(HttpRoute), Timestamp, toUInt8(ParentSpanId = '')) AS RootRoute,
      argMinIfState(SpanAttributes['http.request.method'], Timestamp, toUInt8(ParentSpanId = '')) AS RootMethod,
      argMinIfState(toString(TaskKind), Timestamp, toUInt8(ParentSpanId = '')) AS RootTask
    FROM spans GROUP BY TraceId, Environment, Day`,

  `CREATE TABLE IF NOT EXISTS req_1m (
    Minute DateTime,
    Environment LowCardinality(String),
    ServiceName LowCardinality(String),
    Method LowCardinality(String),
    Route LowCardinality(String),
    StatusClass UInt16,
    Outcome LowCardinality(String),
    Requests SimpleAggregateFunction(sum, UInt64),
    Duration SimpleAggregateFunction(sum, Float64),
    Quantiles AggregateFunction(quantilesTDigest(0.5, 0.95, 0.99), Float32),
    LastSeen SimpleAggregateFunction(max, DateTime)
  ) ENGINE = AggregatingMergeTree PARTITION BY toDate(Minute)
  ORDER BY (Environment, ServiceName, Route, Method, StatusClass, Outcome, Minute)
  TTL Minute + INTERVAL 400 DAY SETTINGS ttl_only_drop_parts = 1`,
  `CREATE MATERIALIZED VIEW IF NOT EXISTS req_1m_mv TO req_1m AS
    SELECT toStartOfMinute(Timestamp) AS Minute, Environment, ServiceName, Method, Route,
      toUInt16(intDiv(Status, 100) * 100) AS StatusClass, Outcome,
      count() AS Requests, sum(toFloat64(DurationMs)) AS Duration,
      quantilesTDigestState(0.5, 0.95, 0.99)(DurationMs) AS Quantiles,
      max(toDateTime(Timestamp)) AS LastSeen
    FROM logs WHERE Kind = 'request'
    GROUP BY Minute, Environment, ServiceName, Method, Route, StatusClass, Outcome`,

  `CREATE TABLE IF NOT EXISTS task_mirror (
    Id String,
    Kind LowCardinality(String),
    Key String,
    State LowCardinality(String),
    Standing UInt8,
    AccountId String,
    TestCenterId String,
    SubjectType LowCardinality(String),
    SubjectId String,
    SerialKey String,
    RunAt DateTime64(3),
    Attempts UInt32,
    Runs UInt32,
    ConsecutiveFailures UInt32,
    LeaseUntil Nullable(DateTime64(3)),
    WorkerId String,
    WaitReason String,
    Code LowCardinality(String),
    CausedBy String,
    CreatedBy String,
    TraceId String,
    LastRunAt Nullable(DateTime64(3)),
    LastOkAt Nullable(DateTime64(3)),
    CreatedAt DateTime64(3),
    UpdatedAt DateTime64(3),
    SettledAt Nullable(DateTime64(3))
  ) ENGINE = ReplacingMergeTree(UpdatedAt) ORDER BY Id
  TTL toDateTime(CreatedAt) + INTERVAL 400 DAY`,

  `CREATE TABLE IF NOT EXISTS switch_changes (
    Id String,
    Key LowCardinality(String),
    Enabled UInt8,
    PreviousEnabled UInt8,
    Reason String,
    UserId String,
    CreatedAt DateTime64(3)
  ) ENGINE = ReplacingMergeTree ORDER BY (Key, CreatedAt, Id)
  TTL toDateTime(CreatedAt) + INTERVAL 400 DAY`,

  `CREATE TABLE IF NOT EXISTS task_1m (
    Minute DateTime,
    Environment LowCardinality(String),
    TaskKind LowCardinality(String),
    Outcome LowCardinality(String),
    Attempts SimpleAggregateFunction(sum, UInt64),
    Duration SimpleAggregateFunction(sum, Float64),
    Quantiles AggregateFunction(quantilesTDigest(0.5, 0.95), Float32)
  ) ENGINE = AggregatingMergeTree PARTITION BY toDate(Minute)
  ORDER BY (Environment, TaskKind, Outcome, Minute)
  TTL Minute + INTERVAL 400 DAY SETTINGS ttl_only_drop_parts = 1`,
  `CREATE MATERIALIZED VIEW IF NOT EXISTS task_1m_mv TO task_1m AS
    SELECT toStartOfMinute(Timestamp) AS Minute, Environment, TaskKind, Outcome,
      count() AS Attempts, sum(toFloat64(DurationMs)) AS Duration,
      quantilesTDigestState(0.5, 0.95)(DurationMs) AS Quantiles
    FROM logs WHERE Kind = 'task'
    GROUP BY Minute, Environment, TaskKind, Outcome`,

  `CREATE TABLE IF NOT EXISTS query_1m (
    Minute DateTime,
    Environment LowCardinality(String),
    ServiceName LowCardinality(String),
    Hash UInt64,
    Statement SimpleAggregateFunction(any, String),
    Operation SimpleAggregateFunction(any, String),
    Calls SimpleAggregateFunction(sum, UInt64),
    Errors SimpleAggregateFunction(sum, UInt64),
    Duration SimpleAggregateFunction(sum, Float64),
    Quantiles AggregateFunction(quantilesTDigest(0.5, 0.95), Float64),
    LastSeen SimpleAggregateFunction(max, DateTime)
  ) ENGINE = AggregatingMergeTree PARTITION BY toDate(Minute)
  ORDER BY (Environment, ServiceName, Hash, Minute)
  TTL Minute + INTERVAL 400 DAY SETTINGS ttl_only_drop_parts = 1`,
  `CREATE MATERIALIZED VIEW IF NOT EXISTS query_1m_mv TO query_1m AS
    SELECT toStartOfMinute(Timestamp) AS Minute, Environment, ServiceName, DbStatementHash AS Hash,
      any(normalizeQuery(DbStatement)) AS Statement,
      any(splitByChar(' ', upper(trimLeft(DbStatement)))[1]) AS Operation,
      count() AS Calls, countIf(StatusCode = 'Error') AS Errors,
      sum(spans.Duration / 1e6) AS Duration,
      quantilesTDigestState(0.5, 0.95)(toFloat64(spans.Duration / 1e6)) AS Quantiles,
      max(toDateTime(Timestamp)) AS LastSeen
    FROM spans WHERE DbStatement != ''
    GROUP BY Minute, Environment, ServiceName, Hash`,

  `CREATE TABLE IF NOT EXISTS edges_5m (
    Bucket DateTime,
    Environment LowCardinality(String),
    Caller LowCardinality(String),
    Callee LowCardinality(String),
    CalleeKind LowCardinality(String),
    Calls SimpleAggregateFunction(sum, UInt64),
    Errors SimpleAggregateFunction(sum, UInt64)
  ) ENGINE = AggregatingMergeTree PARTITION BY toDate(Bucket)
  ORDER BY (Environment, Caller, Callee, CalleeKind, Bucket)
  TTL Bucket + INTERVAL 90 DAY SETTINGS ttl_only_drop_parts = 1`,
  `CREATE MATERIALIZED VIEW IF NOT EXISTS edges_5m_mv TO edges_5m AS
    SELECT toStartOfFiveMinutes(Timestamp) AS Bucket, Environment, ServiceName AS Caller,
      multiIf(DbStatement != '', if(SpanAttributes['db.system'] != '', SpanAttributes['db.system'], 'database'), PeerHost != '', toString(PeerHost), '') AS Callee,
      multiIf(DbStatement != '', 'database', SpanAttributes['db.system'] = 'redis', 'cache', 'external') AS CalleeKind,
      count() AS Calls, countIf(StatusCode = 'Error') AS Errors
    FROM spans WHERE Callee != ''
    GROUP BY Bucket, Environment, Caller, Callee, CalleeKind`,
];

const WITH_ENVIRONMENT = ["spans", "logs", "metrics_gauge", "metrics_sum", "metrics_histogram"];

/** Summaries, and the query that fills each one as rows arrive. */
const SUMMARIES = [
  {
    table: "trace_index",
    sortedBy: "Environment, TraceId",
    fill: `SELECT TraceId, Environment, Project, toDate(Timestamp) AS Day,
      min(Timestamp) AS Start,
      max(addNanoseconds(Timestamp, Duration)) AS End,
      count() AS Spans,
      countIf(StatusCode = 'Error') AS Errors,
      groupUniqArray(toString(ServiceName)) AS Services,
      argMinIfState(toString(SpanName), Timestamp, toUInt8(ParentSpanId = '')) AS Root,
      argMinIfState(toString(SpanKind), Timestamp, toUInt8(ParentSpanId = '')) AS RootKind,
      maxIfState(HttpStatus, toUInt8(ParentSpanId = '')) AS RootStatus,
      argMinIfState(toString(HttpRoute), Timestamp, toUInt8(ParentSpanId = '')) AS RootRoute,
      argMinIfState(SpanAttributes['http.request.method'], Timestamp, toUInt8(ParentSpanId = '')) AS RootMethod,
      argMinIfState(toString(TaskKind), Timestamp, toUInt8(ParentSpanId = '')) AS RootTask
    FROM spans GROUP BY TraceId, Environment, Project, Day`,
  },
  {
    table: "req_1m",
    sortedBy: "Environment, ServiceName, Route, Method, StatusClass, Outcome, Minute",
    fill: `SELECT toStartOfMinute(Timestamp) AS Minute, Environment, Project, ServiceName, Method, Route,
      toUInt16(intDiv(Status, 100) * 100) AS StatusClass, Outcome,
      count() AS Requests, sum(toFloat64(DurationMs)) AS Duration,
      quantilesTDigestState(0.5, 0.95, 0.99)(DurationMs) AS Quantiles,
      max(toDateTime(Timestamp)) AS LastSeen
    FROM logs WHERE Kind = 'request'
    GROUP BY Minute, Environment, Project, ServiceName, Method, Route, StatusClass, Outcome`,
  },
  {
    table: "task_1m",
    sortedBy: "Environment, TaskKind, Outcome, Minute",
    fill: `SELECT toStartOfMinute(Timestamp) AS Minute, Environment, Project, TaskKind, Outcome,
      count() AS Attempts, sum(toFloat64(DurationMs)) AS Duration,
      quantilesTDigestState(0.5, 0.95)(DurationMs) AS Quantiles
    FROM logs WHERE Kind = 'task'
    GROUP BY Minute, Environment, Project, TaskKind, Outcome`,
  },
  {
    table: "query_1m",
    sortedBy: "Environment, ServiceName, Hash, Minute",
    fill: `SELECT toStartOfMinute(Timestamp) AS Minute, Environment, Project, ServiceName, DbStatementHash AS Hash,
      any(normalizeQuery(DbStatement)) AS Statement,
      any(splitByChar(' ', upper(trimLeft(DbStatement)))[1]) AS Operation,
      count() AS Calls, countIf(StatusCode = 'Error') AS Errors,
      sum(spans.Duration / 1e6) AS Duration,
      quantilesTDigestState(0.5, 0.95)(toFloat64(spans.Duration / 1e6)) AS Quantiles,
      max(toDateTime(Timestamp)) AS LastSeen
    FROM spans WHERE DbStatement != ''
    GROUP BY Minute, Environment, Project, ServiceName, Hash`,
  },
  {
    table: "edges_5m",
    sortedBy: "Environment, Caller, Callee, CalleeKind, Bucket",
    fill: `SELECT toStartOfFiveMinutes(Timestamp) AS Bucket, Environment, Project, ServiceName AS Caller,
      multiIf(DbStatement != '', if(SpanAttributes['db.system'] != '', SpanAttributes['db.system'], 'database'), PeerHost != '', toString(PeerHost), '') AS Callee,
      multiIf(DbStatement != '', 'database', SpanAttributes['db.system'] = 'redis', 'cache', 'external') AS CalleeKind,
      count() AS Calls, countIf(StatusCode = 'Error') AS Errors
    FROM spans WHERE Callee != ''
    GROUP BY Bucket, Environment, Project, Caller, Callee, CalleeKind`,
  },
];

/** Copies of the application's tables. V1 had one application, and did not write down which environment it was. */
const COPIES = [
  { table: "task_mirror", engine: "ReplacingMergeTree(UpdatedAt) ORDER BY (Id, Project, Environment)" },
  { table: "switch_changes", engine: "ReplacingMergeTree ORDER BY (Key, CreatedAt, Id, Project, Environment)" },
];

export const COPIED = COPIES.map(({ table }) => table);

/** A small server has room for little of a table at a time. */
const LITTLE_AT_A_TIME = "SETTINGS max_threads = 1, max_insert_threads = 1, max_block_size = 8192, min_insert_block_size_rows = 65536, min_insert_block_size_bytes = 33554432";

const text = (value: string) => `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

export const TELEMETRY_MIGRATIONS: readonly TelemetryMigration[] = [
  { name: "V1", statements: () => V1 },
  {
    // Rows from V1 hold an empty project: it is the data key of the default one, so none of them is rewritten.
    name: "projects and log templates",
    statements: ({ mainEnvironment, expiries = {} }) => [
      ...WITH_ENVIRONMENT.map((table) => `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS Project LowCardinality(String) AFTER Environment`),
      "ALTER TABLE logs ADD COLUMN IF NOT EXISTS BodyTemplate LowCardinality(String) AFTER Body, ADD COLUMN IF NOT EXISTS BodyTemplateHash UInt64 MATERIALIZED if(BodyTemplate = '', 0, cityHash64(BodyTemplate))",
      ...SUMMARIES.flatMap(({ table, sortedBy, fill }) => [
        `DROP VIEW IF EXISTS ${table}_mv`,
        `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS Project LowCardinality(String) AFTER Environment, MODIFY ORDER BY (${sortedBy}, Project)`,
        `CREATE MATERIALIZED VIEW ${table}_mv TO ${table} AS ${fill}`,
      ]),
      // A column of the sorting key cannot be filled in place, so these two are written again. The default also
      // serves someone who goes back to V1, which would otherwise add a second row for each task it copies.
      ...COPIES.map(({ table, engine }) => ({ table, engine, expiry: expiries[table] ?? "toDateTime(CreatedAt) + INTERVAL 400 DAY" })).flatMap(({ table, engine, expiry }) => [
        // Lost, if an earlier Vigie was cut between the two halves of a rename and then started again. The app's own tables fill it.
        V1.find((statement) => statement.startsWith(`CREATE TABLE IF NOT EXISTS ${table} `))!,
        `DROP TABLE IF EXISTS ${table}_next, ${table}_before`,
        `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS Project LowCardinality(String) AFTER Id, ADD COLUMN IF NOT EXISTS Environment LowCardinality(String) DEFAULT ${text(mainEnvironment)} AFTER Project`,
        `CREATE TABLE ${table}_next AS ${table} ENGINE = ${engine}${expiry && ` TTL ${expiry}`}`,
        `ALTER TABLE ${table}_next MODIFY SETTING ${ON_DISK}`,
        `INSERT INTO ${table}_next SELECT * FROM ${table} ${LITTLE_AT_A_TIME}`,
        // Both at once, or neither: a rename of two is done one after the other, and the power may go between them.
        `EXCHANGE TABLES ${table}_next AND ${table}`,
        `DROP TABLE ${table}_next`,
        `ALTER TABLE ${table} RESET SETTING ${AS_USUAL}`,
      ]),
    ],
  },
  MODEL_CALLS,
  PROJECT_WRITTEN,
  EACH_BATCH_ONCE,
  NAMES_KEPT,
  RUN_EVENTS,
  SINCE_START,
  FIELD_KINDS,
  COUNTED_ONCE,
  SAID_BY_APP,
  FLOW_LINES,
  VISITS,
  FLOW_DAYS,
  TASK_TIMES,
  COUNTED_ONLY,
];

import { type TelemetryMigration } from "./telemetry.ts";

/**
 * One narrow line for each event that is a step of a flow: whose it is, which step, when, and whether it worked. A view that
 * `server/definitions/flow-lines.ts` writes fills it as events arrive. Read from the events themselves, a month of a big
 * shop took more memory than a small server has.
 */
export const FLOW_LINES: TelemetryMigration = {
  name: "the steps of flows",
  statements: ({ expiries = {} }) => {
    const days = /toIntervalDay\((\d+)\)/.exec(expiries.logs ?? "")?.[1] ?? "90";
    return [
      `CREATE TABLE IF NOT EXISTS flow_lines (
        Timestamp DateTime64(3) CODEC(Delta, ZSTD(1)),
        Environment LowCardinality(String),
        Project LowCardinality(String),
        -- "flow:order" and what its steps were: one that is changed is worked out again under another name. Empty: a page, and the visit it is of.
        Flow LowCardinality(String),
        Step UInt8,
        -- Whose it is, as it says itself. 0 when it does not.
        Own UInt64 CODEC(ZSTD(1)),
        -- The first request of its chain, and its own trace.
        Root UInt64 CODEC(ZSTD(1)),
        Within UInt64 CODEC(ZSTD(1)),
        Ok Bool,
        Id String CODEC(ZSTD(1)),
        Reason LowCardinality(String),
        TraceId String CODEC(ZSTD(1)),
        ServiceName LowCardinality(String),
        ServiceVersion LowCardinality(String)
      ) ENGINE = MergeTree PARTITION BY toDate(Timestamp) ORDER BY (Environment, Flow, Step, Timestamp)
      TTL toDateTime(Timestamp) + INTERVAL ${days} DAY SETTINGS ttl_only_drop_parts = 1, non_replicated_deduplication_window = 1000`,
    ];
  },
};

/**
 * How far each visit went in a flow, one line each, written once the day it began is over. To follow a week of a hundred
 * thousand visits from their lines takes seconds and more memory than one question may use on a small server; this reads as a
 * list. Only the days that are not over yet are followed as they are asked.
 */
export const FLOW_DAYS: TelemetryMigration = {
  name: "how far each visit went in a flow, by day",
  statements: ({ expiries = {} }) => {
    const days = /toIntervalDay\((\d+)\)/.exec(expiries.logs ?? "")?.[1] ?? "90";
    return [
      `CREATE TABLE IF NOT EXISTS flow_days (
        Day Date DEFAULT toDate(Began),
        Environment LowCardinality(String),
        Project LowCardinality(String),
        Flow LowCardinality(String),
        -- cityHash64 of its name, as the lines of flows have it.
        Visit UInt64 CODEC(ZSTD(1)),
        Began DateTime64(3) CODEC(Delta, ZSTD(1)),
        -- The furthest step, and for each step when the way that led there began and when it was come to.
        Far UInt8,
        Came Array(Tuple(Since Int64, At Int64)) CODEC(ZSTD(1)),
        Next LowCardinality(String),
        Why LowCardinality(String),
        -- What was known of the visit: where it came from, with what, and the pages it saw, each on a line.
        \`From\` LowCardinality(String),
        Campaign LowCardinality(String),
        Source LowCardinality(String),
        Medium LowCardinality(String),
        Country LowCardinality(String),
        Device LowCardinality(String),
        Browser LowCardinality(String),
        System LowCardinality(String),
        Language LowCardinality(String),
        Arrived LowCardinality(String),
        Saw String CODEC(ZSTD(1)),
        ServiceName LowCardinality(String),
        ServiceVersion LowCardinality(String),
        TraceId String CODEC(ZSTD(1))
      ) ENGINE = MergeTree PARTITION BY Day ORDER BY (Environment, Flow, Began)
      TTL Day + INTERVAL ${days} DAY SETTINGS ttl_only_drop_parts = 1`,
    ];
  },
};

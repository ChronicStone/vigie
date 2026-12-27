import { type TelemetryMigration } from "./telemetry.ts";

const fact = (name: string, longest: number) => `substring(LogAttributes['${name}'], 1, ${longest})`;
const VIEWED = "Operation = 'page.viewed'";
/** Later than any view: a line that is no view says nothing of how a visit began. */
const NEVER = "toDateTime64('2100-01-01 00:00:00', 3)";
const whenViewed = (value: string, otherwise = "''") => `if(${VIEWED}, ${value}, ${otherwise})`;
/** In ms. What a page says of itself is a number, or nothing. */
const STAYED = "least(toUInt32OrZero(LogAttributes['page.stayedMs']), 86400000)";
/** Something it called answered with an error of the server, while it was open. */
const BROKE = "toUInt32OrZero(LogAttributes['calls.broken']) > 0";

/** What the events of pages say of the visits they are of. */
export const VISITS_OF = `SELECT toDate(if(LogAttributes['page.began'] = '', toDateTime(Timestamp), toDateTime(toUInt64OrZero(LogAttributes['page.began']) / 1000))) AS Day, Environment, Project, ServiceName, substring(LogAttributes['page.visit'], 1, 64) AS Visit,
    min(toDateTime64(Timestamp, 3)) AS Began, max(toDateTime64(Timestamp, 3) + toIntervalMillisecond(if(${VIEWED}, ${STAYED}, 0))) AS Ended,
    countIf(${VIEWED}) AS Views, sum(toUInt64(if(${VIEWED}, ${STAYED}, 0))) AS StayedMs, countIf(NOT ${VIEWED} OR ${BROKE}) AS Errors, max(logs.UserId) AS UserId,
    min((if(${VIEWED}, toDateTime64(Timestamp, 3), ${NEVER}), ${whenViewed("toString(Route)")}, ${whenViewed(fact("page.referrer", 200))}, ${whenViewed(fact("page.source", 60))}, ${whenViewed(fact("page.medium", 60))}, ${whenViewed(fact("page.campaign", 60))}, ${whenViewed(`if(ServiceVersion != '', toString(ServiceVersion), ${fact("page.version", 100)})`)})) AS First,
    max(toLowCardinality(${fact("page.country", 2)})) AS Country, max(toLowCardinality(${fact("page.language", 8)})) AS Language, max(toLowCardinality(${fact("page.device", 20)})) AS Device,
    max(toLowCardinality(${fact("page.browser", 40)})) AS Browser, max(toLowCardinality(${fact("page.system", 20)})) AS System, max(toFloat32OrZero(LogAttributes['page.sample'])) AS Sample,
    groupArrayIf((toDateTime64(Timestamp, 3), toString(Route), toUInt32(${STAYED}), ${BROKE}), ${VIEWED}) AS Pages,
    groupArrayIf((toDateTime64(Timestamp, 3), toString(Route)), NOT ${VIEWED}) AS Failed,
    groupUniqArrayArray(arrayMap(name -> substring(name, 1, 80), JSONExtract(LogAttributes['page.clicks'], 'Array(Tuple(name String))').name)) AS Pressed
  FROM logs WHERE Operation IN ('page.viewed', 'page.failed') AND LogAttributes['page.visit'] != ''
  GROUP BY Day, Environment, Project, ServiceName, Visit`;

/**
 * One line for each visit to a site, added to as its pages are left. Every count of the Web screens is made of these: a month
 * of a million views is some hundred thousand lines, and one of them says all of a visit but what was called.
 *
 * The day is the one it began, which the door says on each view, so that a visit that goes on over midnight stays one line.
 * Lines are then put together within their day alone, as they are read (`FINAL`): to group a month by visit takes more memory
 * than a small server has. On two sites it has a line for each.
 */
export const VISITS: TelemetryMigration = {
  name: "visits to the pages of apps",
  statements: ({ expiries = {} }) => {
    const days = /toIntervalDay\((\d+)\)/.exec(expiries.logs ?? "")?.[1] ?? "90";
    return [
      "DROP VIEW IF EXISTS visits_mv",
      "DROP TABLE IF EXISTS visits",
      `CREATE TABLE visits (
        Day Date DEFAULT toDate(Began),
        Environment LowCardinality(String),
        Project LowCardinality(String),
        ServiceName LowCardinality(String),
        Visit String CODEC(ZSTD(1)),
        Began SimpleAggregateFunction(min, DateTime64(3)) CODEC(Delta, ZSTD(1)),
        Ended SimpleAggregateFunction(max, DateTime64(3)) CODEC(Delta, ZSTD(1)),
        Views SimpleAggregateFunction(sum, UInt64) CODEC(ZSTD(1)),
        StayedMs SimpleAggregateFunction(sum, UInt64) CODEC(ZSTD(1)),
        Errors SimpleAggregateFunction(sum, UInt64) CODEC(ZSTD(1)),
        -- Whom the app said is signed in.
        UserId SimpleAggregateFunction(max, String) CODEC(ZSTD(1)),
        -- How the first page was opened. This and the pages are read for every visit of a period, so they are packed for speed and not for size.
        First SimpleAggregateFunction(min, Tuple(At DateTime64(3), Page String, Referrer String, Source String, Medium String, Campaign String, Release String)) DEFAULT (${NEVER}, '', '', '', '', '', ''),
        Country SimpleAggregateFunction(max, LowCardinality(String)),
        Language SimpleAggregateFunction(max, LowCardinality(String)),
        Device SimpleAggregateFunction(max, LowCardinality(String)),
        Browser SimpleAggregateFunction(max, LowCardinality(String)),
        System SimpleAggregateFunction(max, LowCardinality(String)),
        -- The share of the loads that is heard. 0: all of them.
        Sample SimpleAggregateFunction(max, Float32),
        Pages SimpleAggregateFunction(groupArrayArray, Array(Tuple(At DateTime64(3), Page String, Ms UInt32, Broke Bool))),
        Failed SimpleAggregateFunction(groupArrayArray, Array(Tuple(At DateTime64(3), Page String))) CODEC(ZSTD(1)),
        Pressed SimpleAggregateFunction(groupUniqArrayArray, Array(String)) CODEC(ZSTD(1))
      ) ENGINE = AggregatingMergeTree PARTITION BY Day ORDER BY (Environment, Project, ServiceName, Visit)
      TTL Day + INTERVAL ${days} DAY SETTINGS ttl_only_drop_parts = 1, non_replicated_deduplication_window = 1000, min_age_to_force_merge_seconds = 600, min_age_to_force_merge_on_partition_only = 1`,
      `CREATE TABLE IF NOT EXISTS bots (
        Hour DateTime,
        Environment LowCardinality(String),
        Project LowCardinality(String),
        ServiceName LowCardinality(String),
        Views UInt64 DEFAULT 1
      ) ENGINE = SummingMergeTree PARTITION BY toYYYYMM(Hour) ORDER BY (Environment, Project, ServiceName, Hour)
      TTL Hour + INTERVAL ${days} DAY SETTINGS non_replicated_deduplication_window = 1000`,
      `INSERT INTO visits (Day, Environment, Project, ServiceName, Visit, Began, Ended, Views, StayedMs, Errors, UserId, First, Country, Language, Device, Browser, System, Sample, Pages, Failed, Pressed) ${VISITS_OF} SETTINGS max_threads = 2, max_insert_threads = 1, max_block_size = 8192, max_bytes_before_external_group_by = 100000000`,
      `CREATE MATERIALIZED VIEW visits_mv TO visits AS ${VISITS_OF}`,
    ];
  },
};

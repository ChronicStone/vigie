import { config } from "../config.ts";
import { JOB_LINE } from "../lib/job-word.ts";
import { CACHE_CALL_OF, EXT_METHOD, EXT_OP } from "../lib/said-calls.ts";
import { type TELEMETRY_TABLES } from "../state/telemetry-tables.ts";
import { type Bounds } from "./bounds.ts";
import { type Column, number, type Spread, text, truth } from "./column.ts";
import { type Asking, counters, histograms } from "./since-start.ts";
import { every, join, name, raw, sql, type Sql } from "./sql.ts";
import { type Period } from "./time.ts";
import { VISIT_FACTS, VISIT_SQL } from "./visit-facts.ts";
import { type Field, type Recorded } from "./vocabulary.ts";
import { BAD_CALL } from "../lib/failed-call.ts";

type TelemetryTable = (typeof TELEMETRY_TABLES)[number];
type Store = {
  /** Read as one when there are several, by the columns named here. */
  tables: readonly TelemetryTable[];
  time: Sql;
  trace: Sql;
  task: Sql;
  /** What makes a row of the table one of these. */
  only?: Sql;
  /** The map that holds the attributes without a column of their own. */
  attributes: Sql;
  /** Attributes with a column of their own, which is much faster to read. '' is a text that was not sent. */
  texts: Readonly<Record<string, Sql>>;
  /** The same for numbers. Null is a number that was not sent. */
  numbers: Readonly<Record<string, Sql>>;
  /** The event says that it did not work. One that says nothing of its outcome happened. */
  failed: Sql;
  reason: Sql;
  /** Each is written in several parts, which are put together as they are read. Its day, in UTC. */
  whole?: { day: Sql };
  /** Whether Vigie was hearing from the app is told by something else: nobody comes at night, and that is a zero. */
  heardOn?: Recorded;
  /** One row of the table holds several of these: `ARRAY JOIN` this. */
  each?: Sql;
  /** What a row can only know from the others of its trace: all of them are read before any condition of the question. */
  among?: { columns: Sql; known: Sql };
  /** Names the route or the job that made the row. It takes a second read, so it is only there for a question that asks. */
  caller?: Readonly<Record<string, Sql>>;
  /** Histograms are read with these tables: a row then stands for `Weight` values. */
  histograms?: Readonly<Record<string, Spread>>;
};

const everywhere = { "service.name": raw("ServiceName"), "service.version": raw("ServiceVersion"), "task.kind": raw("TaskKind"), "task.id": raw("TaskId"), "user.id": raw("UserId"), "workspace.accountId": raw("AccountId") };
/** The column says 0 for a number that was not sent. The attribute tells the two apart. */
const sent = (column: string, attribute: string) => raw(`if(${column} = 0 AND NOT mapContains(LogAttributes, '${attribute}'), NULL, ${column})`);
const badOutcome = "Outcome IN ('failed', 'denied', 'aborted')";

const logs = {
  tables: ["logs"],
  time: raw("Timestamp"),
  trace: raw("TraceId"),
  task: raw("TaskId"),
  attributes: raw("LogAttributes"),
  texts: { ...everywhere, operation: raw("Operation"), severity: raw("SeverityText"), body: raw("Body"), method: raw("Method"), "route.pattern": raw("Route"), outcome: raw("Outcome"), "vigie.fingerprint": raw("Fingerprint") },
  numbers: {
    status: raw("nullIf(Status, 0)"),
    duration: raw("if(DurationMs = 0 AND NOT mapContains(LogAttributes, 'durationMs') AND NOT mapContains(LogAttributes, 'duration'), NULL, DurationMs)"),
    durationMs: sent("DurationMs", "durationMs"),
    "db.queries": sent("DbQueries", "db.queries"),
  },
  failed: raw(badOutcome),
  reason: raw("multiIf(LogAttributes['reason'] != '', LogAttributes['reason'], LogAttributes['taskOutcome.code'] != '', LogAttributes['taskOutcome.code'], Status > 0, toString(Status), '')"),
} satisfies Store;

const spans = {
  tables: ["spans"],
  time: raw("Timestamp"),
  trace: raw("TraceId"),
  task: raw("TaskId"),
  attributes: raw("SpanAttributes"),
  texts: { ...everywhere, "server.address": raw("PeerHost"), "http.route": raw("HttpRoute"), "db.query.text": raw("DbStatement") },
  numbers: { duration: raw("Duration / 1000000"), "http.response.status_code": raw("nullIf(HttpStatus, 0)") },
  failed: raw("StatusCode = 'Error'"),
  reason: raw("StatusMessage"),
} satisfies Store;

const SPAN_COLUMNS = raw("Timestamp, TraceId, TaskId, TaskKind, UserId, AccountId, ServiceName, ServiceVersion, SpanAttributes, StatusCode, StatusMessage, Duration, HttpStatus, HttpRoute, PeerHost, DbStatement");
/** A query says nothing of the request it is in: only the span of the request itself has the route. */
const called = { "http.route": raw("if(HttpRoute != '', HttpRoute, CallerRoute)"), "task.kind": raw("if(TaskKind != '', TaskKind, CallerKind)") };
/** How long after it began a request can still make a query. */
const LONGEST = 15 * 60_000;

const command = "if(SpanAttributes['redis.command'] != '', SpanAttributes['redis.command'], DbStatement)";
const cacheCalls = {
  ...spans,
  only: raw("(SpanAttributes['db.system'] IN ('redis', 'valkey', 'memcached') OR SpanAttributes['db.system.name'] IN ('redis', 'valkey', 'memcached'))"),
  texts: {
    ...spans.texts,
    "vigie.cache.command": raw(`upper(splitByChar(' ', multiIf(SpanAttributes['db.operation.name'] != '', SpanAttributes['db.operation.name'], ${command} != '', ${command}, replaceRegexpOne(SpanName, '^redis[. -]', '')))[1])`),
    "vigie.cache.key": raw(`replaceRegexpAll(replaceRegexpAll(splitByChar(' ', ${CACHE_CALL_OF(command)})[2], '[0-9a-f]{8}-[0-9a-f-]{27,}', '*'), '[0-9]{2,}', '*')`),
    "vigie.cache.outcome": raw("if(StatusCode = 'Error', 'failed', 'succeeded')"),
    "vigie.cache.reason": raw("if(StatusCode = 'Error', StatusMessage, '')"),
  },
} satisfies Store;

const modelCalls = {
  ...spans,
  only: raw("AiKind = 'model'"),
  texts: { ...spans.texts, "vigie.ai.reason": raw("if(StatusCode = 'Error', StatusMessage, '')"), "vigie.ai.outcome": raw("multiIf(StatusCode != 'Error', 'succeeded', LastTry > Timestamp, 'retried', 'failed')") },
  among: {
    columns: SPAN_COLUMNS,
    known: raw("max(Timestamp) OVER (PARTITION BY TraceId, SpanAttributes['vigie.ai.agent']) AS LastTry"),
  },
} satisfies Store;

/** The unit is the sender's choice: bytes or megabytes, seconds or milliseconds, 0.4 or 40%. All but the first read any of them. */
const amount = (column: string) => ({
  "metric.value": raw(column),
  "vigie.metric.mb": raw(`if(MetricUnit = 'By', ${column} / 1048576, ${column})`),
  "vigie.metric.ms": raw(`if(MetricUnit = 's', ${column} * 1000, ${column})`),
  "vigie.metric.percent": raw(`if(MetricUnit = '1', ${column} * 100, ${column})`),
  // Held against a limit that has a unit. Nothing rather than a wrong number, when it was sent in something else.
  "vigie.metric.time": raw(`multiIf(MetricUnit = 's', ${column} * 1000, MetricUnit = 'ms', ${column}, MetricUnit = 'us', ${column} / 1000, MetricUnit = 'ns', ${column} / 1000000, MetricUnit = 'min', ${column} * 60000, MetricUnit = 'h', ${column} * 3600000, NULL)`),
  "vigie.metric.size": raw(`multiIf(MetricUnit = 'By', ${column} / 1048576, MetricUnit = 'KiBy', ${column} / 1024, MetricUnit = 'MiBy', ${column}, MetricUnit = 'GiBy', ${column} * 1024, MetricUnit = 'kBy', ${column} / 1048.576, MetricUnit = 'MBy', ${column} / 1.048576, MetricUnit = 'GBy', ${column} * 953.67431640625, NULL)`),
  "vigie.metric.part": raw(`multiIf(MetricUnit = '1', ${column} * 100, MetricUnit = '%', ${column}, NULL)`),
  // A machine says how long each core was idle, or waited, or worked. One that says no state says how busy it was.
  "vigie.metric.busy": raw(`multiIf(Attributes['state'] = 'idle', 100 - if(MetricUnit = '1', ${column} * 100, ${column}), Attributes['state'] = '', if(MetricUnit = '1', ${column} * 100, ${column}), NULL)`),
});
const AMOUNT = amount("Value");
const [MEAN, LEAST, MOST, ADDED] = [amount("Mean"), amount("Least"), amount("Most"), amount("Added")];

/** What `server/ingest/stands.ts` writes, or an app that counts its queue by itself. */
const BACKLOG = `${config.taskMetrics}.backlog`;
const OLDEST = `${config.taskMetrics}.oldest_due_age`;
const inState = (state: string) => raw(`if(MetricName = '${BACKLOG}' AND Attributes['task.state'] = '${state}', Value, NULL)`);

/** A page says `button "Pay now"`. Everybody else calls it by the words on it. */
export const CLICK_NAME = `replaceRegexpOne(JSONExtractString(Click, 'name'), '^[a-z]+ "(.*)"$', '\\\\1')`;

const STORES: Record<Recorded, Store> = {
  logs,
  requests: { ...logs, only: raw("Kind = 'request'"), failed: raw(`(${badOutcome} OR (Outcome = '' AND Status >= 500))`) },
  tasks: { ...logs, only: raw("Kind = 'task'") },
  // A cache and a database are not providers. A call that got no answer, or whose client sends no status, says it failed another way.
  calls: {
    ...spans,
    only: raw("PeerHost != '' AND DbStatement = '' AND SpanAttributes['db.system'] = ''"),
    texts: { ...spans.texts, "vigie.call.outcome": raw(`multiIf(${BAD_CALL}, 'failed', SpanAttributes['provider.answer'] = 'answered', 'answered', 'succeeded')`), "vigie.call.provider": raw("if(SpanAttributes['peer.service'] != '', SpanAttributes['peer.service'], toString(PeerHost))"), "vigie.call.operation": raw(EXT_OP), "vigie.call.method": raw(EXT_METHOD) },
    failed: raw(BAD_CALL),
    caller: called,
  },
  statements: { ...spans, only: raw("DbStatement != ''"), texts: { ...spans.texts, "vigie.statement.outcome": raw("if(StatusCode = 'Error', 'failed', 'succeeded')") }, caller: called },
  // A page says once all that was pressed on it, so a row is one of those.
  clicks: {
    ...logs,
    only: raw("Operation = 'page.viewed' AND LogAttributes['page.clicks'] != ''"),
    each: raw("JSONExtractArrayRaw(LogAttributes['page.clicks']) AS Click"),
    time: raw("(Timestamp + toIntervalMillisecond(JSONExtractUInt(Click, 'at')))"),
    texts: { ...logs.texts, "click.name": raw(CLICK_NAME), "click.testId": raw("JSONExtractString(Click, 'testId')") },
    failed: raw("0"),
    reason: raw("''"),
  },
  visits: {
    tables: ["visits"],
    whole: { day: raw("Day") },
    heardOn: "logs",
    time: raw("Began"),
    trace: raw("''"),
    task: raw("''"),
    attributes: raw("CAST(map(), 'Map(String, String)')"),
    texts: {
      ...Object.fromEntries((Object.keys(VISIT_FACTS) as (keyof typeof VISIT_FACTS)[]).map((fact) => [VISIT_FACTS[fact].attribute, raw(VISIT_SQL[fact])])),
      "page.visit": raw("Visit"), "service.name": raw("ServiceName"), "service.version": raw(VISIT_SQL.release), "user.id": raw("UserId"),
      "vigie.visit.onePage": raw("if(Views = 1, 'true', 'false')"), "vigie.visit.signedIn": raw("if(UserId != '', 'true', 'false')"), "vigie.visit.error": raw("if(Errors > 0, 'true', 'false')"),
    },
    numbers: { "vigie.visit.pages": raw("Views"), "vigie.visit.stayed": raw("StayedMs") },
    failed: raw("Errors > 0"),
    reason: raw("''"),
    // Until a page is left, nothing is known of a visit but what broke on it.
    only: raw("Views > 0"),
  },
  cacheCalls,
  modelCalls,
  metrics: {
    tables: ["metrics_gauge", "metrics_sum"],
    time: raw("TimeUnix"),
    trace: raw("''"),
    task: raw("''"),
    attributes: raw("Attributes"),
    texts: { "service.name": raw("ServiceName"), "metric.name": raw("MetricName"), "metric.unit": raw("MetricUnit") },
    numbers: AMOUNT,
    histograms: Object.fromEntries((Object.keys(AMOUNT) as (keyof typeof AMOUNT)[]).map((name) => [name, { mean: MEAN[name], least: LEAST[name], most: MOST[name], added: ADDED[name] }])),
    failed: raw("0"),
    reason: raw("''"),
  },
  queues: {
    tables: ["metrics_gauge"],
    only: raw(`MetricName IN ('${BACKLOG}', '${OLDEST}')`),
    time: raw("TimeUnix"),
    trace: raw("''"),
    task: raw("''"),
    attributes: raw("Attributes"),
    texts: { "service.name": raw("ServiceName") },
    numbers: { "vigie.queue.oldest": raw(`if(MetricName = '${OLDEST}', Value * 1000, NULL)`), "vigie.queue.due": inState("due"), "vigie.queue.scheduled": inState("scheduled"), "vigie.queue.running": inState("running"), "vigie.queue.held": inState("held") },
    failed: raw("0"),
    reason: raw("''"),
  },
  // What `server/checked.ts` writes.
  checks: {
    tables: ["metrics_gauge"],
    only: raw("MetricName = 'vigie.check'"),
    time: raw("TimeUnix"),
    trace: raw("''"),
    task: raw("''"),
    attributes: raw("Attributes"),
    texts: { "vigie.check.outcome": raw("if(Attributes['up'] = 'true', 'succeeded', 'failed')") },
    numbers: { duration: raw("Value") },
    failed: raw("Attributes['up'] = 'false'"),
    reason: raw("if(Attributes['up'] = 'false', if(Attributes['status'] = '', 'No answer', concat('Answered ', Attributes['status'])), '')"),
  },
};

export const storeOf = (id: Recorded): Store => STORES[id];

export const isOfCaller = (store: Store, attribute: string) => store.caller !== undefined && Object.hasOwn(store.caller, attribute);

/** "NaN" and "Infinity" are numbers to ClickHouse. One of them in a million would make an average of nothing. */
const finite = (value: Sql) => sql`if(isFinite(${value}), ${value}, NULL)`;

/** Where a field is read, and how what was sent becomes a value or nothing. */
export function columnOf(store: Store, field: Field): Column {
  const { attribute, or = [] } = field;
  const stored = (name: string) => (isOfCaller(store, name) ? store.caller![name]! : Object.hasOwn(store.texts, name) ? store.texts[name]! : sql`${store.attributes}[${name}]`);
  const plain = or.length ? sql`multiIf(${join([...[attribute, ...or].slice(0, -1).flatMap((name) => [sql`${stored(name)} != ''`, stored(name)]), stored(or.at(-1)!)])})` : stored(attribute);
  switch (field.kind) {
    case "text":
    case "id":
    case "choice":
      return { ...text(field, plain), ...(store.texts === logs.texts && attribute === "body" && !or.length && { ofJob: raw(JOB_LINE) }) };
    case "flag":
      return truth(field, sql`multiIf(${plain} = 'true', true, ${plain} = 'false', false, NULL)`);
    case "time":
      return number(field, sql`if(match(${plain}, '^\\d+$'), toInt64OrNull(${plain}), toUnixTimestamp64Milli(parseDateTime64BestEffortOrNull(${plain}, 3)))`);
    default: {
      // One amount of a metric that has several: each was sent under a name of its own.
      const [value, metric] = store.histograms ? attribute.split("@") as [string, string?] : [attribute];
      const its = (amount: Sql) => (metric ? sql`if(MetricName = ${metric}, ${amount}, NULL)` : amount);
      const spread = store.histograms && Object.hasOwn(store.histograms, value) ? store.histograms[value] : undefined;
      return { ...number(field, Object.hasOwn(store.numbers, value) ? its(store.numbers[value]!) : finite(sql`toFloat64OrNull(${plain})`)), ...(spread && { spread: { mean: its(spread.mean), least: its(spread.least), most: its(spread.most), added: its(spread.added) } }) };
    }
  }
}

/**
 * The only place that writes the name of a telemetry table. The environment and the period are part of it, so no
 * question can be without them.
 *
 * The attributes are most of what a table weighs. PREWHERE decides with the small columns which of them to read at all.
 * ClickHouse does this by itself, but not once a limit on the reader applies: the same question then read four times more.
 */
export function readFrom(store: Store, { environment }: Bounds, { from, to }: Period, conditions: readonly Sql[], { asksCaller = false, weighs = false, cell, reads }: { asksCaller?: boolean; /** Each value of a histogram, and how many of it. Otherwise one row for each sending. */ weighs?: boolean } & Pick<Asking, "cell" | "reads"> = {}): Sql {
  const during = (start: number) => [sql`Environment = ${environment}`, sql`${store.time} >= fromUnixTimestamp64Milli(${start})`, sql`${store.time} < fromUnixTimestamp64Milli(${to})`];
  const always = [...during(from), ...(store.only ? [store.only] : [])];
  if (asksCaller) {
    const table = name(store.tables[0]!);
    // In its own service: another one down the line has a route of its own.
    const callers = sql`SELECT TraceId, ServiceName, max(HttpRoute) AS CallerRoute, max(TaskKind) AS CallerKind FROM ${table} PREWHERE ${every([...during(from - LONGEST), raw("(HttpRoute != '' OR TaskKind != '')")])} GROUP BY TraceId, ServiceName`;
    return sql`FROM (SELECT ${SPAN_COLUMNS} FROM ${table} PREWHERE ${every(always)}) AS made LEFT ANY JOIN (${callers}) AS caller USING (TraceId, ServiceName) WHERE ${every(conditions.length ? conditions : [raw("1")])}`;
  }
  if (store.whole) {
    // Of a visit in several parts, a condition on what they add up to only holds once they are one.
    const day = (time: number) => sql`toDate(fromUnixTimestamp64Milli(${time}), 'UTC')`;
    return sql`FROM ${name(store.tables[0]!)} FINAL PREWHERE Environment = ${environment} AND ${store.whole.day} >= ${day(from)} - 1 AND ${store.whole.day} <= ${day(to)} WHERE ${every([...always, ...conditions])}`;
  }
  if (store.among) return sql`FROM (SELECT ${store.among.columns}, ${store.among.known} FROM ${name(store.tables[0]!)} PREWHERE ${every(always)}) WHERE ${every(conditions.length ? conditions : [raw("1")])}`;
  // What is inside a row happened after it began, and nobody stays an hour on a page.
  const around = store.each ? [sql`Timestamp >= fromUnixTimestamp64Milli(${from - 3_600_000})`, sql`Timestamp < fromUnixTimestamp64Milli(${to})`] : [];
  const all = [...around, ...always, ...conditions];
  const attributes = String(store.attributes);
  const heavy = (condition: Sql) => condition.typed || condition.texts.some((text) => text.includes(attributes) || (store.each !== undefined && text.includes("Click")));
  const matching = sql`PREWHERE ${every(all.filter((each) => !heavy(each)))} WHERE ${every(all.filter(heavy))}`;
  const one = (table: TelemetryTable) => sql`FROM ${name(table)}${store.each ? sql` ARRAY JOIN ${store.each}` : raw("")} ${matching}`;
  const [first, ...others] = store.tables.map(one);
  if (!others.length) return first!;
  const columns = join([store.time, store.attributes, ...Object.values(store.texts), ...Object.values(store.numbers)]);
  if (!store.histograms) return sql`FROM (${join([first!, ...others].map((each) => sql`SELECT ${columns} ${each}`), " UNION ALL ")})`;
  // What a condition says of the value holds for each value of a histogram, once they are laid out. The rest says which ones to open.
  const later = (condition: Sql) => condition.typed || condition.texts.some((text) => text.includes("Value"));
  const [opening, second] = [conditions.filter((each) => !later(each)), conditions.filter(later)];
  // SQL that somebody wrote may read any label.
  const asking = { environment, from, to, cell, reads: conditions.some(({ typed }) => typed) ? undefined : reads };
  if (!weighs) return sql`FROM (${join([...store.tables.map((table) => sql`SELECT ${columns} ${one(table)}`), sql`SELECT ${columns} FROM (${histograms(asking, opening, false)}) WHERE ${every(second)}`], " UNION ALL ")})`;
  const measured = raw("Weight, Mean, Least, Most, Added");
  return sql`FROM (${join([
    sql`SELECT ${columns}, toUInt64(1) AS Weight, Value AS Mean, Value AS Least, Value AS Most, CAST(NULL AS Nullable(Float64)) AS Added ${one("metrics_gauge")}`,
    sql`SELECT ${columns}, ${measured} FROM (SELECT *, Value AS Mean FROM (${counters(asking, opening)})) WHERE ${every(second)}`,
    sql`SELECT ${columns}, ${measured} FROM (SELECT *, Mean * Weight AS Added FROM (${histograms(asking, opening, true)})) WHERE ${every(second)}`,
  ], " UNION ALL ")})`;
}

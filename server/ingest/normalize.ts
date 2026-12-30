import { endOfId } from "./apart.ts";
import { ownNames } from "../lib/own-names.ts";
import { kindOf } from "../api/log-match.ts";
import { patternOf, templateSent } from "../api/log-pattern.ts";
import { cutAt, type Kinds, looksOtherwise, saysItWasCut } from "../lib/field-kinds.ts";
import { maskedName, type Masking, redactMap, redactText } from "../lib/redact.ts";
import { maskingFor } from "../state/redaction.ts";
import { config } from "../config.ts";
import { asPage, isVersion, kindInPage, mayBeInPage, metricOfPage } from "./from-page.ts";
import { HERE, type Origin } from "./origin.ts";
import { COUNTED } from "../lib/counted.ts";
import { SENT_BY } from "../lib/sent-by.ts";

type KV = { key: string; value?: AnyValue };
type AnyValue = {
  stringValue?: string;
  boolValue?: boolean;
  intValue?: string | number;
  doubleValue?: number;
  arrayValue?: { values?: AnyValue[] };
  kvlistValue?: { values?: KV[] };
  bytesValue?: string;
};

/** Null when nothing was sent, which is how a null arrives. */
function plain(value: AnyValue | undefined): unknown {
  if (!value) return null;
  if (value.stringValue !== undefined) return value.stringValue;
  // Past 2^53 a number would lose digits: it stays the text it came as.
  if (value.intValue !== undefined) return Number.isSafeInteger(Number(value.intValue)) ? Number(value.intValue) : String(value.intValue);
  if (value.doubleValue !== undefined) return value.doubleValue;
  if (value.boolValue !== undefined) return value.boolValue;
  if (value.arrayValue) return (value.arrayValue.values ?? []).map(plain);
  if (value.kvlistValue) return Object.fromEntries((value.kvlistValue.values ?? []).map((kv) => [kv.key, plain(kv.value)]));
  if (value.bytesValue !== undefined) return value.bytesValue;
  return null;
}

/** evlog writes a date as JSON, with its quotes. */
const QUOTED_DATE = /^"(\d{4}-\d\d-\d\dT[\d:.]+Z)"$/;

/** Flattens OTLP attributes to the string map ClickHouse stores. Nested lists become dotted keys. `kinds` takes what the text of a value cannot say. */
/** Each name has those around it in front. Deeper than this, what is left is one value: a thousand levels would write each name a thousand times. */
const DEEPEST = 20;
function flatten(attributes: KV[] | undefined, into: Record<string, string> = ownNames(), prefix = "", kinds?: Kinds, depth = 0) {
  for (const kv of attributes ?? []) {
    const key = prefix + kv.key;
    if (depth < DEEPEST && kv.value?.kvlistValue?.values?.length) {
      flatten(kv.value.kvlistValue.values, into, `${key}.`, kinds, depth + 1);
      continue;
    }
    const value = plain(kv.value);
    if (value === null && kinds) kinds[key] = "null";
    else into[key] = typeof value === "string" ? value.replace(QUOTED_DATE, "$1") : value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    if (kinds && kv.value?.stringValue !== undefined && looksOtherwise(kv.value.stringValue)) kinds[key] = "text";
  }
  return into;
}

/** The fields of an event, masked, and what their text does not say. */
function fieldsOf(record: { attributes?: KV[]; droppedAttributesCount?: number }, masking: Masking) {
  const said: Kinds = ownNames();
  const fields = redactMap(flatten(record.attributes, ownNames(), "", said), masking);
  const kinds: Kinds = ownNames();
  for (const [name, kind] of Object.entries(said)) {
    const field = maskedName(name, masking);
    if (kind === "null" ? !(field in fields) : looksOtherwise(fields[field] ?? "")) kinds[field] = kind;
  }
  for (const [name, text] of Object.entries(fields)) {
    const whole = saysItWasCut(text);
    if (whole) kinds[name] = cutAt(whole);
  }
  // OpenTelemetry leaves fields out past a limit of its own, and says how many.
  if (record.droppedAttributesCount) fields["vigie.fieldsDropped"] = String(record.droppedAttributesCount);
  return { fields, kinds };
}

/** Vigie remembers thousands of them, to know what belongs together. None is as long as this. */
const MOST_ID = 128;
export const idOf = (id: unknown) => (typeof id === "string" && id.length <= MOST_ID ? id : "");

export const DAY = 86_400_000;
const NANO = 1_000_000n;
const YEAR_2000 = 946_684_800_000_000_000n;
/** What a clock that cannot be right sends did happen: it gets the time it arrived. So do milliseconds sent as nanoseconds, which read as 1970. */
const MINUTE = 60_000;
function nanos(value: string | number | undefined, fromPage = false): bigint {
  const now = Date.now();
  // Anyone can write as a page: not in the past that is already told, nor ahead of everybody. A phone that slept sends its last evening.
  const [oldest, newest] = fromPage ? [BigInt(now - 2 * DAY) * NANO, now + 5 * MINUTE] : [YEAR_2000, now + DAY];
  const text = String(value ?? "0");
  const at = /^\d{1,20}$/.test(text) ? BigInt(text) : 0n;
  return at < oldest || at > BigInt(newest) * NANO ? BigInt(now) * NANO : at;
}

/** When a visit began is the day its line is kept under. One said years away would open a part of the table for itself, and the store takes few at once. */
const LONGEST_VISIT = 3 * DAY;
function beganNear(said: string, nano: string, fromPage = false) {
  const at = Number(nanos(nano, fromPage) / NANO);
  const began = Number(said);
  return began >= at - LONGEST_VISIT && began <= at + 5 * MINUTE ? said : String(at);
}

/** Nanoseconds since the epoch, as text, to the format ClickHouse reads for DateTime64(9). */
export function nanoToDate(nano: string | number | undefined, fromPage = false): string {
  const at = nanos(nano, fromPage);
  return `${new Date(Number(at / NANO)).toISOString().slice(0, 19).replace("T", " ")}.${String(at % 1_000_000_000n).padStart(9, "0")}`;
}

/** A clock set back while a span ran makes it end before it started. */
function durationOf(start: string, end: string): number {
  if (!/^\d{1,20}$/.test(start) || !/^\d{1,20}$/.test(end)) return 0;
  const took = Number(BigInt(end) - BigInt(start));
  return took > 0 && start !== "0" ? took : 0;
}

const RANDOM = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** The process that sent it. SDKs make up a random id when the app gives none, and nobody knows a machine by that. */
function instanceOf(attrs: Record<string, string>) {
  const [given = "", host, pid] = [attrs["service.instance.id"], attrs["host.name"], attrs["process.pid"]];
  if (given && !RANDOM.test(given)) return given;
  if (!host) return given.slice(0, 8);
  // In a container the process is number 1, and the host is the container.
  const name = host.replace(/\.local$/, "");
  return pid && pid !== "1" ? `${name}:${pid}` : name;
}

/** A name is on every row, and in lists that stay in memory. */
const short = (name = "") => name.slice(0, 200);

function resourceOf(resource: { attributes?: KV[] } | undefined, masking: Masking, from: Origin) {
  const attrs = redactMap(flatten(resource?.attributes), masking);
  const environment = from.environment ?? normalizeEnvironment(attrs["deployment.environment.name"] ?? attrs["deployment.environment"]);
  const said = short(attrs["service.version"]);
  const isKnown = !from.page || !said || isVersion(from.project, environment, said);
  return {
    attrs,
    service: short(attrs["service.name"] ?? "unknown"),
    version: isKnown ? said : "",
    /** A page says a version that nobody shipped, as far as Vigie knows. */
    claimed: isKnown ? "" : said,
    // No process runs in a page.
    instance: from.page ? "" : short(instanceOf(attrs)),
    environment,
  };
}

const ENV_NAMES: [string, RegExp][] = [
  ["PRD", /^(prod|prd)/],
  ["STG", /^(stag|stg|test|uat|pre)/],
  ["DEV", /^(dev|local)/],
];

/** Whatever a service calls itself lands in an environment this Vigie has. Anything unknown is never counted as production. */
export function normalizeEnvironment(value: string | undefined, allowed = { environments: config.environments, fallback: config.ingest.defaultEnvironment }) {
  const raw = (value ?? "").toLowerCase();
  // An environment of one's own, "DEMO", takes what says its name.
  const own = allowed.environments.find((name) => name.toLowerCase() === raw);
  if (own) return own;
  const named = ENV_NAMES.find(([, pattern]) => pattern.test(raw))?.[0];
  return named && allowed.environments.includes(named) ? named : allowed.fallback;
}

const KINDS = ["Unspecified", "Internal", "Server", "Client", "Producer", "Consumer"];
const STATUS = ["Unset", "Ok", "Error"];

function numeric(value: unknown, table: string[]) {
  if (typeof value === "number") return table[value] ?? table[0];
  if (typeof value === "string") {
    const match = table.find((entry) => value.toUpperCase().endsWith(entry.toUpperCase()));
    if (match) return match;
  }
  return table[0];
}

/** Some libraries write the name of their driver. */
const DRIVERS: Record<string, string> = ownNames({ "microsoft.sql_server": "mssql", "better-sqlite3": "sqlite", sqlite3: "sqlite", pg: "postgresql", mysql2: "mysql" });
/** OpenTelemetry renamed this in 2025. Pages, saved queries and rollups know the first name, so a span has both. */
function nameStore(attributes: Record<string, string>) {
  const name = attributes["db.system"] ?? attributes["db.system.name"];
  if (name) attributes["db.system"] = DRIVERS[name] ?? name;
  if (attributes["db.system.name"] && attributes["db.system.name"] !== "microsoft.sql_server") attributes["db.system.name"] = DRIVERS[attributes["db.system.name"]] ?? attributes["db.system.name"];
  return attributes;
}

/** What follows the network itself says of a connection, under the call that opened it. */
const CONNECTS = new Set(["tcp.connect", "tls.connect", "ipc.connect"]);

/** On a request that came in, `server.address` is the app itself. Pages read it as whom a span calls, so there it takes the name it had before. */
function nameOwnAddress(attributes: Record<string, string>) {
  if (attributes["server.address"]) attributes["http.host"] ??= attributes["server.address"];
  delete attributes["server.address"];
  return attributes;
}

export function normalizeTraces(payload: any, origin: Origin = HERE) {
  const { project, page } = origin;
  const masking = maskingFor(project.id);
  const rows: any[] = [];
  for (const rs of payload.resourceSpans ?? []) {
    const resource = resourceOf(rs.resource, masking, origin);
    for (const scope of rs.scopeSpans ?? []) {
      for (const span of scope.spans ?? []) {
        const said = numeric(span.kind, KINDS)!;
        const kind = page ? kindInPage(said) : said;
        const attributes = nameStore(redactMap(flatten(span.attributes), masking));
        if (page) asPage(attributes);
        if (resource.claimed) attributes["page.version"] = resource.claimed;
        if (kind === "Server") nameOwnAddress(attributes);
        // The connection that a call goes over is not a call of its own, and it still has `network.peer.address`.
        if (kind === "Internal" && CONNECTS.has(span.name)) delete attributes["server.address"];
        const start = String(span.startTimeUnixNano ?? "0");
        const end = String(span.endTimeUnixNano ?? start);
        const events = page ? (span.events ?? []).filter(mayBeInPage) : (span.events ?? []);
        rows.push({
          Timestamp: nanoToDate(start, page),
          TraceId: idOf(span.traceId),
          SpanId: idOf(span.spanId),
          ParentSpanId: idOf(span.parentSpanId),
          SpanName: redactText(String(span.name ?? ""), masking),
          SpanKind: kind,
          ServiceName: resource.service,
          Project: project.dataKey,
          Environment: resource.environment,
          ServiceVersion: resource.version,
          InstanceId: resource.instance,
          Duration: durationOf(start, end),
          StatusCode: numeric(span.status?.code, STATUS),
          StatusMessage: redactText(String(span.status?.message ?? ""), masking),
          SpanAttributes: attributes,
          ResourceAttributes: resource.attrs,
          EventsTimestamp: events.map((event: any) => nanoToDate(event.timeUnixNano, page)),
          EventsName: events.map((event: any) => redactText(String(event.name ?? ""), masking)),
          EventsAttributes: events.map((event: any) => redactMap(flatten(event.attributes), masking)),
        });
      }
    }
  }
  return rows;
}

const LEVELS: [number, string][] = [
  [21, "fatal"],
  [17, "error"],
  [13, "warn"],
  [9, "info"],
  [5, "debug"],
  [1, "trace"],
];

const OURS = new Set(LEVELS.map(([, name]) => name));
/** Of syslog, Python, Java and .NET, for the loggers that send the word without its number. */
const ALSO_CALLED: Record<string, string> = ownNames({ critical: "fatal", crit: "fatal", emergency: "fatal", emerg: "fatal", alert: "fatal", panic: "fatal", err: "error", severe: "error", warning: "warn", information: "info", notice: "info", verbose: "debug" });

/** A line sent without a level is an error when it says that something broke, and a plain line otherwise. A 404 is an answer. */
function levelOf({ status, outcome, ...fields }: Record<string, string>) {
  const broke = status ? Number(status) >= 500 : (outcome === "failed" && fields["taskOutcome.type"] !== "RETRY") || (outcome !== "denied" && (fields["error.message"] || fields["exception.message"]));
  return broke ? { text: "error", number: 17 } : { text: "info", number: 9 };
}

function severity(record: any, attributes: Record<string, string>) {
  const number = Number(record.severityNumber ?? 0);
  const text = String(record.severityText ?? "").toLowerCase();
  if (OURS.has(text)) return { text, number };
  if (number) return { text: LEVELS.find(([min]) => number >= min)?.[1] ?? "info", number };
  return text ? { text: ALSO_CALLED[text] ?? text, number } : levelOf(attributes);
}

/**
 * The packages and the docs say SUCCEEDED, FAILED, SKIPPED; the screens read DONE, FAIL, SKIP. One vocabulary, set at
 * ingest. A try that puts its job back did not finish it, whether it says so in its outcome or in its type.
 */
const OUTCOME_TYPES: Record<string, string> = ownNames({ SUCCEEDED: "DONE", SUCCESS: "DONE", FAILED: "FAIL", SKIPPED: "SKIP" });
export function canonicalOutcome(attributes: Record<string, string>) {
  if (attributes["task.kind"] && attributes.outcome?.toLowerCase() === "retry") {
    attributes.outcome = "failed";
    attributes["taskOutcome.type"] ||= "RETRY";
  }
  const type = attributes["taskOutcome.type"];
  if (type && OUTCOME_TYPES[type.toUpperCase()]) attributes["taskOutcome.type"] = OUTCOME_TYPES[type.toUpperCase()]!;
}

const ENDED = ["outcome", "durationMs", "duration", "taskOutcome.type", "taskOutcome.code"];
/** A logger that names the job in every line it writes meanwhile: such a line is not one more try of that job. */
function nameJob(attributes: Record<string, string>) {
  const { "task.kind": kind } = attributes;
  if (!kind || ENDED.some((field) => attributes[field])) return;
  delete attributes["task.kind"];
  attributes["task.name"] = kind;
}

/** Go writes the method in the pattern of a route: `GET /orders/{id}`. Vigie has it in its own field. */
function nameRoute(attributes: Record<string, string>) {
  const { method, "route.pattern": route } = attributes;
  if (method && route?.startsWith(`${method} `)) attributes["route.pattern"] = route.slice(method.length + 1);
}

/** What kind of event it is. Vigie's packages say so in `operation`, and OpenTelemetry beside the fields. Requests and jobs have names of their own. */
function nameEvent({ eventName }: any, attributes: Record<string, string>) {
  const name = eventName || attributes["event.name"];
  if (name && !attributes.operation && !attributes.method && !attributes["task.kind"]) attributes.operation = String(name);
}

export function normalizeLogs(payload: any, origin: Origin = HERE) {
  const { project, page } = origin;
  const masking = maskingFor(project.id);
  const rows: any[] = [];
  for (const rl of payload.resourceLogs ?? []) {
    const resource = resourceOf(rl.resource, masking, origin);
    for (const scope of rl.scopeLogs ?? []) {
      for (const record of scope.logRecords ?? []) {
        const { fields: attributes, kinds } = fieldsOf(record, masking);
        canonicalOutcome(attributes);
        nameJob(attributes);
        nameRoute(attributes);
        nameEvent(record, attributes);
        // A page has nothing to keep quiet.
        const isCounted = !page && attributes[COUNTED] === "true";
        for (const name of [SENT_BY, COUNTED]) { delete attributes[name]; if (name === COUNTED) delete kinds[name]; }
        if (page) asPage(attributes, kinds)[SENT_BY] = "browser";
        if (resource.claimed) attributes["page.version"] = resource.claimed;
        // Who works on a job is the process that speaks of it, unless the app has a name of its own for its workers.
        if (attributes["task.id"] && resource.instance) attributes.workerId ||= resource.instance;
        const raw = plain(record.body) ?? "";
        // evlog's compact records fall back to the service name as the line: its own `message` reads better.
        const body = (raw === "" || raw === resource.service) && attributes.message ? attributes.message : raw;
        const level = severity(record, attributes);
        const line = redactText(typeof body === "string" ? body : JSON.stringify(body), masking);
        const nano = String(record.timeUnixNano && record.timeUnixNano !== "0" ? record.timeUnixNano : (record.observedTimeUnixNano ?? "0"));
        if (attributes["page.began"]) attributes["page.began"] = beganNear(attributes["page.began"], nano, page);
        rows.push({
          Timestamp: nanoToDate(nano, page),
          EventId: `${nano.slice(-12)}${endOfId()}`,
          TraceId: idOf(record.traceId || attributes.traceId || attributes["span.trace_id"]),
          SpanId: idOf(record.spanId || attributes.spanId || attributes["span.span_id"]),
          SeverityText: level.text,
          SeverityNumber: level.number,
          ServiceName: resource.service,
          Project: project.dataKey,
          Environment: resource.environment,
          ServiceVersion: resource.version,
          InstanceId: resource.instance,
          Body: line,
          // Written down once here, so that a page over millions of lines only counts.
          BodyTemplate: patternOf({ body: line, template: templateSent(attributes), kind: kindOf(attributes), level: level.text }),
          LogAttributes: attributes,
          Kinds: kinds,
          ...(isCounted && { Counted: true }),
          ResourceAttributes: resource.attrs,
        });
      }
    }
  }
  return rows;
}

function pointValue(point: any) {
  if (point.asDouble !== undefined) return Number(point.asDouble);
  if (point.asInt !== undefined) return Number(point.asInt);
  return 0;
}

/** 1: how much more since the last time. 2: how much since the app started. */
const temporalityOf = ({ aggregationTemporality: said }: { aggregationTemporality?: number | string }) => (typeof said === "number" ? said : String(said ?? "").includes("DELTA") ? 1 : 2);

/** Not said is not "now": nobody knows how much of it is new. */
const startOf = ({ startTimeUnixNano: said }: { startTimeUnixNano?: number | string }) => (Number(said ?? 0) ? nanoToDate(said) : "1970-01-01 00:00:00.000000000");

/** Docker's receiver sends these from 0 to 100, under the unit of what goes from 0 to 1. */
const OUT_OF_100 = new Set(["container.cpu.utilization", "container.memory.percent"]);
const isOfDocker = (scope: { scope?: { name?: string } }) => scope.scope?.name?.endsWith("/dockerstatsreceiver") === true;

export function normalizeMetrics(payload: any, origin: Origin = HERE) {
  const { project, page } = origin;
  const masking = maskingFor(project.id);
  const out = { gauge: [] as any[], sum: [] as any[], histogram: [] as any[] };
  for (const rm of payload.resourceMetrics ?? []) {
    const resource = resourceOf(rm.resource, masking, origin);
    for (const scope of rm.scopeMetrics ?? []) {
      for (const metric of scope.metrics ?? []) {
        // Which container it is of is said once, beside all of its metrics. Without it they are one.
        const container = resource.attrs["container.name"];
        const about: Record<string, string> = container && String(metric.name).startsWith("container.") ? { "container.name": container } : {};
        const attributesOf = (point: any) => ({ ...redactMap({ ...flatten(point.attributes), ...about }, masking), "service.instance.id": resource.instance });
        const base = {
          MetricName: page ? metricOfPage(String(metric.name)) : metric.name,
          MetricUnit: isOfDocker(scope) && OUT_OF_100.has(metric.name) ? "%" : (metric.unit ?? ""),
          MetricDescription: metric.description ?? "",
          ServiceName: resource.service,
          Project: project.dataKey,
          Environment: resource.environment,
        };
        for (const point of metric.gauge?.dataPoints ?? []) {
          out.gauge.push({ ...base, TimeUnix: nanoToDate(point.timeUnixNano, page), Attributes: attributesOf(point), Value: pointValue(point) });
        }
        for (const point of metric.sum?.dataPoints ?? []) {
          out.sum.push({
            ...base,
            TimeUnix: nanoToDate(point.timeUnixNano, page),
            Attributes: attributesOf(point),
            Value: pointValue(point),
            IsMonotonic: Boolean(metric.sum.isMonotonic),
            AggregationTemporality: temporalityOf(metric.sum),
            StartUnix: startOf(point),
          });
        }
        for (const point of metric.histogram?.dataPoints ?? []) {
          out.histogram.push({
            ...base,
            TimeUnix: nanoToDate(point.timeUnixNano, page),
            Attributes: attributesOf(point),
            Count: Number(point.count ?? 0),
            Sum: Number(point.sum ?? 0),
            BucketCounts: (point.bucketCounts ?? []).map(Number),
            ExplicitBounds: point.explicitBounds ?? [],
            Min: point.min ?? null,
            Max: point.max ?? null,
            AggregationTemporality: temporalityOf(metric.histogram),
            StartUnix: startOf(point),
          });
        }
      }
    }
  }
  return out;
}

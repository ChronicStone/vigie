// From Loglane (MIT), see THIRD_PARTY_NOTICES.md. Written again for the fields of Vigie.
import { ownNames } from "../../lib/own-names.ts";
import type { EnvelopeItem, Json } from "./envelope.ts";
import { exceptionsOf, exceptionTitle, stacktraceOf } from "./stack.ts";

/**
 * Turns what a Sentry SDK sends into OTLP, so masking, issues, traces and rules work on it as on everything else:
 *   event        a log record, with exception.* when it is an error
 *   log          a log record
 *   transaction  a span, one for each span in it, and what a request or a job of the app says about itself
 *   span         a span
 */
type AnyValue = { stringValue?: string; boolValue?: boolean; intValue?: number; doubleValue?: number };
type KeyValue = { key: string; value: AnyValue };
type Resource = { attributes: KeyValue[] };
type LogRecord = { timeUnixNano: string | undefined; severityText?: string; severityNumber?: number; body: AnyValue; traceId?: unknown; spanId?: unknown; attributes: KeyValue[] };
type Span = { traceId: string; spanId: string; parentSpanId: string; name: string; kind: number; startTimeUnixNano: string; endTimeUnixNano: string; status?: { code: number; message?: string }; attributes: KeyValue[] };
export type Converted = { resourceLogs: { resource: Resource; scopeLogs: { logRecords: LogRecord[] }[] }[]; resourceSpans: { resource: Resource; scopeSpans: { spans: Span[] }[] }[] };

// An SDK attaches whatever the app has at hand, so a long value is cut and the fields stop somewhere.
const MAX_VALUE_CHARS = 4_000;
const MAX_STACK_CHARS = 16_000;
const MAX_ATTRIBUTES_CHARS = 40_000;
const MAX_DEPTH = 3;
const MAX_BREADCRUMBS = 30;
const MAX_CRUMB_CHARS = 400;

const object = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((item): item is Json => Boolean(item) && typeof item === "object") : []);
const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);
/** An id as traces are stored, or nothing: a made-up one would join things that have nothing in common. */
const id = (value: unknown) => ((found) => (found && /^[0-9a-f]{16,32}$/.test(found) ? found : ""))(text(value)?.toLowerCase());

class Attributes {
  readonly all: KeyValue[] = [];
  private room = MAX_ATTRIBUTES_CHARS;

  set(key: string, value: unknown, max = MAX_VALUE_CHARS): this {
    const any = anyValue(value, max);
    if (!any) return this;
    const size = key.length + (any.stringValue?.length ?? 8);
    if (size > this.room) return this;
    this.room -= size;
    this.all.push({ key, value: any });
    return this;
  }

  /** Each field of an object as `<prefix>.<field>`. */
  under(prefix: string, values: unknown, depth = MAX_DEPTH): this {
    for (const [key, value] of Object.entries(object(values))) {
      if (depth > 1 && value && typeof value === "object" && !Array.isArray(value)) this.under(`${prefix}.${key}`, value, depth - 1);
      else this.set(`${prefix}.${key}`, value);
    }
    return this;
  }
}

function anyValue(value: unknown, max: number): AnyValue | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "string") return { stringValue: value.slice(0, max) };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") return Number.isSafeInteger(value) ? { intValue: value } : { doubleValue: value };
  return { stringValue: (JSON.stringify(value) ?? "").slice(0, max) };
}

// The last whole second whose nanoseconds fit OTLP's uint64, in the year 2554.
const MAX_SECONDS = 18_446_744_073;

// Seconds since the epoch, or a date. Older SDKs leave the offset out of a date that is in UTC.
export function unixNano(value: unknown): string | undefined {
  const seconds = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? Number(value) : undefined;
  if (seconds !== undefined) return seconds > 0 && seconds <= MAX_SECONDS ? `${Math.round(seconds * 1_000_000)}000` : undefined;
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(/(z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`);
  return ms > 0 && ms <= MAX_SECONDS * 1000 ? `${ms}000000` : undefined;
}

const LEVELS: Record<string, { severityText: string; severityNumber: number }> = ownNames({
  trace: { severityText: "trace", severityNumber: 1 },
  debug: { severityText: "debug", severityNumber: 5 },
  log: { severityText: "info", severityNumber: 9 },
  info: { severityText: "info", severityNumber: 9 },
  warn: { severityText: "warn", severityNumber: 13 },
  warning: { severityText: "warn", severityNumber: 13 },
  error: { severityText: "error", severityNumber: 17 },
  fatal: { severityText: "fatal", severityNumber: 21 },
});
const severity = (level: unknown, fallback: string) => LEVELS[text(level)?.toLowerCase() ?? fallback] ?? LEVELS[fallback];

// Tags come as an object, or as a list of pairs.
function tagsOf(value: unknown): Json {
  if (Array.isArray(value)) return Object.fromEntries(value.filter((pair): pair is [string, unknown] => Array.isArray(pair) && typeof pair[0] === "string"));
  return object(value);
}

function resource(service: string | undefined, environment: unknown, release: unknown, instance?: unknown): Resource {
  return { attributes: new Attributes().set("service.name", service).set("deployment.environment.name", environment).set("service.version", release).set("service.instance.id", instance).all };
}

function eventResource(event: Json, service: string | undefined) {
  const tags = tagsOf(event.tags);
  return resource(text(tags["service.name"]) ?? text(tags.service) ?? service, event.environment, event.release, event.server_name);
}

/** What happened before the error: a click, a request, a line in the console. `breadcrumbs` holds them as JSON, oldest first. */
export type Breadcrumb = { at: number; level?: string; category?: string; says?: string; method?: string; url?: string; status?: number };
function breadcrumbs(value: unknown): string | undefined {
  const cut = (each: unknown) => text(each)?.slice(0, MAX_CRUMB_CHARS);
  const crumbs = (Array.isArray(value) ? objects(value) : objects(object(value).values)).slice(-MAX_BREADCRUMBS).map((crumb): Breadcrumb => {
    const data = object(crumb.data);
    const nano = unixNano(crumb.timestamp);
    const status = Number(data.status_code);
    return {
      at: nano ? Number(BigInt(nano) / 1_000_000n) : 0,
      level: cut(crumb.level),
      category: cut(crumb.category),
      says: cut(crumb.message),
      method: cut(data.method),
      url: cut(data.url ?? data.to),
      status: Number.isInteger(status) && status > 0 ? status : undefined,
    };
  });
  return crumbs.length ? JSON.stringify(crumbs) : undefined;
}

// What events and transactions share.
function describe(attributes: Attributes, event: Json): Attributes {
  const request = object(event.request);
  const headers = Object.entries(object(request.headers)).find(([name]) => name.toLowerCase() === "user-agent");
  const user = object(event.user);
  const { trace: _trace, ...contexts } = object(event.contexts);
  return (
    attributes
      .set("sentry.event_id", event.event_id)
      .set("sentry.transaction", event.transaction)
      .set("http.request.method", request.method)
      .set("url.full", request.url)
      .set("user_agent.original", headers?.[1])
      .set("user.id", user.id)
      .set("user.email", user.email)
      .set("user.name", user.username ?? user.name)
      // "{{auto}}" asks Sentry to fill in the address the event came from.
      .set("user.ip_address", user.ip_address === "{{auto}}" ? undefined : user.ip_address)
      .under("tags", tagsOf(event.tags))
      .under("extra", event.extra)
      .under("contexts", contexts)
      .set("sentry.dist", event.dist)
      .set("sentry.platform", event.platform)
      .set("telemetry.sdk.name", object(event.sdk).name)
      .set("telemetry.sdk.version", object(event.sdk).version)
  );
}

function messageOf(event: Json): string | undefined {
  const entry = object(event.logentry);
  const message = object(event.message);
  return text(event.message) ?? text(message.formatted) ?? text(message.message) ?? text(entry.formatted) ?? text(entry.message);
}

/** What the app says belongs together. "{{ default }}" on its own asks for the usual way. */
function ownFingerprint(value: unknown): string | undefined {
  const parts = Array.isArray(value) ? value.filter((part): part is string => typeof part === "string" && part !== "") : [];
  return parts.some((part) => !/^\{\{\s*default\s*\}\}$/.test(part)) ? parts.join(" ") : undefined;
}

function eventRecord(event: Json): LogRecord {
  const attributes = new Attributes();
  const caught = exceptionsOf(event).at(-1);
  // captureMessage with a stack trace has an exception too, with no type.
  const exception = caught && text(caught.type) ? caught : undefined;
  const stack = stacktraceOf(event);
  if (exception) {
    const mechanism = object(exception.mechanism);
    attributes
      .set("exception.type", exception.type)
      .set("exception.message", text(exception.value) ?? exception.type)
      // The app chose to report it, whatever its level. With this it is a problem, and not only a log.
      .set("error.message", text(exception.value) ?? exception.type)
      .set("exception.stacktrace", stack, MAX_STACK_CHARS)
      .set("exception.handled", mechanism.handled)
      .set("exception.mechanism", mechanism.type);
  } else attributes.set("stacktrace", stack, MAX_STACK_CHARS);
  describe(attributes, event)
    .set("sentry.logger", event.logger)
    .set("error.fingerprint", ownFingerprint(event.fingerprint))
    .set("breadcrumbs", breadcrumbs(event.breadcrumbs), MAX_STACK_CHARS);
  const trace = object(object(event.contexts).trace);
  return {
    timeUnixNano: unixNano(event.timestamp),
    ...severity(event.level, "error"),
    body: { stringValue: (messageOf(event) ?? (caught && exceptionTitle(caught)) ?? "Event without a message").slice(0, MAX_VALUE_CHARS) },
    traceId: id(trace.trace_id),
    spanId: id(trace.span_id),
    attributes: attributes.all,
  };
}

// Logs and streamed spans carry their attributes as { value, type }. The SDK's own list of integrations is noise.
const SKIPPED_ATTRIBUTES: ReadonlySet<string> = new Set(["sentry.release", "sentry.environment", "sentry.sdk.integrations", "sentry.sdk.packages"]);

function typedAttributes(item: Json): Json {
  return Object.fromEntries(
    Object.entries(object(item.attributes)).map(([key, attribute]) => [
      key,
      attribute && typeof attribute === "object" && "value" in attribute ? (attribute as Json).value : attribute,
    ]),
  );
}

function typedResource(values: Json, service: string | undefined) {
  return resource(text(values["service.name"]) ?? service, values["sentry.environment"], values["sentry.release"]);
}

function setTyped(attributes: Attributes, values: Json): Attributes {
  for (const [key, value] of Object.entries(values)) if (key !== "service.name" && !SKIPPED_ATTRIBUTES.has(key)) attributes.set(key, value);
  return attributes;
}

function logRecord(item: Json, values: Json): LogRecord {
  return {
    timeUnixNano: unixNano(item.timestamp),
    ...severity(item.level, "info"),
    body: { stringValue: (text(item.body) ?? "").slice(0, MAX_VALUE_CHARS) },
    traceId: id(item.trace_id),
    spanId: id(item.span_id ?? values["sentry.trace.parent_span_id"]),
    attributes: setTyped(new Attributes(), values).all,
  };
}

// Sentry names what a span does (its op), where OpenTelemetry has a kind.
function spanKind(op: string): number {
  if (/^(http\.server|websocket\.server|rpc\.server|function|graphql\.server)\b/.test(op)) return 2;
  if (/^(http\.client|http$|db|cache|rpc|grpc\.client|gen_ai)\b/.test(op)) return 3;
  if (/^queue\.(publish|submit|create)\b/.test(op)) return 4;
  if (/^queue\.(process|receive|task)\b/.test(op)) return 5;
  return 1;
}

// The caller's own mistakes, like OpenTelemetry's 4xx on a server span, are not failures of the span.
const NOT_FAILURES: ReadonlySet<string> = new Set([
  "cancelled",
  "invalid_argument",
  "not_found",
  "already_exists",
  "permission_denied",
  "unauthenticated",
  "resource_exhausted",
  "failed_precondition",
  "out_of_range",
]);

function spanStatus(status: unknown, says?: unknown): Span["status"] {
  const name = text(status);
  if (!name || NOT_FAILURES.has(name)) return undefined;
  if (name === "ok") return { code: 1 };
  return { code: 2, message: text(says) ?? (name === "error" ? undefined : name) };
}

const hostOf = (url: unknown) => {
  const address = text(url);
  return address && URL.canParse(address) ? URL.parse(address)!.hostname : undefined;
};

/** What the older SDKs say in words, in the fields a query, a call and a job are read from. */
function named(op: string, description: unknown, data: Json): Json {
  const says = text(description);
  const queue = text(data["messaging.destination.name"]);
  return {
    ...(/^db\b/.test(op) && !/redis/.test(`${op} ${data["db.system"] ?? data["db.system.name"] ?? ""}`) && !data["db.query.text"] && !data["db.statement"] && { "db.query.text": says }),
    ...(op.startsWith("http") && !/server/.test(op) && !data["server.address"] && { "server.address": hostOf(data["url.full"] ?? data.url ?? says?.replace(/^[A-Z]+ /, "")) }),
    ...(/^queue\.(process|task)\b/.test(op) && queue && { "task.kind": queue, "task.id": data["messaging.message.id"] }),
  };
}

// Null for a span without the ids or the times a trace is drawn from.
function span(
  fields: { name?: string; op: string; traceId: unknown; spanId: unknown; parentId: unknown; start: unknown; end: unknown; status: unknown; says?: unknown },
  attributes: Attributes,
): Span | null {
  const start = unixNano(fields.start);
  const end = unixNano(fields.end);
  if (!id(fields.traceId) || !id(fields.spanId) || !start || !end || BigInt(end) < BigInt(start)) return null;
  return {
    traceId: id(fields.traceId),
    spanId: id(fields.spanId),
    parentSpanId: id(fields.parentId),
    name: (fields.name ?? (fields.op || "span")).slice(0, MAX_VALUE_CHARS),
    kind: spanKind(fields.op),
    startTimeUnixNano: start,
    endTimeUnixNano: end,
    status: spanStatus(fields.status, fields.says),
    attributes: attributes.all,
  };
}

function transactionSpans(event: Json): Array<Span | null> {
  const trace = object(object(event.contexts).trace);
  const op = text(trace.op) ?? "";
  const root = new Attributes().set("sentry.op", op);
  setTyped(root, { ...object(trace.data), ...named(op, event.transaction, object(trace.data)) });
  describe(root, event);
  return [
    span(
      {
        name: text(event.transaction),
        op,
        traceId: trace.trace_id,
        spanId: trace.span_id,
        parentId: trace.parent_span_id,
        start: event.start_timestamp,
        end: event.timestamp,
        status: trace.status,
      },
      root,
    ),
    ...objects(event.spans).map((child) => {
      const childOp = text(child.op) ?? "";
      const attributes = setTyped(new Attributes().set("sentry.op", childOp), { ...object(child.data), ...named(childOp, child.description, object(child.data)) }).under("tags", tagsOf(child.tags));
      return span(
        {
          name: text(child.description),
          op: childOp,
          traceId: child.trace_id ?? trace.trace_id,
          spanId: child.span_id,
          parentId: child.parent_span_id,
          start: child.start_timestamp,
          end: child.timestamp,
          status: child.status,
        },
        attributes,
      );
    }),
  ];
}

const METHOD_FIRST = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s+/;

type Work = { op: string; name: string; data: Json; traceId: unknown; spanId: unknown; start: unknown; end: unknown; status: unknown; user: unknown };

/**
 * The line a request or a job writes about itself, which is what routes, queues and their alerts are counted from. The
 * SDK samples its traces, so these are the ones it kept.
 */
function ownLine({ op, name, data, ...work }: Work): LogRecord | null {
  const [start, end] = [unixNano(work.start), unixNano(work.end)];
  if (!start || !end || BigInt(end) < BigInt(start)) return null;
  const attributes = new Attributes();
  let says: string;
  if (/^http\.server\b/.test(op)) {
    const method = text(data["http.request.method"]) ?? text(data["http.method"]) ?? METHOD_FIRST.exec(name)?.[1];
    if (!method) return null;
    const route = text(data["http.route"]) ?? name.replace(METHOD_FIRST, "");
    const status = Number(data["http.response.status_code"] ?? data["http.status_code"]) || undefined;
    attributes.set("method", method).set("path", data["url.path"]).set("route.pattern", route).set("status", status);
    says = `${method} ${route}${status ? ` ${status}` : ""}`;
  } else if (/^queue\.(process|task)\b/.test(op)) {
    const kind = text(data["messaging.destination.name"]) ?? name;
    if (!kind) return null;
    const retries = Number(data["messaging.message.retry.count"]);
    attributes.set("task.kind", kind).set("task.id", data["messaging.message.id"]).set("task.attempt", Number.isInteger(retries) ? retries + 1 : undefined);
    says = kind;
  } else return null;
  attributes
    .set("durationMs", Number((BigInt(end) - BigInt(start)) / 1_000n) / 1_000)
    .set("outcome", spanStatus(work.status)?.code === 2 ? "failed" : "succeeded")
    .set("user.id", work.user);
  // The error itself comes on its own, so this is no second problem.
  return { timeUnixNano: end, ...severity("info", "info"), body: { stringValue: says.slice(0, MAX_VALUE_CHARS) }, traceId: id(work.traceId), spanId: id(work.spanId), attributes: attributes.all };
}

function ofTransaction(event: Json): Work {
  const { trace: traced, response } = object(event.contexts);
  const trace = object(traced);
  const method = object(event.request).method;
  const status = object(response).status_code;
  return {
    op: text(trace.op) ?? "",
    name: text(event.transaction) ?? "",
    data: { ...(method !== undefined && { "http.request.method": method }), ...(status !== undefined && { "http.response.status_code": status }), ...object(trace.data) },
    traceId: trace.trace_id,
    spanId: trace.span_id,
    start: event.start_timestamp,
    end: event.timestamp,
    status: trace.status,
    user: object(event.user).id,
  };
}

const ofSpan = (item: Json, values: Json): Work => ({ op: text(values["sentry.op"]) ?? "", name: text(item.name) ?? "", data: values, traceId: item.trace_id, spanId: item.span_id, start: item.start_timestamp, end: item.end_timestamp, status: item.status, user: values["user.id"] });

function streamedSpan(item: Json, values: Json): Span | null {
  return span(
    {
      name: text(item.name),
      op: text(values["sentry.op"]) ?? "",
      traceId: item.trace_id,
      spanId: item.span_id,
      parentId: item.parent_span_id,
      start: item.start_timestamp,
      end: item.end_timestamp,
      status: item.status,
      says: values["sentry.status.message"],
    },
    setTyped(new Attributes(), { ...values, ...named(text(values["sentry.op"]) ?? "", item.name, values) }),
  );
}

// `service` is the one the DSN names. A `service` tag, or a service.name attribute, on the event itself wins over it.
export function convertItems(items: EnvelopeItem[], service: string | undefined, rejected: { count: number }): Converted {
  const converted: Converted = { resourceLogs: [], resourceSpans: [] };
  const addSpans = (from: Resource, spans: Array<Span | null>) => {
    const complete = spans.filter((item): item is Span => item !== null);
    rejected.count += spans.length - complete.length;
    if (complete.length) converted.resourceSpans.push({ resource: from, scopeSpans: [{ spans: complete }] });
  };
  const addLine = (from: Resource, line: LogRecord | null) => {
    if (line) converted.resourceLogs.push({ resource: from, scopeLogs: [{ logRecords: [line] }] });
  };
  for (const { type, payload } of items) {
    if (type === "event") converted.resourceLogs.push({ resource: eventResource(payload, service), scopeLogs: [{ logRecords: [eventRecord(payload)] }] });
    else if (type === "transaction") {
      const from = eventResource(payload, service);
      addSpans(from, transactionSpans(payload));
      addLine(from, ownLine(ofTransaction(payload)));
    } else {
      for (const item of objects(payload.items)) {
        const values = typedAttributes(item);
        const from = typedResource(values, service);
        if (type === "log") converted.resourceLogs.push({ resource: from, scopeLogs: [{ logRecords: [logRecord(item, values)] }] });
        else {
          addSpans(from, [streamedSpan(item, values)]);
          // Only the span that a request or a job starts with speaks for it.
          if (item.is_segment === true) addLine(from, ownLine(ofSpan(item, values)));
        }
      }
    }
  }
  return converted;
}

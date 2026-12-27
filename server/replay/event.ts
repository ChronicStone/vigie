import { type SelectionJson } from "../../sdk/json/index.ts";
import { normalizeLogs, normalizeMetrics, normalizeTraces } from "../ingest/normalize.ts";
import { type Origin } from "../ingest/origin.ts";
import { type Bounds } from "../query/bounds.ts";
import { isSqlJson } from "../query/match.ts";
import { refuse } from "../query/refused.ts";
import { milliseconds } from "../query/time.ts";
import { lookup, resolve, type Events } from "../query/vocabulary.ts";

/** An event of a test, as an app would have sent it. It goes through the door of ingest, so what is changed there is changed here. */

export type Written = { at: number; values: Record<string, unknown>; query: SelectionJson } & Bounds["vocabulary"];
type Attributes = Record<string, unknown>;

/** What an app sends when nothing is wrong. A test then writes only what it is about. */
const USUAL: Partial<Record<Events["store"], () => Attributes>> = {
  logs: () => ({}),
  requests: () => ({ method: "GET", status: 200, duration: 50 }),
  tasks: () => ({ "task.kind": "a job", "task.id": crypto.randomUUID(), outcome: "succeeded", duration: 100 }),
  calls: () => ({ "server.address": "api.example.com", "http.response.status_code": 200, duration: 80 }),
  statements: () => ({ "db.query.text": "select 1", duration: 5 }),
  cacheCalls: () => ({ "db.system": "redis", "vigie.cache.command": "GET", "vigie.cache.key": "a:key", duration: 1 }),
  modelCalls: () => ({ "vigie.ai.kind": "model", duration: 900 }),
  metrics: () => ({ "metric.name": "a metric", "metric.value": 1 }),
  checks: () => ({ "probe.id": "an address", up: true, status: 200, duration: 60 }),
};

/** The table, and the row. */
export function rowOf({ at, values: { trace = crypto.randomUUID().replaceAll("-", ""), ...values }, query, signals, flows }: Written, origin: Origin): { table: "logs" | "spans" | "metrics_gauge"; row: object } {
  const source = resolve({ signals, flows }, query, "");
  if (source.is !== "events") return refuse(query.from, "A flow is worked out from events.", "Write those of its start and of its steps.");
  const said = attributesOf(source, values);
  const { "service.name": service = "app", "service.version": version, ...attributes } = said;
  const resource = { attributes: keyed({ "service.name": service, "service.version": version }) };
  const nano = (ms: number) => String(BigInt(Math.round(ms * 1_000)) * 1_000n);

  if (source.store === "logs" || source.store === "requests" || source.store === "tasks") {
    const { severity = "info", body = attributes.operation ?? "", ...rest } = attributes;
    const logRecords = [{ timeUnixNano: nano(at), traceId: String(trace), severityText: severity, body: { stringValue: String(body) }, attributes: keyed(rest) }];
    return { table: "logs", row: normalizeLogs({ resourceLogs: [{ resource, scopeLogs: [{ logRecords }] }] }, origin)[0] };
  }
  if (source.store === "metrics" || source.store === "checks") {
    const { "metric.name": name = "vigie.check", "metric.value": value = attributes.duration ?? 0, "metric.unit": unit, ...rest } = attributes;
    const metrics = [{ name, unit, gauge: { dataPoints: [{ timeUnixNano: nano(at), asDouble: Number(value), attributes: keyed(rest) }] } }];
    return { table: "metrics_gauge", row: normalizeMetrics({ resourceMetrics: [{ resource, scopeMetrics: [{ metrics }] }] }, origin).gauge[0] };
  }

  const { duration = 0, "vigie.cache.command": command, "vigie.cache.key": key, ...rest } = attributes;
  const failed = [rest["vigie.cache.outcome"], rest["vigie.ai.outcome"], rest["vigie.call.outcome"]].some((outcome) => outcome === "failed" || outcome === "retried");
  const message = rest["vigie.cache.reason"] ?? rest["vigie.ai.reason"];
  const span = { traceId: String(trace), spanId: crypto.randomUUID().slice(0, 8), name: source.store, kind: 3, startTimeUnixNano: nano(at), endTimeUnixNano: nano(at + Number(duration)), status: failed ? { code: 2, message } : {} };
  const [row] = normalizeTraces({ resourceSpans: [{ resource, scopeSpans: [{ spans: [{ ...span, attributes: keyed({ ...rest, ...(command !== undefined && { "redis.command": `${command} ${key}` }) }) }] }] }] }, origin);
  return { table: "spans", row: source.store === "modelCalls" ? { ...row, AiKind: "model" } : row };
}

/** What is usual, then what the signal narrows to, then what the test says. */
function attributesOf({ store, fields, scopes }: Events, values: Record<string, unknown>): Attributes {
  const said = USUAL[store]?.() ?? {};
  for (const { fields: names, where } of scopes)
    for (const condition of where)
      if (!isSqlJson(condition)) for (const [name, wants] of Object.entries(condition)) if (names[name] && isValue(wants)) said[names[name].attribute] = wants;
  for (const [name, value] of Object.entries(values)) {
    const { attribute, kind } = lookup(fields, name, "values");
    said[attribute] = kind === "duration" && typeof value === "string" ? milliseconds(value as Parameters<typeof milliseconds>[0]) : value;
  }
  if (store === "requests") said.outcome ??= Number(said.status) >= 500 ? "failed" : "succeeded";
  return said;
}
const isValue = (wants: unknown) => typeof wants === "string" || typeof wants === "number" || typeof wants === "boolean";
const keyed = (attributes: Attributes) => Object.entries(attributes).flatMap(([key, value]) => (value === undefined || value === null ? [] : [{ key, value: { stringValue: String(value) } }]));

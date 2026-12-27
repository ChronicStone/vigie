import { expect, test } from "bun:test";
import { decodeProtobuf } from "../../server/ingest/proto.ts";
import { encodeProtobuf } from "../support/otlp.ts";
import { normalizeEnvironment, normalizeLogs, normalizeMetrics, normalizeTraces } from "../../server/ingest/normalize.ts";

const resource = { attributes: [{ key: "service.name", value: { stringValue: "acme-api" } }, { key: "deployment.environment.name", value: { stringValue: "production" } }, { key: "service.version", value: { stringValue: "abc" } }] };

test("logs: attributes are flattened, the environment is normalized, a secret never gets stored", () => {
  const rows = normalizeLogs({ resourceLogs: [{ resource, scopeLogs: [{ logRecords: [{ timeUnixNano: "1793750000000000000", severityText: "ERROR", body: { stringValue: "failed for camille@example.com" }, attributes: [{ key: "password", value: { stringValue: "hunter2" } }, { key: "db.queries", value: { intValue: "3" } }, { key: "apiKey.id", value: { stringValue: "key_8f21" } }] }] }] }] });
  expect(rows).toHaveLength(1);
  const row = rows[0]!;
  expect(row.Environment).toBe("DEV");
  expect(row.ServiceName).toBe("acme-api");
  expect(row.SeverityText).toBe("error");
  expect(row.LogAttributes.password).toBe("[REDACTED]");
  expect(row.LogAttributes["db.queries"]).toBe("3");
  expect(row.LogAttributes["apiKey.id"]).toBe("key_8f21");
  expect(row.Body).toContain("c***@example.com");
  expect(row.EventId).toBeTruthy();
});

test("traces: duration in nanoseconds and status names", () => {
  const rows = normalizeTraces({ resourceSpans: [{ resource, scopeSpans: [{ spans: [{ traceId: "aa", spanId: "bb", name: "GET /x", kind: 2, startTimeUnixNano: "1793750000000000000", endTimeUnixNano: "1793750000250000000", status: { code: 2, message: "boom" }, attributes: [] }] }] }] });
  expect(rows[0]!.Duration).toBe(250_000_000);
  expect(rows[0]!.StatusCode).toBe("Error");
  expect(rows[0]!.SpanName).toBe("GET /x");
});

const spanOf = (attributes: Record<string, string>, of: Record<string, string> = {}, kind = 3) => {
  const said = (fields: Record<string, string>) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
  return normalizeTraces({ resourceSpans: [{ resource: { attributes: said({ "service.name": "shop-api", ...of }) }, scopeSpans: [{ spans: [{ traceId: "aa", spanId: "bb", name: "query", kind, startTimeUnixNano: "1", endTimeUnixNano: "2", attributes: said(attributes) }] }] }] })[0]!;
};

test("traces: a database has the same name whichever OpenTelemetry the app has", () => {
  expect(spanOf({ "db.system.name": "postgresql" }).SpanAttributes["db.system"]).toBe("postgresql");
  expect(spanOf({ "db.system.name": "microsoft.sql_server" }).SpanAttributes["db.system"]).toBe("mssql");
  expect(spanOf({ "db.system": "mysql" }).SpanAttributes["db.system"]).toBe("mysql");
  expect(spanOf({}).SpanAttributes).not.toHaveProperty("db.system");
  // knex says the name of the driver.
  expect(spanOf({ "db.system": "better-sqlite3", "db.system.name": "better-sqlite3" }).SpanAttributes).toMatchObject({ "db.system": "sqlite", "db.system.name": "sqlite" });
});

test("traces: an app that says its own address on the requests it takes is not a provider it calls", () => {
  expect(spanOf({ "server.address": "shop.example" }, {}, 2).SpanAttributes).toEqual({ "http.host": "shop.example" });
  expect(spanOf({ "server.address": "api.paynest.example" }).SpanAttributes).toEqual({ "server.address": "api.paynest.example" });
});

test("logs: who works on a job is the process that speaks of it, unless its worker has a name", () => {
  const worker = (attributes: Record<string, string>) => normalizeLogs({ resourceLogs: [{ resource: { attributes: [{ key: "service.instance.id", value: { stringValue: "mail-2" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: "1793750000000000000", attributes: Object.entries(attributes).map(([key, stringValue]) => ({ key, value: { stringValue } })) }] }] }] })[0]!.LogAttributes.workerId;
  expect(worker({ "task.id": "mail:1" })).toBe("mail-2");
  expect(worker({ "task.id": "mail:1", workerId: "slot 4" })).toBe("slot 4");
  expect(worker({ method: "GET" })).toBeUndefined();
});

test("logs: what a logger writes during a job is a line, and not one more try of it", () => {
  const said = (attributes: Record<string, string>) => normalizeLogs({ resourceLogs: [{ resource, scopeLogs: [{ logRecords: [{ timeUnixNano: "1793750000000000000", attributes: Object.entries({ "task.id": "7", "task.kind": "payment.capture", ...attributes }).map(([key, stringValue]) => ({ key, value: { stringValue } })) }] }] }] })[0]!.LogAttributes;
  expect(said({ "exception.message": "connect ECONNREFUSED" })).toMatchObject({ "task.id": "7", "task.name": "payment.capture" });
  expect(said({ "exception.message": "connect ECONNREFUSED" })["task.kind"]).toBeUndefined();
  for (const [field, value] of [["outcome", "failed"], ["durationMs", "12"], ["taskOutcome.type", "RETRY"]] as const) expect(said({ [field]: value })["task.kind"]).toBe("payment.capture");
});

test("logs: a line sent without a level gets one from what it says", () => {
  const level = (fields: Record<string, string>, own = {}) => normalizeLogs({ resourceLogs: [{ resource, scopeLogs: [{ logRecords: [{ ...own, timeUnixNano: "1", body: { stringValue: "a line" }, attributes: Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } })) }] }] }] })[0]!.SeverityText;
  expect(level({})).toBe("info");
  expect(level({ status: "404", outcome: "failed" })).toBe("info");
  expect(level({ status: "500", outcome: "failed" })).toBe("error");
  expect(level({ "task.kind": "parcelo.ship", outcome: "failed" })).toBe("error");
  expect(level({ outcome: "failed" }, { severityNumber: 9 })).toBe("info");
  expect(level({}, { severityNumber: 1 })).toBe("trace");
});
test("logs: a level is one of ours, whatever a language calls it", () => {
  const level = (severityText: string, severityNumber = 0) => normalizeLogs({ resourceLogs: [{ resource, scopeLogs: [{ logRecords: [{ severityText, severityNumber, timeUnixNano: "1", body: { stringValue: "a line" }, attributes: [] }] }] }] })[0]!.SeverityText;
  // Python, Java and .NET say how bad it is by a number as well.
  expect([level("CRITICAL", 21), level("SEVERE", 17), level("Critical", 21), level("Information", 9), level("WARNING", 13), level("FINE", 5)]).toEqual(["fatal", "error", "fatal", "info", "warn", "debug"]);
  // Syslog and some loggers only have the word.
  expect([level("critical"), level("emerg"), level("err"), level("severe"), level("notice"), level("Information"), level("verbose")]).toEqual(["fatal", "fatal", "error", "error", "info", "info", "debug"]);
  // A word of ours is believed, and one that nobody knows is kept.
  expect([level("ERROR", 9), level("audit")]).toEqual(["error", "audit"]);
});

test("logs: a route is its address, also for a router that puts the method in front", () => {
  const route = (sent: string) => normalizeLogs({ resourceLogs: [{ resource, scopeLogs: [{ logRecords: [{ timeUnixNano: "1", attributes: Object.entries({ method: "GET", "route.pattern": sent }).map(([key, stringValue]) => ({ key, value: { stringValue } })) }] }] }] })[0]!.LogAttributes["route.pattern"];
  expect(route("GET /orders/{id}")).toBe("/orders/{id}");
  expect(route("/orders/:id")).toBe("/orders/:id");
});

test("a machine has a name people know, unless the app gave it one", () => {
  const random = { "service.instance.id": "c38d2e7a-cf7e-4f83-bbd7-c01b206af861" };
  expect(spanOf({}, { ...random, "host.name": "Studio.local", "process.pid": "512" }).InstanceId).toBe("Studio:512");
  expect(spanOf({}, { ...random, "host.name": "3f2a9c1b77d0", "process.pid": "1" }).InstanceId).toBe("3f2a9c1b77d0");
  expect(spanOf({}, { "service.instance.id": "api-1", "host.name": "web" }).InstanceId).toBe("api-1");
  expect(spanOf({}, random).InstanceId).toBe("c38d2e7a");
});

test("metrics: every point records which instance it came from", () => {
  const out = normalizeMetrics({ resourceMetrics: [{ resource: { attributes: [...resource.attributes, { key: "service.instance.id", value: { stringValue: "api-1" } }] }, scopeMetrics: [{ metrics: [{ name: "m", gauge: { dataPoints: [{ timeUnixNano: "1793750000000000000", asDouble: 2, attributes: [{ key: "state", value: { stringValue: "due" } }] }] } }] }] }] });
  expect(out.gauge[0]!.Value).toBe(2);
  expect(out.gauge[0]!.Attributes["service.instance.id"]).toBe("api-1");
  expect(out.gauge[0]!.Attributes.state).toBe("due");
});

test("metrics: a container is told on each of its own metrics, and Docker's percents are percents", () => {
  const sent = (scope: string, ...names: string[]) => normalizeMetrics({ resourceMetrics: [{
    resource: { attributes: [...resource.attributes, { key: "host.name", value: { stringValue: "web-01" } }, { key: "container.name", value: { stringValue: "postgres" } }] },
    scopeMetrics: [{ scope: { name: scope }, metrics: names.map((name) => ({ name, unit: "1", gauge: { dataPoints: [{ timeUnixNano: "1793750000000000000", asDouble: 80 }] } })) }],
  }] }).gauge.map(({ MetricName, MetricUnit, Attributes }) => [MetricName, MetricUnit, Attributes["container.name"], Attributes["service.instance.id"]]);
  expect(sent("github.com/open-telemetry/opentelemetry-collector-contrib/receiver/dockerstatsreceiver", "container.memory.percent", "container.cpu.utilization", "container.pids.count")).toEqual([
    ["container.memory.percent", "%", "postgres", "web-01"], ["container.cpu.utilization", "%", "postgres", "web-01"], ["container.pids.count", "1", "postgres", "web-01"],
  ]);
  // Another receiver means what it says, and an app in a container is still that app.
  expect(sent("another", "container.cpu.utilization", "orders.waiting")).toEqual([["container.cpu.utilization", "1", "postgres", "web-01"], ["orders.waiting", "1", undefined, "web-01"]]);
});

test("protobuf: a real OTLP message decodes to the same shape as JSON", () => {
  const payload = { resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "svc" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: "1793750000000000000", severityText: "INFO", body: { stringValue: "hello" }, attributes: [{ key: "n", value: { intValue: "4" } }], traceId: Buffer.from("0102030405060708090a0b0c0d0e0f10", "hex"), spanId: Buffer.from("0102030405060708", "hex") }] }] }] };
  const decoded = decodeProtobuf("logs", encodeProtobuf("logs", payload));
  const rows = normalizeLogs(decoded);
  expect(rows[0]!.Body).toBe("hello");
  expect(rows[0]!.ServiceName).toBe("svc");
  expect(rows[0]!.TraceId).toBe("0102030405060708090a0b0c0d0e0f10");
  expect(rows[0]!.LogAttributes.n).toBe("4");
});

test("environments: a server has Prod and Test, a machine has one Local, and unknown names never count as production", () => {
  const server = { environments: ["PRD", "STG"], fallback: "STG" };
  expect(normalizeEnvironment("production", server)).toBe("PRD");
  expect(normalizeEnvironment("staging", server)).toBe("STG");
  expect(normalizeEnvironment("test", server)).toBe("STG");
  const named = { environments: ["PRD", "DEMO", "preview"], fallback: "PRD" };
  expect(["demo", "DEMO", "Preview", "production", "other"].map((name) => normalizeEnvironment(name, named))).toEqual(["DEMO", "DEMO", "preview", "PRD", "PRD"]);
  expect(normalizeEnvironment("development", server)).toBe("STG");
  expect(normalizeEnvironment(undefined, server)).toBe("STG");
  const local = { environments: ["DEV"], fallback: "DEV" };
  expect(normalizeEnvironment("production", local)).toBe("DEV");
  expect(normalizeEnvironment("staging", local)).toBe("DEV");
});

test("task outcome types from the packages read like the app's own", async () => {
  const { canonicalOutcome } = await import("../../server/ingest/normalize.ts");
  for (const [sent, stored] of [["SKIPPED", "SKIP"], ["FAILED", "FAIL"], ["SUCCEEDED", "DONE"], ["RETRY", "RETRY"], ["skipped", "SKIP"]] as const) {
    const attrs: Record<string, string> = { "taskOutcome.type": sent };
    canonicalOutcome(attrs);
    expect(attrs["taskOutcome.type"]).toBe(stored);
  }
});

// Some of these come from Loglane (MIT), see THIRD_PARTY_NOTICES.md.
import { describe, expect, test } from "bun:test";
import { type Breadcrumb, convertItems, unixNano } from "../../server/ingest/sentry/convert.ts";
import { type EnvelopeItem, type Json, parseEnvelope, STORED_ITEMS } from "../../server/ingest/sentry/envelope.ts";
import { sentryKey, sentryPath } from "../../server/ingest/sentry/index.ts";
import { fuzz } from "../support/fuzz.ts";

const now = 1_798_057_574.28;
const TRACE = "e38824ac2c424cb6ac4b24ec022c3650";
const SPAN = "af4952797c173f77";
const bytes = (text: string) => new TextEncoder().encode(text);

const flat = (attributes: { key: string; value: object }[]) => Object.fromEntries(attributes.map(({ key, value }) => [key, Object.values(value)[0] as unknown]));
/** Every record, with its attributes as an object. */
function read(...items: [type: string, payload: Json][]) {
  const rejected = { count: 0 };
  const { resourceLogs, resourceSpans } = convertItems(items.map(([type, payload]): EnvelopeItem => ({ type, payload })), "shop", rejected);
  const logs = resourceLogs.flatMap(({ resource, scopeLogs }) => scopeLogs.flatMap(({ logRecords }) => logRecords.map((record) => ({ ...record, from: flat(resource.attributes), attributes: flat(record.attributes) }))));
  const spans = resourceSpans.flatMap(({ resource, scopeSpans }) => scopeSpans.flatMap(({ spans }) => spans.map((span) => ({ ...span, from: flat(resource.attributes), attributes: flat(span.attributes) }))));
  return { logs, spans, rejected: rejected.count };
}

const frame = (name: string, line: number, file = "/app/pay.js") => ({ filename: file, function: name, lineno: line, colno: 3, context_line: "const key = 'secret-line'", vars: { password: "hunter2" } });
const failure = {
  event_id: "ec6910d77a0f4a19a1fc9239a56e47ed",
  timestamp: now,
  platform: "node",
  environment: "production",
  release: "shop@1.2.3",
  server_name: "web-1",
  transaction: "POST /checkout",
  exception: {
    values: [
      { type: "TypeError", value: "card reader offline", stacktrace: { frames: [frame("main", 1), frame("readCard", 2)] } },
      { type: "RangeError", value: "Payment 1234 failed", stacktrace: { frames: [frame("main", 1), frame("chargeCard", 9)] }, mechanism: { type: "generic", handled: false } },
    ],
  },
  contexts: { trace: { trace_id: TRACE, span_id: SPAN }, runtime: { name: "node", version: "v22" } },
  tags: { team: "payments" },
  extra: { attempt: 3 },
  user: { id: "42", ip_address: "{{auto}}" },
  breadcrumbs: [{ timestamp: now, category: "fetch", data: { method: "GET", url: "/cart", status_code: 200, body: "private" } }],
};

describe("where a DSN sends", () => {
  test("the path names the service, or does not", () => {
    expect(sentryPath("/shop/api/1/envelope/")).toEqual({ service: "shop", one: "envelope" });
    expect(sentryPath("/shop%20web/api/42/envelope")).toEqual({ service: "shop web", one: "envelope" });
    expect(sentryPath("/api/1/store/")).toEqual({ one: "store" });
    for (const path of ["/v1/traces", "/api/issues", "/hb/abcdefgh12", "/api/x/envelope/", "/a/b/api/1/envelope/", "/%zz/api/1/envelope/"]) expect(sentryPath(path)).toBeNull();
  });

  test("the key comes in the query from a page, and in a header from a server", () => {
    const asked = (url: string, header?: string) => sentryKey(new Request(`https://vigie.example${url}`, { headers: header ? { "x-sentry-auth": header } : {} }));
    expect(asked("/api/1/envelope/?sentry_version=7&sentry_key=vb_abc")).toBe("vb_abc");
    expect(asked("/api/1/envelope/", "Sentry sentry_version=7, sentry_client=sentry.python/3.1.0, sentry_key=vk_abc")).toBe("vk_abc");
    expect(asked("/api/1/envelope/")).toBe("");
  });
});

describe("an envelope", () => {
  test("has items as long as their header says, in bytes, whatever they hold", () => {
    const payload = JSON.stringify({ message: "caffè\n" });
    const found = parseEnvelope(bytes(`{}\n{"type":"attachment","length":5}\na\n\n{b\n{"type":"event","length":${bytes(payload).length}}\n${payload}\n{"type":"event"}\n{"message":"two"}`));
    expect(found?.items.map((item) => item.payload.message)).toEqual(["caffè\n", "two"]);
  });

  test("keeps the items that can be read", () => {
    const found = parseEnvelope(bytes('{}\n{"type":"event"}\nnot json\n{"type":"event"}\n{"message":"two"}\n'));
    expect([found?.items.length, found?.unreadable]).toEqual([1, 1]);
    expect(parseEnvelope(bytes("hello"))).toBeNull();
  });

  test("has times in seconds or as a date, in UTC when it has no offset", () => {
    expect(unixNano(1798057574.28)).toBe("1798057574280000000");
    expect(unixNano("2026-12-23T20:26:23.680Z")).toBe("1798057583680000000");
    expect(unixNano("2026-12-23T20:26:23.680")).toBe("1798057583680000000");
    expect(unixNano("soon")).toBeUndefined();
  });
});

describe("an error", () => {
  test("has its trace, its release, its machine and the stack of every cause", () => {
    const { logs } = read(["event", failure]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ severityText: "error", traceId: TRACE, spanId: SPAN, from: { "service.name": "shop", "deployment.environment.name": "production", "service.version": "shop@1.2.3", "service.instance.id": "web-1" } });
    expect(logs[0]!.attributes).toMatchObject({ "exception.type": "RangeError", "exception.message": "Payment 1234 failed", "error.message": "Payment 1234 failed", "exception.handled": false, "tags.team": "payments", "extra.attempt": 3, "user.id": "42", "sentry.transaction": "POST /checkout" });
    expect(logs[0]!.attributes["exception.stacktrace"]).toBe(["RangeError: Payment 1234 failed", "    at chargeCard (/app/pay.js:9:3)", "    at main (/app/pay.js:1:3)", "Caused by: TypeError: card reader offline", "    at readCard (/app/pay.js:2:3)", "    at main (/app/pay.js:1:3)"].join("\n"));
    expect(logs[0]!.attributes["user.ip_address"]).toBeUndefined();
  });

  test("keeps no line of code, no local variable and no body of a request", () => {
    expect(JSON.stringify(read(["event", failure]))).not.toMatch(/hunter2|secret-line|private/);
  });

  test("says what happened before it, as JSON that is never cut in the middle", () => {
    const crumbs = Array.from({ length: 80 }, (_, i) => ({ timestamp: now + i, level: "info", category: "cart", message: `step ${i} ${"x".repeat(2_000)}` }));
    const last = JSON.parse(read(["event", { ...failure, breadcrumbs: { values: crumbs } }]).logs[0]!.attributes.breadcrumbs as string) as Breadcrumb[];
    expect(last).toHaveLength(30);
    expect(last.at(-1)).toMatchObject({ category: "cart", level: "info", says: expect.stringContaining("step 79") });
    const [call] = JSON.parse(read(["event", failure]).logs[0]!.attributes.breadcrumbs as string) as Breadcrumb[];
    expect(call).toEqual({ at: 1_798_057_574_280, category: "fetch", method: "GET", url: "/cart", status: 200 });
  });

  test("goes with the others its app puts it with", () => {
    const of = (fingerprint: unknown) => read(["event", { ...failure, fingerprint }]).logs[0]!.attributes["error.fingerprint"];
    expect(of(["payment", "refused"])).toBe("payment refused");
    expect(of(["{{ default }}"])).toBeUndefined();
    expect(of(["{{ default }}", "eu"])).toBe("{{ default }} eu");
    expect(of("payment")).toBeUndefined();
  });

  test("from Python reads as Python prints it", () => {
    const frames = [
      { abs_path: "/app/main.py", filename: "main.py", function: "<module>", lineno: 3 },
      { abs_path: "/app/bill.py", filename: "bill.py", function: "charge", lineno: 8 },
    ];
    const { logs } = read(["event", { timestamp: "2026-12-23T20:26:23.680999Z", platform: "python", exception: { values: [{ type: "ValueError", value: "unpaid", stacktrace: { frames } }] } }]);
    expect(logs[0]!.attributes["exception.stacktrace"]).toBe(["Traceback (most recent call last):", '  File "/app/main.py", line 3, in <module>', '  File "/app/bill.py", line 8, in charge', "ValueError: unpaid"].join("\n"));
  });

  test("is not what a message is, though it has a stack too", () => {
    const { logs } = read(["event", { timestamp: now, level: "info", message: "cache rebuilt", exception: { values: [{ value: "cache rebuilt", stacktrace: { frames: [frame("main", 1)] } }] } }]);
    expect(logs[0]).toMatchObject({ severityText: "info", body: { stringValue: "cache rebuilt" } });
    expect(logs[0]!.attributes["error.message"]).toBeUndefined();
  });

  test("far over the usual size is cut, and not refused", () => {
    const extra = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`field${i}`, "x".repeat(5_000)]));
    const { logs } = read(["event", { ...failure, extra }]);
    expect(logs[0]!.attributes["exception.type"]).toBe("RangeError");
    expect(JSON.stringify(logs).length).toBeLessThan(80_000);
  });
});

describe("logs and traces", () => {
  const typed = (values: Json) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value, type: "string" }]));
  const common = { "sentry.release": "shop@1.2.3", "sentry.environment": "production" };
  const request = { name: "POST /orders/:id", span_id: SPAN, trace_id: TRACE, start_timestamp: now - 0.02, end_timestamp: now, status: "ok", is_segment: true, attributes: typed({ ...common, "sentry.op": "http.server", "http.request.method": "POST", "http.response.status_code": 201, "url.path": "/orders/12", "user.id": "42" }) };

  test("a request also says itself how it went, once", () => {
    const child = { ...request, name: "SELECT 1", span_id: "864a835bf1d0a765", parent_span_id: SPAN, status: "error", is_segment: false, attributes: typed({ ...common, "sentry.op": "db.query", "sentry.status.message": "deadlock" }) };
    const { spans, logs } = read(["span", { version: 2, items: [child, request] }]);
    expect(spans.map(({ name, kind, status, parentSpanId }) => [name, kind, status?.code, parentSpanId])).toEqual([["SELECT 1", 3, 2, SPAN], ["POST /orders/:id", 2, 1, ""]]);
    expect(spans[0]!.status?.message).toBe("deadlock");
    expect(spans[0]!.attributes["db.query.text"]).toBe("SELECT 1");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ body: { stringValue: "POST /orders/:id 201" }, traceId: TRACE, from: { "service.name": "shop", "service.version": "shop@1.2.3" }, attributes: { method: "POST", "route.pattern": "/orders/:id", path: "/orders/12", status: 201, outcome: "succeeded", "user.id": "42" } });
    expect(logs[0]!.attributes.durationMs).toBeCloseTo(20, 0);
  });

  test("a log keeps its trace and its fields", () => {
    const { logs } = read(["log", { version: 2, items: [{ timestamp: now, level: "warn", body: "stock low", trace_id: TRACE, attributes: typed({ ...common, sku: "abc" }) }] }]);
    expect(logs[0]).toMatchObject({ severityText: "warn", body: { stringValue: "stock low" }, traceId: TRACE, attributes: { sku: "abc" } });
  });

  test("a transaction of the older SDKs is its own span and one for each span in it, and a job says how it went", () => {
    const spans = [{ span_id: "864a835bf1d0a765", parent_span_id: SPAN, trace_id: TRACE, op: "http.client", description: "GET https://rates.example/v1?key=1", start_timestamp: now - 0.01, timestamp: now }, { op: "broken" }];
    const trace = { trace_id: TRACE, span_id: SPAN, op: "queue.process", status: "internal_error", data: { "messaging.destination.name": "bills", "messaging.message.id": "b-7", "messaging.message.retry.count": 2 } };
    const found = read(["transaction", { type: "transaction", transaction: "bill", start_timestamp: now - 1, timestamp: now, contexts: { trace }, spans }]);
    expect(found.spans.map(({ name, kind, status }) => [name, kind, status?.code])).toEqual([["bill", 5, 2], ["GET https://rates.example/v1?key=1", 3, undefined]]);
    expect(found.spans[0]!.attributes).toMatchObject({ "task.kind": "bills", "task.id": "b-7" });
    expect(found.spans[1]!.attributes["server.address"]).toBe("rates.example");
    expect(found.rejected).toBe(1);
    expect(found.logs[0]!.attributes).toMatchObject({ "task.kind": "bills", "task.id": "b-7", "task.attempt": 3, outcome: "failed", durationMs: 1_000 });
  });

  test("an id that is none joins nothing", () => {
    const { logs, spans } = read(["event", { ...failure, contexts: { trace: { trace_id: "../../x", span_id: 7 } } }], ["span", { items: [{ ...request, trace_id: "x" }] }]);
    expect([logs[0]!.traceId, logs[0]!.spanId]).toEqual(["", ""]);
    expect(spans).toEqual([]);
  });
});

// Anyone with a DSN can post any bytes here, and an answer of 500 makes the SDK send the same bytes again.
describe("whatever is sent", () => {
  test("no bytes make the reader fail", () => {
    fuzz(2_000, ({ int }) => {
      const noise = Uint8Array.from({ length: int(200) }, () => int(256));
      parseEnvelope(noise);
      expect(parseEnvelope(new Uint8Array([...bytes("{}\n"), ...noise]))?.header).toEqual({});
    });
  });

  test("every item is read back, with or without its length", () => {
    fuzz(500, ({ int, any, one }) => {
      const items = Array.from({ length: int(5) }, () => ({ type: one([...STORED_ITEMS]), payload: { a: any(), b: any() }, sized: int(2) === 1 }));
      const lines = items.flatMap(({ type, payload, sized }) => {
        const body = JSON.stringify(payload);
        return [JSON.stringify(sized ? { type, length: bytes(body).length } : { type }), body];
      });
      const found = parseEnvelope(bytes(["{}", ...lines].join("\n")));
      expect(found?.unreadable).toBe(0);
      expect(JSON.stringify(found?.items)).toBe(JSON.stringify(items.map(({ type, payload }) => ({ type, payload }))));
    });
  });

  test("no JSON makes the converter fail", () => {
    const fields = ["timestamp", "start_timestamp", "end_timestamp", "level", "platform", "message", "logentry", "tags", "extra", "user", "request", "contexts", "exception", "breadcrumbs", "spans", "items", "fingerprint", "transaction", "sdk"];
    fuzz(3_000, ({ int, any, one }) => {
      const payload: Json = Object.fromEntries(fields.filter(() => int(3) > 0).map((field) => [field, any()]));
      if (int(2)) payload.contexts = { trace: { trace_id: TRACE, span_id: SPAN, op: one(["http.server", "queue.process", "db", any()]), data: any(), status: any() }, response: any() };
      if (int(2)) payload.exception = { values: [{ type: any(), value: any(), stacktrace: { frames: [{ filename: any(), function: any(), lineno: any() }, any()] } }] };
      if (int(2)) payload.items = [{ span_id: SPAN, trace_id: TRACE, start_timestamp: any(), end_timestamp: any(), attributes: any(), is_segment: true, name: any() }, any()];
      if (int(2)) payload.breadcrumbs = [{ timestamp: any(), data: any(), message: any() }];
      convertItems([{ type: one([...STORED_ITEMS]), payload }], "shop", { count: 0 });
    });
  });
});

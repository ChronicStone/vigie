import { expect, test } from "bun:test";
import type { Process } from "../../sdk/v1.ts";

process.env.VIGIE_DATA_DIR ??= `/tmp/vigie-unit-${process.pid}`;
const { compile } = await import("../../server/alerts.ts");
const { classify } = await import("../../server/api/processes.ts");
const { releaseVerdict } = await import("../../server/api/reliability.ts");
const { noteIssues } = await import("../../server/state/issues.ts");
const { db } = await import("../../server/state/db.ts");

const span = (over: Record<string, unknown>) => ({ TraceId: "t1", ParentSpanId: "p", SpanKind: "Client", SpanName: "GetMessageInsights", StatusCode: "Error", StatusMessage: "", ServiceName: "api", ServiceVersion: "1", Environment: "PRD", SpanAttributes: {} as Record<string, string>, EventsName: ["exception"], EventsAttributes: [{ "exception.type": "NotFoundException", "exception.message": "Message not found" }], ...over });
const raised = (rows: ReturnType<typeof span>[]) => {
  db.query("DELETE FROM issues").run();
  noteIssues(rows, "span");
  return db.query<{ name: string }, []>("SELECT name FROM issues ORDER BY name").all().map((row) => row.name);
};

test("an exception the app handled inside a call is not an issue", () => {
  expect(raised([span({}), span({ ParentSpanId: "", SpanKind: "Server", SpanName: "GET /emails", StatusCode: "Unset", EventsName: [], EventsAttributes: [] })])).toEqual([]);
  expect(raised([span({})])).toEqual([]);
});

test("a refused request is not an issue, whatever it threw", () => {
  const refused = span({ ParentSpanId: "", SpanKind: "Server", SpanAttributes: { "http.response.status_code": "404" } });
  expect(raised([refused, span({})])).toEqual([]);
});

test("a failed request raises its own exception and the one behind it", () => {
  const entry = span({ ParentSpanId: "remote", SpanKind: "Server", SpanAttributes: { "http.response.status_code": "500" }, EventsAttributes: [{ "exception.type": "CheckoutFailed", "exception.message": "boom" }] });
  expect(raised([span({}), entry, span({ TraceId: "other", EventsAttributes: [{ "exception.type": "Elsewhere", "exception.message": "x" }] })])).toEqual(["CheckoutFailed", "NotFoundException"]);
});

test("a call that ends before its request, in an earlier batch, still counts once the request fails", () => {
  const entry = (code: string) => span({ TraceId: "late", ParentSpanId: "", SpanKind: "Server", StatusCode: code, EventsName: [], EventsAttributes: [] });
  expect(raised([span({ TraceId: "late" })])).toEqual([]);
  expect(raised([entry("Unset")])).toEqual([]);
  expect(raised([entry("Error")])).toEqual(["NotFoundException"]);
  expect(raised([entry("Error")])).toEqual([]);
});

const HOUR = 3_600_000;
const flow: Process = { kind: "process", id: "p", title: "P", subject: "order", steps: [{ kind: "ship", label: "Ship", expectWithin: "1h" }] };
const step = (over: Record<string, unknown>) => new Map([["ship", { kind: "ship", attempts: 3, done: false, skipped: false, failed: false, waiting: true, deliberate: false, first: 0, last: 0, taskId: "", code: "", why: "", fix: "", worker: "", duration: 0, ...over }]]);

test("a step that retries past its time is stuck; one that chose to wait is not", () => {
  expect(classify(flow, step({}), 5 * HOUR).state).toBe("stuck");
  expect(classify(flow, step({ deliberate: true }), 5 * HOUR).state).toBe("running");
  expect(classify(flow, step({ waiting: false, failed: true }), 5 * HOUR).state).toBe("failed");
});

test("a step from before the period on screen is not missing, and one that never came still is", () => {
  const steps: Process = { ...flow, steps: [{ kind: "pay", label: "Pay", expectWithin: "1h" }, { kind: "", label: "", parallel: [{ kind: "ship", label: "Ship", expectWithin: "1h" }, { kind: "bill", label: "Bill", expectWithin: "1h" }] }] };
  const done = { waiting: false, done: true };
  const both = new Map([...step(done), ["bill", { ...step(done).get("ship")!, kind: "bill" }]]);
  expect(classify(steps, both, 5 * HOUR).state).toBe("done");
  expect(classify(steps, step(done), 5 * HOUR)).toMatchObject({ state: "stuck", stuck: { step: { kind: "bill" } } });
  expect(classify(steps, new Map([["pay", { ...step(done).get("ship")!, kind: "pay" }]]), 5 * HOUR)).toMatchObject({ state: "stuck", stuck: { step: { kind: "ship" } } });
});

test("an alert reads its whole window as one value, and a rate waits for enough failures", () => {
  const rate = { source: "task-failure-rate", minFailures: 5 } as const;
  expect(compile(rate, "window").sql).not.toContain("GROUP BY");
  expect(compile(rate, "window").params.minFailures).toBe(5);
  expect(compile(rate, "buckets").sql).toContain("GROUP BY t ORDER BY t");
  expect(compile({ source: "request-error-rate" }, "window").params.minFailures).toBe(1);
});

const side = (requests: number, failed: number, ...routes: [string, number, number][]) => ({ requests, failed, routes: routes.map(([route, n, p95]) => ({ route, requests: n, p95 })) });

test("a release is judged route by route, not on which pages people opened", () => {
  expect(releaseVerdict(side(400, 0, ["GET /a", 300, 40]), side(500, 0, ["GET /a", 200, 42], ["GET /report", 200, 900]), 0).verdict).toBe("clean");
  expect(releaseVerdict(side(400, 0, ["GET /a", 300, 40]), side(400, 0, ["GET /a", 300, 90]), 0).verdict).toBe("clean");
  expect(releaseVerdict(side(400, 0, ["GET /a", 300, 300]), side(400, 0, ["GET /a", 300, 700]), 0)).toEqual({ verdict: "regression", slower: [{ route: "GET /a", before: 300, after: 700 }] });
});

test("a release needs several server errors, and enough requests on both sides", () => {
  expect(releaseVerdict(side(100, 0), side(100, 1), 0).verdict).toBe("clean");
  expect(releaseVerdict(side(100, 0), side(100, 5), 0).verdict).toBe("regression");
  expect(releaseVerdict(side(100, 0), side(8, 5), 0).verdict).toBe("unknown");
  expect(releaseVerdict(side(100, 0), side(100, 0), 2).verdict).toBe("changed");
});

test("an error seen in staging first still shows in production, and a rebuild keeps it one issue", () => {
  const thrown = (environment: string, chunk: string) => span({ TraceId: `${environment}${chunk}`, ParentSpanId: "", SpanKind: "Server", Environment: environment, EventsAttributes: [{ "exception.type": "ShipmentError", "exception.message": "no label", "exception.stacktrace": `ShipmentError: no label\n    at ship (/app/dist/${chunk}.js:12:9)` }] });
  db.query("DELETE FROM issues").run();
  noteIssues([thrown("STG", "orders-a1b2c3d4")], "span");
  noteIssues([thrown("PRD", "orders-a1b2c3d4"), thrown("PRD", "orders-e5f6a7b8")], "span");
  expect(db.query("SELECT environment, events, priority FROM issues ORDER BY environment").all()).toEqual([
    { environment: "PRD", events: 2, priority: "high" },
    { environment: "STG", events: 1, priority: "medium" },
  ]);
});

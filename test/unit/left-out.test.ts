import { describe, expect, test } from "bun:test";
import { type LeaveOut, leavingWith, problemOf } from "../../server/lib/left-out.ts";

const request = (route: string, more: Record<string, string> = {}, TraceId = "a1") => ({ TraceId, Body: `GET ${route}`, SeverityText: "info", LogAttributes: { method: "GET", "route.pattern": route, status: "200", ...more } });
const line = (Body: string, SeverityText = "info") => ({ TraceId: "", EventId: Body, Body, SeverityText, LogAttributes: {} as Record<string, string> });
const span = (SpanName: string, StatusCode = "Ok", TraceId = "a1") => ({ TraceId, SpanName, StatusCode, SpanAttributes: {} });
const none = (kind: LeaveOut["kind"], name: string, keep = 0): LeaveOut => ({ kind, name, keep });

describe("events a project does not keep", () => {
  test("go by their kind and their name, where * stands for any text", () => {
    const leaves = leavingWith([none("request", "/health"), none("line", "Cache hit *"), none("span", "redis.*"), none("metric", "nodejs.gc.*")]);
    expect(leaves(request("/health"))).toBe("request:/health");
    expect(leaves(request("/healthy"))).toBeNull();
    expect(leaves(line("Cache hit for cart 12"))).toBe("line:Cache hit *");
    expect(leaves(line("/health"))).toBeNull();
    expect(leaves(span("redis.GET"))).toBe("span:redis.*");
    expect(leaves(span("redisGET"))).toBeNull();
    expect(leaves({ MetricName: "nodejs.gc.duration" })).toBe("metric:nodejs.gc.*");
    expect(leavingWith([none("request", "get /health")])(request("/health"))).toBe("request:get /health");
    expect(leavingWith([none("request", "/a/*")])({ LogAttributes: { method: "GET", path: "/a/b?c=1" } })).toBe("request:/a/*");
  });

  test("what failed stays, whatever the rule", () => {
    const leaves = leavingWith([none("request", "/health"), none("line", "*queue*"), none("span", "redis*")]);
    expect(leaves(request("/health", { status: "503" }))).toBeNull();
    expect(leaves(request("/health", { outcome: "failed" }))).toBeNull();
    expect(leaves(request("/health", { "vigie.fingerprint": "f" }))).toBeNull();
    expect(leaves(line("The queue is full", "error"))).toBeNull();
    expect(leaves(line("The queue is long", "warn"))).toBe("line:*queue*");
    expect(leaves(span("redis.GET", "Error"))).toBeNull();
  });

  test("a job is never left out: a run whose end is missing looks stuck", () => {
    expect(leavingWith([none("line", "*job*")])({ Body: "job done", LogAttributes: { "task.kind": "mail", outcome: "succeeded" } })).toBeNull();
    // Its start is a line, and some apps say its facts on a span.
    expect(leavingWith([none("line", "Starting *")])({ Body: "Starting mail", LogAttributes: { operation: "task.mail", "task.id": "t1" } })).toBeNull();
    expect(leavingWith([none("span", "*mail")])({ SpanName: "task mail", SpanAttributes: { "task.id": "t1" } })).toBeNull();
    expect(leavingWith([none("span", "POST *")])({ SpanName: "POST /run", SpanAttributes: {}, EventsName: ["task.recorded"] })).toBeNull();
  });

  test("a part stays, and all of one trace with it", () => {
    const leaves = leavingWith([none("request", "/v1/*", 10), none("span", "*", 10)]);
    const traces = Array.from({ length: 10_000 }, (_, i) => i.toString(16).padStart(32, "0"));
    const kept = traces.filter((trace) => leaves(request("/v1/cart", {}, trace)) === null);
    expect(kept.length).toBeGreaterThan(900);
    expect(kept.length).toBeLessThan(1_100);
    expect(traces.filter((trace) => leaves(span("db.query", "Ok", trace)) === null)).toEqual(kept);
  });

  test("of two rules that match, the one that keeps least decides, whichever came first", () => {
    const [half, noneOfIt] = [none("request", "/v1/*", 50), none("request", "/v1/health")];
    for (const rules of [[half, noneOfIt], [noneOfIt, half]]) {
      const leaves = leavingWith(rules);
      const traces = Array.from({ length: 200 }, (_, i) => i.toString(16).padStart(32, "0"));
      expect(new Set(traces.map((trace) => leaves(request("/v1/health", {}, trace))))).toEqual(new Set(["request:/v1/health"]));
      expect(new Set(traces.map((trace) => leaves(request("/v1/cart", {}, trace))))).toEqual(new Set([null, "request:/v1/*"]));
    }
  });

  test("a rule that would take everything, or that is there already, says why it is not", () => {
    expect(problemOf(none("line", " "))).toBe("Fill this in");
    expect(problemOf(none("line", "**"))).toBe("This would leave out everything");
    expect(problemOf(none("metric", "http.*", 10))).toStartWith("A metric is kept whole");
    expect(problemOf(none("request", "/health", 1), [none("request", "/health")])).toBe("This is in the list already");
    expect(problemOf(none("request", "/health"))).toBeNull();
  });
});

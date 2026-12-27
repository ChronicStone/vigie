import { describe, expect, test } from "bun:test";
import { liveFilter, type Arriving } from "../../server/api/log-match.ts";
import { patternOf } from "../../server/api/log-pattern.ts";
import { logFilter, parseSearch } from "../../server/api/logs.ts";
import { scopeOf } from "../../server/api/http.ts";

const line = (body: string, more: Partial<Parameters<typeof patternOf>[0]> = {}) => patternOf({ body, template: "", kind: "log", level: "info", ...more });

describe("the shape of a line", () => {
  test("numbers, times, ids, e-mails and payloads give their place to a word", () => {
    expect(line("Starting parcelo.ship, attempt 3")).toBe("Starting parcelo.ship, attempt <n>");
    expect(line("task receipts.email ok in 316ms")).toBe("task receipts.email ok in <ms>");
    expect(line("answered 429, retry in 30 s")).toBe("answered <n>, retry in <s>");
    expect(line('Webhook received {"amount":12,"to":{"id":1}}')).toBe("Webhook received <json>");
    expect(line("ch_3PqLm0Aa19 paid by ada@shop.example")).toBe("<id> paid by <email>");
    expect(line("run 0198f3c2-7d3e-7a51-9c1c-6f1a2b3c4d5e taken")).toBe("run <id> taken");
  });
  test("a job is one shape, whether its line says task as in version 1 or job", () => {
    expect(line("task receipts.email ok in 316ms", { kind: "task" })).toBe("job receipts.email ok in <ms>");
    expect(line("job receipts.email ok in 316ms", { kind: "task" })).toBe("job receipts.email ok in <ms>");
  });
  test("a version in a path and a name with a digit stay whole", () => {
    expect(line("worker-2x read /v1/orders")).toBe("worker-2x read /v1/orders");
  });
  test("calls that went well are one shape, a refused one keeps its route and status", () => {
    expect(line("GET /v1/cart 200 in 22ms", { kind: "request" })).toBe("<method> <path> <status> in <ms>");
    expect(line("GET /v1/cart 401 in 4ms", { kind: "request", level: "warn" })).toBe("GET /v1/cart 401 in <ms>");
  });
  test("the template the app sent wins", () => {
    expect(line("Order 12 paid", { template: "Order {order} paid" })).toBe("Order {order} paid");
  });
});

const row = (more: Partial<Arriving> = {}): Arriving => ({ TraceId: "t1", ServiceName: "shop-api", ServiceVersion: "8d1e07", InstanceId: "host-1", SeverityText: "info", Body: "GET /v1/cart 200 in 22ms", ...more });
const seen = (q: string, a: Record<string, string> = {}, more: Partial<Arriving> = {}, rest = {}) => liveFilter({ q, level: "", services: "", pattern: "", ...rest })(row(more), a);

describe("lines that arrive while you look", () => {
  test("follow the words of the search", () => {
    const call = { method: "GET", "route.pattern": "/v1/cart", status: "200", durationMs: "22", "user.id": "u1" };
    expect(seen("route:/v1/cart status>=200 duration<50 kind:request", call)).toBe(true);
    expect(seen("status>=500", call)).toBe(false);
    expect(seen("trace:t1 version:8d1e07 service:shop-api", call)).toBe(true);
    expect(seen("user.id:*", call)).toBe(true);
    expect(seen("apiKey.id:*", call)).toBe(false);
    expect(seen("CART", call)).toBe(true);
    expect(seen("u1", call)).toBe(true);
    expect(seen("nothing", call)).toBe(false);
  });
  test("a job by either word, whichever its line has", () => {
    const job = { "task.kind": "receipts.email", outcome: "ok" };
    const [old, today, silent] = ["task receipts.email ok in 316ms", "job receipts.email ok in 316ms", ""].map((Body) => ({ Body }));
    for (const more of [old, today, silent])
      for (const word of ["task", "job"]) {
        expect(seen(`${word} receipts.email`, job, more)).toBe(true);
        expect(seen(`message~"${word} receipts"`, job, more)).toBe(true);
        expect(seen(`message^"${word} receipts.email ok"`, job, more)).toBe(true);
        expect(seen(`message!~"${word} receipts"`, job, more)).toBe(false);
        expect(seen(`${word} parcels.book`, job, more)).toBe(false);
      }
    for (const word of ["task", "job"]) expect(seen("", job, old, { pattern: `${word} receipts.email ok in <ms>` })).toBe(true);
    expect(seen("task receipts", {}, { Body: "job receipts are late" })).toBe(false);
  });
  test("and what is ticked", () => {
    const failed = { "task.kind": "receipts.email", outcome: "failed" };
    expect(seen("", failed, {}, { level: "error" })).toBe(true);
    expect(seen("", {}, {}, { level: "error,warn" })).toBe(false);
    expect(seen("", {}, { SeverityText: "fatal" }, { level: "error" })).toBe(true);
    expect(seen("", {}, {}, { services: "shop-web" })).toBe(false);
    expect(seen("", { method: "GET" }, {}, { pattern: "<method> <path> <status> in <ms>" })).toBe(true);
  });
});

describe("what the store is asked", () => {
  const scope = scopeOf({ env: "PRD", from: 0, to: 3_600_000 });
  test("a list ignores its own ticks, under each of its names", () => {
    expect(logFilter({ env: "PRD", from: 0, to: 1, q: "route.pattern:/v1/cart status:500" }, scope, "route").sql).not.toContain("Route");
    expect(logFilter({ env: "PRD", from: 0, to: 1, level: "error,warn" }, scope).params.level).toEqual(["error", "fatal", "warn"]);
  });
  test("a star asks for any value", () => {
    expect(parseSearch("apiKey.id:*").filters).toEqual([{ field: "apiKey.id", op: "exists", values: [] }]);
  });
});

import { expect, test } from "bun:test";
import type { AlertRule } from "../../sdk/v1.ts";
import { type QueryJson } from "../../sdk/json/index.ts";
import { localAccess, personAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { redactValue } from "../../server/lib/redact.ts";
import { checkConsoleSql } from "../../server/api/metrics.ts";
import { parseSearch, filterSql } from "../../server/api/logs.ts";

test("redaction: secrets by name, ids stay readable", () => {
  expect(redactValue("authorization", "Bearer abc")).toBe("[REDACTED]");
  expect(redactValue("session_token", "abc123")).toBe("[REDACTED]");
  expect(redactValue("api_key", "abc123")).toBe("[REDACTED]");
  expect(redactValue("apiKey.id", "key_8f21")).toBe("key_8f21");
  expect(redactValue("token.id", "tok_1")).toBe("tok_1");
});

test("redaction: secrets inside values", () => {
  expect(redactValue("message", "mail camille@example.com now")).toBe("mail c***@example.com now");
  expect(redactValue("path", "/reset-password/abcdef123")).toBe("/reset-password/[REDACTED]");
  expect(redactValue("route", "/reset-password/:token")).toBe("/reset-password/:token");
  expect(redactValue("note", "card 4242 4242 4242 4242")).toBe("card [CARD]");
});

test("redaction: credentials written in a log line", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.c2lnbmF0dXJlLXZhbHVl";
  const cases: [string, string][] = [
    ["call with Bearer abcdef123456", "call with Bearer [REDACTED]"],
    [`got ${jwt} back`, "got [REDACTED] back"],
    ["aws AKIAABCDEFGHIJKLMNOP used", "aws [REDACTED] used"],
    ["connect postgres://app:hunter2@db:5432/app", "connect postgres://app:[REDACTED]@db:5432/app"],
    ["login password=hunter2 user=lea", "login password=[REDACTED] user=lea"],
    ['body {"api_key":"k-123456","id":7}', 'body {"api_key":"[REDACTED]","id":7}'],
  ];
  for (const [text, expected] of cases) expect(redactValue("body", text)).toBe(expected);
  for (const text of ["order 1234567890123 shipped", "password reset sent to 3 people", "token: missing", "http://localhost:3000/orders", "GET /orders?page=2 took 12 ms"]) expect(redactValue("body", text)).toBe(text);
});

test("redaction: long hostile text stays fast", () => {
  const started = performance.now();
  for (const text of ["eyJ-".repeat(100_000), "a_".repeat(200_000), "a:".repeat(200_000), "1 ".repeat(200_000), "http://".repeat(50_000)]) redactValue("body", text);
  expect(performance.now() - started).toBeLessThan(1500);
});

test("console: only one SELECT, only known tables", () => {
  expect(checkConsoleSql("SELECT 1 FROM logs")).toBe("SELECT 1 FROM logs");
  expect(checkConsoleSql("WITH x AS (SELECT 1 FROM spans) SELECT * FROM x;")).toContain("WITH x");
  for (const sql of ["DROP TABLE logs", "SELECT 1; DROP TABLE logs", "SELECT * FROM system.users", "SELECT * FROM users", "SELECT * FROM url('http://x', CSV)", "SELECT * FROM logs JOIN tokens ON 1", "INSERT INTO logs VALUES (1)", "SELECT 1 FROM logs, tokens", 'SELECT 1 FROM logs AS l, "system".query_log', "SELECT 1 FROM logs, merge('vigie', '.*')", "SELECT ', tokens AS (' FROM tokens", "SELECT 1 FROM logs AS l FINAL SAMPLE 1 OFFSET 0, tokens"]) {
    expect(() => checkConsoleSql(sql), sql).toThrow();
  }
});

test("alerts: typed SQL obeys the console's limits, in preview and on save", async () => {
  const { alertPreview, createAlert } = await import("../../server/api/reliability.ts");
  const actor = { id: "t", name: "Test", through: "mcp", access: localAccess() } as const;
  for (const sql of ["DROP TABLE logs", "SELECT * FROM system.users", "SELECT * FROM url('http://x', CSV)"]) {
    const rule = { when: { source: "sql", sql }, window: "5m", above: 0 } as const;
    await expect(alertPreview({ env: "PRD", from: 0, to: 1, rule }, actor), sql).rejects.toThrow();
    expect(() => createAlert({ name: "x", family: "Custom", rule }, actor), sql).toThrow();
  }
});

test("alerts: a question holds no SQL, and names only what its author may see", async () => {
  const { alertPreview, createAlert } = await import("../../server/api/reliability.ts");
  const { alertTrial } = await import("../../server/api/alerts.ts");
  const who = (permissions: ProjectPermission[]) => ({ id: "t", name: "Test", through: "app", access: personAccess({ userId: "t" }, [{ project: "default", environments: null, permissions: new Set(permissions) }]) }) as const;
  const rule = (...where: Extract<QueryJson, { measure: unknown }>["where"] & {}): AlertRule => ({ when: { source: "question", ask: { from: "logs", measure: "count", where } }, window: "5m", above: 0 });
  const viewer = who(["telemetry:read", "alerts:write"]);
  const support = who(["telemetry:read", "alerts:write", "personal-data:read"]);
  const typed = rule({ $sql: { texts: ["throwIf(UserId != '', UserId)"], holes: [] } });
  const about = rule({ user: "ada" });
  for (const [refused, by, why] of [[typed, viewer, "SQL"], [typed, support, "SQL"], [about, viewer, "says who someone is"]] as const) {
    await expect(alertPreview({ env: "PRD", from: 0, to: 1, rule: refused }, by)).rejects.toThrow(why);
    await expect(alertTrial({ rule: refused }, by)).rejects.toThrow(why);
    expect(() => createAlert({ name: "x", family: "Custom", rule: refused }, by)).toThrow(why);
  }
  for (const when of [{ source: "budget", ask: { from: "logs", measure: "count", where: [{ user: "ada" }] }, keep: 99 }, { source: "late", runs: { from: "logs", where: [{ user: "ada" }] }, clock: { every: "1h" } }] satisfies AlertRule["when"][]) expect(() => createAlert({ name: "x", family: "Custom", rule: { when, window: "5m", above: 0 } }, viewer)).toThrow("says who someone is");
  expect(createAlert({ name: "Lines of one person", family: "Custom", rule: about }, support).id).toBe("lines-of-one-person");
});

test("search bar: fields become filters, the rest is text", () => {
  const parsed = parseSearch('status>=500 path^/v1 user.id:abc "two words" boom');
  expect(parsed.filters).toEqual([
    { field: "status", op: "gte", values: ["500"] },
    { field: "path", op: "starts", values: ["/v1"] },
    { field: "user.id", op: "is", values: ["abc"] },
  ]);
  expect(parsed.text).toBe("two words boom");
});

test("filters: values travel as parameters, a bad field name is refused", () => {
  const params: Record<string, unknown> = {};
  const [sql] = filterSql([{ field: "reason", op: "is", values: ["x'; DROP TABLE logs; --"] }], params);
  expect(sql).not.toContain("DROP");
  expect(params.f0).toEqual(["x'; DROP TABLE logs; --"]);
  expect(() => filterSql([{ field: "a'] OR 1=1 --", op: "is", values: ["x"] }], {})).toThrow();
});

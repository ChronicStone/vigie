/** Events a project chose not to keep: what is stored, what the preview promised, and the count that says so for good. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { type Actor } from "../../server/api/http.ts";
import { addLeaveOut, leaveOutPreview, leftOut, removeLeaveOut } from "../../server/api/left-out.ts";
import { config } from "../../server/config.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll, learnWhoSendsLines, makeLines } from "../../server/ingest/pipeline.ts";
import { leftOutNow } from "../../server/mcp/left-out.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { forgetLeftOut, writeLeftOut } from "../../server/state/left-out.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const ada: Actor = { ...owner, id: "ada", through: "app" };
const env = "PRD";
const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
const resource = { attributes: kv({ "service.name": "shop" }) };
const at = () => `${Date.now() - 1_000}000000`;
let trace = 1;
const next = () => (trace++).toString(16).padStart(32, "0");
const request = (route: string, status = "200") => ({ timeUnixNano: at(), traceId: next(), severityText: status === "200" ? "INFO" : "ERROR", body: { stringValue: `GET ${route}` }, attributes: kv({ method: "GET", "route.pattern": route, status, ...(status === "200" ? {} : { "error.name": "Down", "error.message": "The database is away" }) }) });
const line = (text: string) => ({ timeUnixNano: at(), severityText: "INFO", body: { stringValue: text }, attributes: [] });
const span = (name: string, attributes: Record<string, string> = {}) => ({ traceId: next(), spanId: next().slice(16), name, kind: 2, startTimeUnixNano: at(), endTimeUnixNano: `${Date.now()}000000`, attributes: kv(attributes) });
const metric = (name: string) => ({ name, gauge: { dataPoints: [{ timeUnixNano: at(), asDouble: 1 }] } });
const origin = { ...HERE, environment: env };
const logs = (...logRecords: unknown[]) => accept("logs", { resourceLogs: [{ resource, scopeLogs: [{ logRecords }] }] }, origin);
const spans = (...all: unknown[]) => accept("traces", { resourceSpans: [{ resource, scopeSpans: [{ spans: all }] }] }, origin);
const metrics = (...all: unknown[]) => accept("metrics", { resourceMetrics: [{ resource, scopeMetrics: [{ metrics: all }] }] }, origin);
const stored = (column: string, table: string) => query<{ name: string; n: number }>(`SELECT ${column} AS name, count() AS n FROM ${table} GROUP BY name ORDER BY name`).then((rows) => Object.fromEntries(rows.map(({ name, n }) => [name, Number(n)])));
const here = <T>(run: () => T) => forVigie(run);

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
}, 60_000);
beforeEach(async () => {
  db.exec("DELETE FROM settings WHERE key LIKE 'leave-out%'");
  forgetLeftOut();
  if (CH) for (const table of ["logs", "spans", "metrics_gauge"]) await exec(`TRUNCATE TABLE ${table}`);
});
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("leaving events out", () => {
  test("the preview says what goes and what stays, stores nothing, and the rule then does just that", async () => {
    const send = () => logs(...Array.from({ length: 20 }, () => request("/health")), request("/health", "503"), ...Array.from({ length: 5 }, () => request("/v1/cart")), line("Cache hit"));
    send();
    await flushAll();
    const rule = { kind: "request", name: "/health", keep: 0 } as const;
    expect(await here(() => leaveOutPreview({ env, rule }))).toEqual({ problem: null, all: 26, goes: 20, failed: 1, under: 0, names: [{ name: "GET /health", n: 20 }] });
    expect((await here(() => leaveOutPreview({ env, rule: { ...rule, keep: 10 } }))).goes).toBe(18);
    expect(here(() => leftOut())).toEqual({ rules: [], total: 0, since: null });
    here(() => addLeaveOut(rule, ada));
    await exec("TRUNCATE TABLE logs");
    send();
    await flushAll();
    expect(await stored("Body", "logs")).toEqual({ "Cache hit": 1, "GET /health": 1, "GET /v1/cart": 5 });
    expect(here(() => leftOut())).toMatchObject({ total: 20, rules: [{ id: "request:/health", keep: 0, n: 20 }] });
  });

  test("with rules that overlap, the strictest decides and each preview keeps its word", async () => {
    const [half, noneOfIt] = [{ kind: "request", name: "/v1/*", keep: 50 }, { kind: "request", name: "/v1/health", keep: 0 }] as const;
    const send = () => logs(...Array.from({ length: 200 }, () => request("/v1/health")), ...Array.from({ length: 10 }, () => request("/v1/cart")));
    for (const [first, second, says] of [[half, noneOfIt, { goes: 200, under: 0 }], [noneOfIt, half, { goes: 5, under: 200, names: [{ name: "GET /v1/cart", n: 5 }] }]] as const) {
      db.exec("DELETE FROM settings WHERE key LIKE 'leave-out%'");
      forgetLeftOut();
      await exec("TRUNCATE TABLE logs");
      send();
      await flushAll();
      here(() => addLeaveOut(first, ada));
      expect(await here(() => leaveOutPreview({ env, rule: second }))).toMatchObject(says);
      here(() => addLeaveOut(second, ada));
      await exec("TRUNCATE TABLE logs");
      send();
      await flushAll();
      expect((await stored("Route", "logs"))["/v1/health"]).toBeUndefined();
      expect(here(() => leftOut()).rules.find(({ name }) => name === "/v1/health")!.n).toBe(200);
    }
  });

  test("a name with a backslash, as PHP has them, can be tried and goes", async () => {
    const rule = { kind: "line", name: "App\\Jobs\\notify*", keep: 0 } as const;
    const send = () => logs(line("App\\Jobs\\notify ran"), line("Signed in"));
    send();
    await flushAll();
    expect(await here(() => leaveOutPreview({ env, rule }))).toMatchObject({ goes: 1, names: [{ name: "App\\Jobs\\notify ran", n: 1 }] });
    here(() => addLeaveOut(rule, ada));
    await exec("TRUNCATE TABLE logs");
    send();
    await flushAll();
    expect(await stored("Body", "logs")).toEqual({ "Signed in": 1 });
  });

  test("each way an app says that something failed stays, and the preview says as many", async () => {
    const x = (name: string, more: object = {}, facts: Record<string, string> = {}) => ({ ...line(`x ${name}`), attributes: kv(facts), ...more });
    const call = (name: string, facts: Record<string, string> = {}, more: object = {}) => ({ ...span(`x ${name}`, facts), kind: 3, ...more });
    const thrown = { events: [{ name: "exception", timeUnixNano: at(), attributes: kv({ "exception.type": "Down", "exception.message": "away" }) }] };
    const send = () => {
      logs(x("fine"), x("warning", { severityText: "WARN", severityNumber: 13 }), x("error", { severityText: "ERROR" }), x("by its number", { severityText: undefined, severityNumber: 17 }), x("critical of Python", { severityText: "CRITICAL", severityNumber: 21 }), x("critical, in a word", { severityText: "CRITICAL" }), x("thrown", {}, { "exception.type": "Down", "exception.message": "away" }), x("named", {}, { "error.name": "Down" }));
      spans(call("fine"), call("fine too", { "http.response.status_code": "204" }), call("told by its status", {}, { status: { code: 2 } }), call("told by what it threw", {}, thrown), call("answered 500", { "http.response.status_code": "500" }), call("answered 503, old name", { "http.status_code": "503" }), call("refused", { "http.response.status_code": "404" }), { ...call("asked for what is not there", { "http.response.status_code": "404" }), kind: 2 });
    };
    send();
    await flushAll();
    const of = (kind: "line" | "span") => ({ kind, name: "x *", keep: 0 }) as const;
    for (const kind of ["line", "span"] as const) expect(await here(() => leaveOutPreview({ env, rule: of(kind) }))).toMatchObject(kind === "line" ? { goes: 2, failed: 6 } : { goes: 3, failed: 5 });
    here(() => { addLeaveOut(of("line"), ada); addLeaveOut(of("span"), ada); });
    for (const table of ["logs", "spans"]) await exec(`TRUNCATE TABLE ${table}`);
    send();
    await flushAll();
    expect(Object.keys(await stored("Body", "logs"))).toEqual(["x by its number", "x critical of Python", "x critical, in a word", "x error", "x named", "x thrown"]);
    expect(Object.keys(await stored("SpanName", "spans"))).toEqual(["x answered 500", "x answered 503, old name", "x refused", "x told by its status", "x told by what it threw"]);
  });

  test("lines, spans and metrics too", async () => {
    here(() => { addLeaveOut({ kind: "line", name: "Cache *", keep: 0 }, ada); addLeaveOut({ kind: "span", name: "redis.*", keep: 0 }, ada); addLeaveOut({ kind: "metric", name: "nodejs.gc*", keep: 0 }, ada); });
    logs(line("Cache hit"), line("Signed in"));
    spans(span("redis.GET"), span("db.query"));
    metrics(metric("nodejs.gc.time"), metric("orders.waiting"));
    await flushAll();
    expect([await stored("Body", "logs"), await stored("SpanName", "spans"), await stored("MetricName", "metrics_gauge")]).toEqual([{ "Signed in": 1 }, { "db.query": 1 }, { "orders.waiting": 1 }]);
    expect(here(() => leftOut()).total).toBe(3);
  });

  test("a request that was left out does not come back as a line made from its span", async () => {
    here(() => addLeaveOut({ kind: "request", name: "/health", keep: 0 }, ada));
    await learnWhoSendsLines(true);
    const asked = (route: string) => span(`GET ${route}`, { "http.request.method": "GET", "http.route": route, "http.response.status_code": "200" });
    spans(asked("/health"), asked("/v1/cart"));
    makeLines(Date.now() + 3_600_000, true);
    await flushAll();
    expect(await stored("Route", "logs")).toEqual({ "/v1/cart": 1 });
    expect(await stored("SpanName", "spans")).toEqual({ "GET /health": 1, "GET /v1/cart": 1 });
  });

  test("the count outlives a restart and the rule itself", async () => {
    here(() => addLeaveOut({ kind: "line", name: "Cache hit", keep: 0 }, ada));
    logs(line("Cache hit"), line("Cache hit"));
    writeLeftOut();
    forgetLeftOut();
    expect(here(() => leftOutNow())).toEqual(['This project does not keep log lines "Cache hit": 2 events left out so far. Failures are kept, so their share is higher than it was.']);
    expect(here(() => leftOut())).toMatchObject({ total: 2, rules: [{ n: 2 }] });
    expect(here(() => removeLeaveOut({ id: "line:Cache hit" }, ada))).toMatchObject({ total: 2, rules: [] });
    logs(line("Cache hit"));
    await flushAll();
    expect(await stored("Body", "logs")).toEqual({ "Cache hit": 1 });
    expect(db.query<{ n: number }, []>("SELECT count(*) AS n FROM audit_event WHERE action IN ('Left out some events', 'Keeps events again')").get()!.n).toBeGreaterThanOrEqual(2);
  });
});

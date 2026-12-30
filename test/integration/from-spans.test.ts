import { Database } from "bun:sqlite";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { type AlertRule } from "../../sdk/v1.ts";

/**
 * OpenTelemetry without any code sends the span of each request and no line for it. The same traffic, from three apps: one
 * that sends spans, one that sends lines, and one that sends both, as the packages of Vigie do. Each has an environment.
 */
const CH = process.env.CLICKHOUSE_URL;
Object.assign(process.env, { VIGIE_ENVS: "PRD,STG,DEV" });
const load = async () => ({
  ...(await import("../../server/access/reading.ts")), ...(await import("../../server/alerts.ts")), ...(await import("../../server/api/home.ts")), ...(await import("../../server/api/map.ts")), ...(await import("../../server/api/queues.ts")), ...(await import("../../server/api/routes.ts")),
  ...(await import("../../server/api/runs.ts")), ...(await import("../../server/api/services.ts")), ...(await import("../../server/api/trace-list.ts")), ...(await import("../../server/api/trace-page.ts")),
  ...(await import("../../server/ingest/from-spans.ts")), ...(await import("../../server/ingest/pipeline.ts")), ...(await import("../../server/lib/clickhouse.ts")), ...(await import("../../server/schema.ts")), ...(await import("../../server/state/db.ts")), startAccounts: (await import("../support/new-server.ts")).startAccounts,
});
let v: Awaited<ReturnType<typeof load>>;

const now = Date.now();
type Call = { method: string; path: string; route?: string; status: number; took: number; user?: string; error?: string; job?: string };
const calls: Call[] = [
  ...Array.from({ length: 12 }, (_, i) => ({ method: "GET", path: `/orders/${7780 + i}`, route: "/orders/:id", status: 200, took: 20 + i, user: `user_${i % 3}` })),
  ...Array.from({ length: 4 }, (_, i) => ({ method: "POST", path: "/orders", route: "/orders", status: i ? 201 : 500, took: 90, ...(i ? {} : { error: "The price of a line is missing" }) })),
  { method: "GET", path: "/account", route: "/account", status: 401, took: 3 },
  ...Array.from({ length: 3 }, (_, i) => ({ method: "GET", path: `/wp-admin/${i}`, status: 404, took: 2 })),
];
const jobs: Call[] = Array.from({ length: 5 }, (_, i) => ({ method: "", path: "", job: "receipts", status: i ? 200 : 500, took: 40, ...(i ? {} : { error: "No printer" }) }));
const stackOf = ({ job }: Call) => `Error: x\n    at ${job ? "print (/app/src/receipts.ts:4:1)" : "total (/app/src/orders.ts:12:9)"}`;

const kv = (fields: Record<string, string | number | undefined>) => Object.entries(fields).filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => ({ key, value: { stringValue: String(value) } }));
const nano = (ms: number) => `${Math.round(ms * 1000)}000`;
const id = (n: number, size: number, app: string) => `${app.charCodeAt(0).toString(16)}${n.toString(16).padStart(size - 2, "0")}`;
const began = (n: number) => now - 120_000 + n * 1000;
/** "shop@2" is the second version of the shop. */
const resource = (app: string) => ({ attributes: kv({ "service.name": app.split("@")[0], "service.version": app.split("@")[1] }) });

/** What auto-instrumentation sends, in the names of today or those of before 2024. */
function spansOf(app: string, all = [...calls, ...jobs], from = 0, old = false) {
  const spans = all.map((call, i) => {
    const n = from + i;
    const what = call.job
      ? { "messaging.system": "rabbitmq", "messaging.destination.name": call.job, "messaging.operation.type": "process", "messaging.message.id": `m-${n}` }
      : old
        ? { "http.method": call.method, "http.target": `${call.path}?page=2`, "http.route": call.route, "http.status_code": call.status, "enduser.id": call.user }
        : { "http.request.method": call.method, "url.path": call.path, "http.route": call.route, "http.response.status_code": call.status, "user.id": call.user };
    return {
      traceId: id(n, 32, app), spanId: id(n, 16, app), name: call.job ? `process ${call.job}` : `${call.method}${call.route ? ` ${call.route}` : ""}`, kind: call.job ? 5 : 2, startTimeUnixNano: nano(began(n)), endTimeUnixNano: nano(began(n) + call.took), attributes: kv(what),
      ...(call.error && { status: { code: 2 }, events: [{ name: "exception", timeUnixNano: nano(began(n)), attributes: kv({ "exception.type": "Error", "exception.message": call.error, "exception.stacktrace": stackOf(call) }) }] }),
    };
  });
  return { resourceSpans: [{ resource: resource(app), scopeSpans: [{ spans }] }] };
}
/** What an app sends that has a line for each request, as the docs show it. */
function linesOf(app: string, { all = [...calls, ...jobs], from = 0, traced = true } = {}) {
  const logRecords = all.map((call, i) => {
    const n = from + i;
    const outcome = call.status >= 500 ? "failed" : call.status === 401 ? "denied" : call.status >= 400 ? "failed" : "succeeded";
    const error = call.error ? { "error.name": "Error", "error.message": call.error, "error.stack": stackOf(call) } : {};
    const what = call.job ? { "task.kind": call.job, "task.id": `m-${n}` } : { method: call.method, path: call.path, "route.pattern": call.route, status: call.status, "user.id": call.user };
    return { timeUnixNano: nano(began(n) + call.took), severityText: call.status >= 500 ? "ERROR" : "INFO", body: { stringValue: "done" }, ...(traced && { traceId: id(n, 32, app), spanId: id(n, 16, app) }), attributes: kv({ ...what, ...error, outcome, durationMs: call.took }) };
  });
  return { resourceLogs: [{ resource: resource(app), scopeLogs: [{ logRecords }] }] };
}

const origin = (environment: string) => ({ project: { id: "default", dataKey: "" }, environment });
const spans = (env: string, app: string, ...rest: [Call[]?, number?, boolean?]) => v.accept("traces", spansOf(app, ...rest), origin(env));
const lines = (env: string, app: string, how?: Parameters<typeof linesOf>[1]) => v.accept("logs", linesOf(app, how), origin(env));
/** As if this many seconds had passed since the last thing arrived. */
const after = (seconds: number) => v.makeLines(Date.now() + seconds * 1000);

const count = (env: string) => v.forVigie(async () => {
  const [minutes] = await v.query<{ n: number }>("SELECT sum(Requests) AS n FROM req_1m WHERE Environment = {env:String}", { params: { env } });
  const [rows] = await v.query<{ n: number }>("SELECT count() AS n FROM logs WHERE Environment = {env:String} AND Kind = 'request'", { params: { env } });
  const [runs] = await v.query<{ n: number }>("SELECT sum(Attempts) AS n FROM task_1m WHERE Environment = {env:String}", { params: { env } });
  const [tasks] = await v.query<{ n: number }>("SELECT count() AS n FROM logs WHERE Environment = {env:String} AND Kind = 'task'", { params: { env } });
  return { minutes: Number(minutes!.n), rows: Number(rows!.n), runs: Number(runs!.n), tasks: Number(tasks!.n) };
});
const EACH_ONCE = { minutes: calls.length, rows: calls.length, runs: jobs.length, tasks: jobs.length };

beforeAll(async () => {
  if (!CH) return;
  v = await load();
  await v.startAccounts();
  await v.migrate();
}, 60_000);
beforeEach(async () => {
  if (!CH) return;
  v.db.exec("DELETE FROM settings WHERE key = 'who sends lines'");
  await v.learnWhoSendsLines(true);
});
afterEach(async () => {
  if (!CH) return;
  await v.flushAll();
  for (const table of ["logs", "spans", "trace_index", "req_1m", "task_1m", "run_events", "query_1m", "edges_5m"]) await v.exec(`TRUNCATE TABLE IF EXISTS ${table}`);
  v.db.exec("DELETE FROM issues");
});

describe.skipIf(!CH)("requests and jobs of an app that sends only spans", () => {
  test("the same traffic gives the same figures, from spans, from lines and from both", async () => {
    spans("PRD", "spans");
    lines("STG", "lines");
    spans("DEV", "both");
    lines("DEV", "both");
    after(11);
    await v.flushAll();
    const seen = await Promise.all(["PRD", "STG", "DEV"].map((env) => v.forVigie(async () => {
      const input = { env, from: now - 600_000, to: now + 60_000 };
      const home = await v.homeFigures(input);
      const routes = await v.routeList(input);
      const board = (await v.serviceBoard(input)).services;
      const rule = { id: "x", name: "x", when: { source: "request-error-rate" }, above: 1, window: "30m" } as unknown as AlertRule;
      return {
        home: JSON.parse(JSON.stringify(home)),
        routes: routes.rows.map(({ id, calls, p95, failed }) => ({ id, calls, p95, failed })), refused: routes.refused, unknown: routes.unknown,
        services: board.map(({ work, perMinute, p95, series, fault }) => ({ work, perMinute, p95, series, fault })),
        alert: await v.evaluateRule(rule, env),
        counted: await count(env),
        issues: v.db.query<{ message: string; events: number; entry: string }, [string]>("SELECT message, events, entry FROM issues WHERE environment = ? ORDER BY message").all(env),
        runs: (await v.runList({ ...input, state: "done" })).rows.length,
      };
    })));
    expect(seen[0]).toEqual(seen[1]!);
    expect(seen[2]).toEqual(seen[1]!);
    expect(seen[0]!.counted).toEqual(EACH_ONCE);
    expect(seen[0]!.routes.map(({ id, calls }) => `${id} ${calls}`).toSorted()).toEqual(["GET /account 1", "GET /orders/:id 12", "POST /orders 4"]);
    // Three addresses that nobody serves are one thing, and no routes.
    expect(seen[0]).toMatchObject({ refused: 1, unknown: 3, runs: 4, alert: 5 });
    expect(seen[0]!.issues).toEqual([{ message: "No printer", events: 1, entry: "task receipts" }, { message: "The price of a line is missing", events: 1, entry: "POST /orders" }]);
  });
  test("it says who the customer was, and names the error, as a line does", async () => {
    spans("PRD", "old", calls, 0, true);
    after(11);
    await v.flushAll();
    const rows = await v.forVigie(() => v.query<Record<string, unknown>>("SELECT Method, Route, Status, UserId, Outcome, toString(SeverityText) AS level, Body, DurationMs, LogAttributes['path'] AS path, LogAttributes['error.message'] AS why FROM logs WHERE Environment = 'PRD' ORDER BY Timestamp, TraceId"));
    expect(rows).toHaveLength(calls.length);
    expect(rows[0]).toMatchObject({ Method: "GET", Route: "/orders/:id", Status: 200, UserId: "user_0", Outcome: "succeeded", level: "info", Body: "GET /orders/7780 200", path: "/orders/7780", DurationMs: 20 });
    expect(rows.find(({ Status }) => Status === 500)).toMatchObject({ Outcome: "failed", level: "error", why: "The price of a line is missing" });
    expect(rows.find(({ Status }) => Status === 401)).toMatchObject({ Outcome: "denied" });
  });

  /** One app, everything it does arriving in this order. Each request and each job is there once. */
  const orders: [string, () => void | Promise<unknown>][] = [
    ["the lines before the spans", () => (lines("PRD", "app"), spans("PRD", "app"), after(11))],
    ["the spans just before the lines", () => (spans("PRD", "app"), lines("PRD", "app"), after(11))],
    ["the lines a minute after the spans", () => (spans("PRD", "app"), after(11), lines("PRD", "app"), after(60))],
    ["late lines that know no trace", () => (spans("PRD", "app"), after(11), lines("PRD", "app", { traced: false }), after(60))],
    ["half before and half after", () => (spans("PRD", "app", [...calls, ...jobs].slice(0, 9)), after(11), lines("PRD", "app"), spans("PRD", "app", [...calls, ...jobs].slice(9), 9), after(60))],
    ["the spans twice, as after an answer that was lost", () => (spans("PRD", "app"), spans("PRD", "app"), after(11), spans("PRD", "app"), after(60))],
    ["a stop, which waits for nothing", () => (spans("PRD", "app"), v.makeLines(Date.now(), true))],
    ["a restart between the spans and their late lines", async () => {
      spans("PRD", "app");
      after(11);
      await v.flushAll();
      await v.learnWhoSendsLines(true);
      lines("PRD", "app");
      after(60);
    }],
  ];
  for (const [order, arrives] of orders) test(`counted once: ${order}`, async () => {
    await arrives();
    await v.flushAll();
    expect(await count("PRD")).toEqual(EACH_ONCE);
  });

  test("what an app leaves out of its own lines stays out, also after a restart", async () => {
    lines("PRD", "app");
    await v.learnWhoSendsLines(true);
    spans("PRD", "app", [{ method: "GET", path: "/health", status: 200, took: 1 }], 100);
    after(11);
    await v.flushAll();
    expect(await count("PRD")).toEqual(EACH_ONCE);
  });

  const HEALTH: Call[] = [{ method: "GET", path: "/health", status: 200, took: 1 }];
  const TWICE = { minutes: calls.length * 2, rows: calls.length * 2, runs: jobs.length * 2, tasks: jobs.length * 2 };
  describe("a package that is rolled out bit by bit", () => {
    test("in staging first: production goes on with its spans", async () => {
      lines("STG", "shop", { from: 500 });
      spans("STG", "shop", undefined, 500);
      spans("PRD", "shop");
      after(11);
      await v.learnWhoSendsLines(true);
      spans("PRD", "shop", undefined, 100);
      spans("STG", "shop", HEALTH, 600);
      after(30);
      await v.flushAll();
      expect(await count("STG")).toEqual(EACH_ONCE);
      expect(await count("PRD")).toEqual(TWICE);
    });
    test("the same address at the same moment in two environments is two requests", async () => {
      spans("PRD", "shop");
      after(11);
      lines("STG", "shop", { traced: false });
      await v.flushAll();
      expect([await count("PRD"), await count("STG")]).toEqual([EACH_ONCE, EACH_ONCE]);
    });
    for (const [again, old] of [[false, "shop@1"], [true, "shop@1"], [false, "shop"]] as const) test(`two versions at once, and only the new one sends lines${again ? ", with a restart between them" : old === "shop" ? ", and the old one does not say its version" : ""}`, async () => {
      spans("PRD", old);
      after(11);
      await v.flushAll();
      spans("PRD", "shop@2", undefined, 100);
      lines("PRD", "shop@2", { from: 100 });
      if (again) await v.learnWhoSendsLines(true);
      spans("PRD", old, undefined, 200);
      after(30);
      lines("PRD", "shop@2", { from: 300 });
      spans("PRD", "shop@2", [...calls, ...jobs, ...HEALTH], 300);
      after(45);
      await v.flushAll();
      expect(await count("PRD")).toEqual({ minutes: calls.length * 4, rows: calls.length * 4, runs: jobs.length * 4, tasks: jobs.length * 4 });
    });
    test("the jobs of one request, done by a worker of each version", async () => {
      const job = (n: number, ago: number) => ({ spanId: `${n}`.repeat(16), parentSpanId: "f".repeat(16), kind: 5, name: "process receipts", startTimeUnixNano: nano(now - ago), endTimeUnixNano: nano(now - ago + 40), attributes: { "messaging.operation.type": "process", "messaging.destination.name": "receipts" } });
      one("worker@1", [job(1, 60_000)]);
      after(11);
      const line = { timeUnixNano: nano(now - 49_960), severityText: "INFO", body: { stringValue: "done" }, traceId: "e".repeat(32), spanId: "2".repeat(16), attributes: kv({ "task.kind": "receipts", outcome: "succeeded" }) };
      v.accept("logs", { resourceLogs: [{ resource: resource("worker@2"), scopeLogs: [{ logRecords: [line] }] }] }, origin("PRD"));
      one("worker@2", [job(2, 50_000)]);
      one("worker@1", [job(3, 40_000), job(4, 30_000)]);
      after(30);
      await v.flushAll();
      expect(await count("PRD")).toMatchObject({ runs: 4, tasks: 4 });
    });
    test("the next version of an app that sends lines is believed from its first span", async () => {
      lines("PRD", "shop@1");
      spans("PRD", "shop@1");
      after(11);
      spans("PRD", "shop@2", HEALTH, 100);
      after(30);
      await v.flushAll();
      expect(await count("PRD")).toEqual(EACH_ONCE);
    });
    test("back to the old version within the week, it is counted by its spans again", async () => {
      spans("PRD", "shop@1");
      after(11);
      lines("PRD", "shop@2", { from: 100 });
      spans("PRD", "shop@1", undefined, 200);
      after(30);
      await v.flushAll();
      expect(await count("PRD")).toEqual({ minutes: calls.length * 3, rows: calls.length * 3, runs: jobs.length * 3, tasks: jobs.length * 3 });
    });
  });

  /** Spans go through OpenTelemetry and lines through something else, and the two do not name the app the same way. */
  for (const [names, forSpans, forLines, inSpans] of [["version", "shop@1.0.0", "shop@a41f", "PRD"], ["version, which the lines leave out", "shop@1.0.0", "shop", "PRD"], ["version, which the spans leave out", "shop", "shop@2", "PRD"], ["environment", "shop", "shop", "DEV"], ["service", "shop-api", "shop", "PRD"]] as const)
    for (const first of ["lines", "spans", "spans, long before"] as const) test(`counted once when spans and lines give another ${names}: ${first} first`, async () => {
      // It sent only spans for a while.
      spans(inSpans, forSpans);
      after(11);
      const send = { spans: () => spans(inSpans, forSpans, undefined, 100), lines: () => lines("PRD", forLines, { from: 100 }) };
      if (first === "lines") send.lines();
      send.spans();
      if (first === "spans, long before") after(30);
      if (first !== "lines") send.lines();
      after(60);
      await v.flushAll();
      const [here, there] = [await count("PRD"), inSpans === "PRD" ? undefined : await count(inSpans)];
      expect(here.rows + (there?.rows ?? 0)).toBe(calls.length * 2);
      expect(here.tasks + (there?.tasks ?? 0)).toBe(jobs.length * 2);
    });

  test("counted once when the lines give another version and no trace", async () => {
    spans("PRD", "shop@1.0.0");
    after(11);
    lines("PRD", "shop@a41f", { from: 100, traced: false });
    spans("PRD", "shop@1.0.0", undefined, 100);
    after(30);
    await v.flushAll();
    expect(await count("PRD")).toEqual(TWICE);
  });
  test("a line made from a span does not say that its app sends lines", async () => {
    spans("PRD", "shop");
    after(11);
    await v.flushAll();
    v.db.exec("DELETE FROM settings WHERE key = 'who sends lines'");
    await v.learnWhoSendsLines(true);
    spans("PRD", "shop", undefined, 100);
    after(30);
    await v.flushAll();
    expect(await count("PRD")).toEqual(TWICE);
  });
  test("a line that says how someone paid is no request, also after a restart that reads what is stored", async () => {
    const paid = (method: string) => v.accept("logs", { resourceLogs: [{ resource: resource("shop"), scopeLogs: [{ logRecords: [{ timeUnixNano: nano(now), severityText: "INFO", body: { stringValue: "Paid" }, attributes: kv({ method, "order.id": "7781" }) }] }] }] }, origin("PRD"));
    paid("card");
    paid("POST");
    await v.flushAll();
    for (const from of [0, 100]) {
      spans("PRD", "shop", undefined, from);
      after(11 + from);
      v.db.exec("DELETE FROM settings WHERE key = 'who sends lines'");
      await v.learnWhoSendsLines(true);
    }
    await v.flushAll();
    expect(await v.forVigie(() => v.query("SELECT count() AS n FROM logs WHERE LogAttributes['vigie.from'] = 'span'"))).toMatchObject([{ n: (calls.length + jobs.length) * 2 }]);
  });
  test("who sends lines is read in what is stored the first time", async () => {
    spans("PRD", "shop@1");
    after(11);
    lines("PRD", "shop@2", { from: 100 });
    lines("STG", "shop@2", { from: 500 });
    await v.flushAll();
    v.db.exec("DELETE FROM settings WHERE key = 'who sends lines'");
    await v.learnWhoSendsLines(true);
    spans("PRD", "shop@1", undefined, 200);
    spans("PRD", "shop@2", HEALTH, 300);
    spans("STG", "shop@2", HEALTH, 600);
    after(30);
    await v.flushAll();
    expect(await count("PRD")).toEqual({ minutes: calls.length * 3, rows: calls.length * 3, runs: jobs.length * 3, tasks: jobs.length * 3 });
    expect(await count("STG")).toEqual(EACH_ONCE);
  });

  describe("while Vigie's own database is held by another", () => {
    const held = async (what: () => void | Promise<unknown>) => {
      const other = new Database(v.db.filename);
      other.exec("BEGIN IMMEDIATE");
      v.db.exec("PRAGMA busy_timeout = 20");
      try {
        await what();
      } finally {
        other.exec("ROLLBACK");
        other.close();
        v.db.exec("PRAGMA busy_timeout = 5000");
      }
    };
    const issues = () => v.db.query<{ message: string; events: number }, []>("SELECT message, events FROM issues ORDER BY message").all();
    const failed = () => one("fastify", [1, 2, 3].map((n) => ({ traceId: `${n}`.repeat(32), spanId: `${n}`.repeat(16), kind: 2, name: "POST", attributes: { "http.request.method": "POST", "http.route": "/orders", "url.path": "/orders", "http.response.status_code": n === 2 ? 500 : 200 } })));
    test("the lines wait for it, and none is lost or counted twice", async () => {
      failed();
      await held(() => (after(11), after(12)));
      after(60);
      after(61);
      await v.flushAll();
      expect(await count("PRD")).toMatchObject({ minutes: 3, rows: 3 });
      expect(issues()).toEqual([{ message: "POST /orders 500", events: 1 }]);
    });
    test("when it stays away, the request is still counted", async () => {
      failed();
      await held(async () => {
        for (let seconds = 11; seconds < 200; seconds += 20) after(seconds);
        await v.flushAll();
        expect(await count("PRD")).toMatchObject({ minutes: 3, rows: 3 });
      });
    });
    test("a stop writes what there is", async () => {
      failed();
      await held(async () => {
        v.makeLines(Date.now(), true);
        await v.flushAll();
        expect(await count("PRD")).toMatchObject({ minutes: 3, rows: 3 });
      });
    });
    test("a first line is taken, and who sent it is written down later", async () => {
      await held(() => void lines("PRD", "shop", { all: calls.slice(0, 1) }));
      after(61);
      await v.learnWhoSendsLines(true);
      spans("PRD", "shop", HEALTH, 100);
      after(90);
      await v.flushAll();
      expect(await count("PRD")).toMatchObject({ rows: 1 });
    });
  });

  test("each request of a trace has its own route", async () => {
    const call = (n: number, path: string, route?: string) => [
      ...(route ? [{ spanId: `${n}a`.repeat(8), parentSpanId: `${n}b`.repeat(8), kind: 1, name: "request handler", attributes: { "express.type": "request_handler", "http.route": route } }] : []),
      { spanId: `${n}b`.repeat(8), parentSpanId: "f".repeat(16), kind: 2, name: "GET", attributes: { "http.request.method": "GET", "url.path": path, "http.response.status_code": route ? 200 : 404 } },
    ];
    one("api", [...call(1, "/orders/12", "/orders/:id"), ...call(2, "/orders/new", "/orders/new"), ...call(3, "/customers/7/invoices/2", "/customers/:id/invoices/:invoice"), ...call(4, "/files/a/b/c.pdf", "/files/*"), ...call(5, "/me"), ...call(6, "/api/stock/4", "/stock/:id")]);
    after(11);
    expect((await routes()).map(({ Route, Body }) => `${Body} = ${Route}`)).toEqual([
      "GET /api/stock/4 200 = /stock/:id", "GET /customers/7/invoices/2 200 = /customers/:id/invoices/:invoice", "GET /files/a/b/c.pdf 200 = /files/*", "GET /me 404 = ", "GET /orders/12 200 = /orders/:id", "GET /orders/new 200 = /orders/new",
    ]);
  });

  test("the error of a call that ended long before its request is still the one it failed with", async () => {
    const thrown = { name: "exception", timeUnixNano: nano(now - 60_000), attributes: kv({ "exception.type": "Error", "exception.message": "The bank does not answer" }) };
    one("plain", [{ spanId: "2".repeat(16), parentSpanId: "1".repeat(16), kind: 3, name: "charge", startTimeUnixNano: nano(now - 61_000), endTimeUnixNano: nano(now - 60_000), events: [thrown], attributes: {} }]);
    after(30);
    one("plain", [{ spanId: "1".repeat(16), kind: 2, name: "POST", startTimeUnixNano: nano(now - 62_000), attributes: { "http.request.method": "POST", "url.path": "/pay", "http.response.status_code": 500 } }]);
    after(60);
    await v.flushAll();
    expect(await v.forVigie(() => v.query("SELECT LogAttributes['error.message'] AS why FROM logs"))).toEqual([{ why: "The bank does not answer" }]);
  });

  const one = (app: string, list: Record<string, unknown>[]) => v.accept("traces", { resourceSpans: [{ resource: resource(app), scopeSpans: [{ spans: list.map((span) => ({ traceId: "e".repeat(32), startTimeUnixNano: nano(now - 5_000), endTimeUnixNano: nano(now - 4_900), ...span, attributes: kv(span.attributes as Fields) })) }] }] }, origin("PRD"));
  type Fields = Record<string, string | number>;
  const routes = async () => (await v.flushAll(), v.forVigie(() => v.query<{ Route: string; Body: string }>("SELECT Route, Body FROM logs WHERE Environment = 'PRD' ORDER BY Body")));

  test("a server and its framework that both open a span are one request, with the route either knows", async () => {
    one("next", [
      { spanId: "2".repeat(16), parentSpanId: "1".repeat(16), kind: 2, name: "GET /orders/[id]", startTimeUnixNano: nano(now - 4_990), attributes: { "http.method": "GET", "http.target": "/orders/12", "http.route": "/orders/[id]" } },
      { spanId: "1".repeat(16), kind: 2, name: "GET", attributes: { "http.request.method": "GET", "url.path": "/orders/12", "http.response.status_code": 200 } },
    ]);
    after(11);
    expect(await routes()).toEqual([{ Route: "/orders/[id]", Body: "GET /orders/12 200" }]);
  });

  test("the same address called twice at once within one trace is two requests, and two jobs are two", async () => {
    const twice = (kind: number, attributes: Fields) => ["2", "3"].map((id, i) => ({ spanId: id.repeat(16), parentSpanId: `${id}f`.repeat(8), kind, name: "x", startTimeUnixNano: nano(now - 4_990 + i), attributes }));
    one("both", twice(2, { "http.request.method": "GET", "url.path": "/stock", "http.response.status_code": 200 }));
    v.accept("traces", { resourceSpans: [{ resource: resource("both"), scopeSpans: [{ spans: twice(5, { "messaging.destination.name": "receipts", "messaging.operation.type": "process" }).map((span, i) => ({ ...span, spanId: `${i}a`.repeat(8), traceId: "e".repeat(32), endTimeUnixNano: nano(now - 4_900), attributes: kv(span.attributes) })) }] }] }, origin("PRD"));
    after(11);
    await v.flushAll();
    expect(await count("PRD")).toEqual({ minutes: 2, rows: 2, runs: 2, tasks: 2 });
  });

  test("the route of a span inside, never the one of a router or a middleware", async () => {
    one("express", [
      { spanId: "2".repeat(16), parentSpanId: "1".repeat(16), kind: 1, name: "middleware", attributes: { "express.type": "middleware", "http.route": "/a/very/long/middleware/address" } },
      { spanId: "3".repeat(16), parentSpanId: "1".repeat(16), kind: 1, name: "request handler", attributes: { "express.type": "request_handler", "http.route": "/orders/:id" } },
      { spanId: "1".repeat(16), kind: 2, name: "GET", attributes: { "http.request.method": "GET", "url.path": "/orders/12", "http.response.status_code": 200 } },
    ]);
    after(11);
    expect(await routes()).toEqual([{ Route: "/orders/:id", Body: "GET /orders/12 200" }]);
    // The trace has its name too, in the list, on its page and for whoever looks for the route.
    const input = { env: "PRD", from: now - 600_000, to: now + 60_000 };
    expect((await v.forVigie(() => v.traceLines({ ...input, q: "route:/orders/:id method:GET" }))).rows).toMatchObject([{ method: "GET", name: "/orders/:id" }]);
    expect(await v.forVigie(() => v.tracePage({ id: "e".repeat(32), env: "PRD" }))).toMatchObject({ name: "GET /orders/:id", route: "/orders/:id" });
  });
  test("what the app says of its customer is on the request, and what a library writes is not", async () => {
    v.accept("traces", { resourceSpans: [{ resource: resource("shop"), scopeSpans: [{ spans: [{ traceId: id(1, 32, "s"), spanId: id(1, 16, "s"), name: "GET", kind: 2, startTimeUnixNano: nano(now - 1000), endTimeUnixNano: nano(now - 900), attributes: kv({ "http.request.method": "GET", "url.path": "/tills", "http.response.status_code": 200, "server.port": 3000, customerId: "c_1", plan: "team", "vigie.says": "customerId,plan,region" }) }] }] }] }, origin("PRD"));
    after(11);
    await v.flushAll();
    const [{ fields }] = (await v.forVigie(() => v.query<{ fields: Record<string, string> }>("SELECT LogAttributes AS fields FROM logs"))) as [{ fields: Record<string, string> }];
    expect(fields).toMatchObject({ method: "GET", customerId: "c_1", plan: "team" });
    expect(Object.keys(fields)).not.toContainAnyValues(["server.port", "region", "vigie.says"]);
  });
  test("the name that the app gives its work is the one it has, and its level is the worse of the two", async () => {
    const said = (operation: string, level: string) => ({ operation, "vigie.level": level, "vigie.says": "operation,vigie.level" });
    const spans = [
      { kind: 2, attributes: { "http.request.method": "POST", "http.route": "/orders", "url.path": "/orders", "http.response.status_code": 200, ...said("order.pay", "error") } },
      { kind: 2, attributes: { "http.request.method": "GET", "http.route": "/tills", "url.path": "/tills", "http.response.status_code": 500, ...said("tills.count", "warn") } },
      { kind: 5, attributes: { "messaging.operation.type": "process", "messaging.destination.name": "receipts", ...said("receipt.print", "warn") } },
      { kind: 2, attributes: { "http.request.method": "GET", "http.route": "/cups", "url.path": "/cups", "http.response.status_code": 200 } },
    ];
    v.accept("traces", { resourceSpans: [{ resource: resource("shop"), scopeSpans: [{ spans: spans.map(({ kind, attributes }, i) => ({ traceId: id(i + 1, 32, "s"), spanId: id(i + 1, 16, "s"), name: "x", kind, startTimeUnixNano: nano(now - 1000 + i), endTimeUnixNano: nano(now - 900 + i), attributes: kv(attributes) })) }] }] }, origin("PRD"));
    after(11);
    await v.flushAll();
    const rows = await v.forVigie(() => v.query<{ operation: string; level: string; route: string; left: string }>("SELECT Operation AS operation, lower(SeverityText) AS level, LogAttributes['route.pattern'] AS route, LogAttributes['vigie.level'] AS left FROM logs ORDER BY Timestamp"));
    expect(rows).toEqual([
      { operation: "order.pay", level: "error", route: "/orders", left: "" },
      { operation: "tills.count", level: "error", route: "/tills", left: "" },
      { operation: "receipt.print", level: "warn", route: "", left: "" },
      { operation: "GET /cups", level: "info", route: "/cups", left: "" },
    ]);
  });
  test("a request that failed without saying why is an issue, as a line that says 500 is", async () => {
    one("fastify", [{ spanId: "1".repeat(16), kind: 2, name: "POST", attributes: { "http.request.method": "POST", "http.route": "/orders", "url.path": "/orders", "http.response.status_code": 500 } }]);
    after(11);
    expect(v.db.query("SELECT message, entry, events FROM issues").all()).toEqual([{ message: "POST /orders 500", entry: "POST /orders", events: 1 }]);
  });

  test("a route is written one way, whoever sends it", async () => {
    one("django", [{ spanId: "1".repeat(16), kind: 2, name: "GET orders/<int:id>", attributes: { "http.method": "GET", "http.route": "orders/<int:id>", "http.url": "http://shop.example/orders/12?page=2", "http.status_code": 200 } }]);
    after(11);
    expect(await routes()).toEqual([{ Route: "/orders/<int:id>", Body: "GET /orders/12 200" }]);
    expect(await v.forVigie(() => v.tracePage({ id: "e".repeat(32), env: "PRD" }))).toMatchObject({ name: "GET /orders/<int:id>" });
  });

  test("a router that took a request nobody answers is no route", async () => {
    one("express", [
      { spanId: "2".repeat(16), parentSpanId: "1".repeat(16), kind: 1, name: "router", attributes: { "express.type": "router", "http.route": "/api" } },
      { spanId: "1".repeat(16), kind: 2, name: "GET /api", attributes: { "http.request.method": "GET", "http.route": "/api", "url.path": "/api/wp-admin/1", "http.response.status_code": 404 } },
    ]);
    after(11);
    expect(await routes()).toEqual([{ Route: "", Body: "GET /api/wp-admin/1 404" }]);
  });

  test("a request nobody knows the route of goes by its address", async () => {
    one("plain", [{ spanId: "1".repeat(16), kind: 2, name: "GET", attributes: { "http.method": "GET", "http.target": "/orders/12?page=2", "http.status_code": 200 } }]);
    after(11);
    expect(await routes()).toEqual([{ Route: "", Body: "GET /orders/12 200" }]);
    expect((await v.forVigie(() => v.traceLines({ env: "PRD", from: now - 600_000, to: now + 60_000 }))).rows).toMatchObject([{ method: "GET", name: "/orders/12" }]);
    expect(await v.forVigie(() => v.tracePage({ id: "e".repeat(32), env: "PRD" }))).toMatchObject({ name: "GET /orders/12" });
  });

  test("a try that failed in BullMQ has failed, and its job goes on", async () => {
    const event = (name: string, about: Fields = {}) => ({ name, timeUnixNano: nano(now - 4_950), attributes: kv(about) });
    const job = (made: number) => ({ kind: 5, name: "process parcels", attributes: { "bullmq.queue.name": "parcels", "bullmq.job.name": "ship", "bullmq.job.id": "3", "bullmq.job.attempts.made": made } });
    one("bull", [{ spanId: "4".repeat(16), parentSpanId: "1".repeat(16), kind: 1, name: "retry parcels", attributes: { "bullmq.queue.operation": "retry", "bullmq.job.id": "3" } }]);
    one("bull", [{ spanId: "1".repeat(16), ...job(1), events: [event("exception", { "exception.type": "Error", "exception.message": "No label" }), event("job failed")] }]);
    one("bull", [{ spanId: "2".repeat(16), ...job(2), startTimeUnixNano: nano(now - 2_000), endTimeUnixNano: nano(now - 1_990), events: [event("job completed")] }]);
    after(11);
    await v.flushAll();
    expect(await v.forVigie(() => v.query("SELECT TaskKind, TaskId, Outcome, LogAttributes['taskOutcome.type'] AS type, LogAttributes['error.message'] AS why FROM logs ORDER BY Timestamp"))).toEqual([
      { TaskKind: "ship", TaskId: "parcels:3", Outcome: "failed", type: "RETRY", why: "No label" },
      { TaskKind: "ship", TaskId: "parcels:3", Outcome: "succeeded", type: "DONE", why: "" },
    ]);
  });

  test("a job that Celery puts back is not finished", async () => {
    one("celery", [
      { spanId: "1".repeat(16), kind: 5, name: "run/tasks.receipt", attributes: { "celery.task_name": "tasks.receipt", "celery.state": "RETRY", "celery.retry.reason": "Retry in 1s", "messaging.destination": "celery", "messaging.message.id": "m-1" } },
      { spanId: "2".repeat(16), kind: 5, name: "run/tasks.receipt", startTimeUnixNano: nano(now - 2_000), endTimeUnixNano: nano(now - 1_990), attributes: { "celery.task_name": "tasks.receipt", "celery.state": "SUCCESS", "messaging.destination": "celery", "messaging.message.id": "m-1" } },
    ]);
    after(11);
    await v.flushAll();
    expect(await v.forVigie(() => v.query("SELECT TaskKind, TaskId, Outcome, LogAttributes['taskOutcome.type'] AS type, toString(SeverityText) AS level FROM logs ORDER BY Timestamp"))).toEqual([
      { TaskKind: "tasks.receipt", TaskId: "m-1", Outcome: "failed", type: "RETRY", level: "info" },
      { TaskKind: "tasks.receipt", TaskId: "m-1", Outcome: "succeeded", type: "DONE", level: "info" },
    ]);
    expect(v.db.query("SELECT message FROM issues").all()).toEqual([]);
  });

  test("a connection is no call to a provider, whatever names its library has for it", async () => {
    one("express", [
      { spanId: "2".repeat(16), parentSpanId: "1".repeat(16), kind: 1, name: "tcp.connect", attributes: { "network.transport": "tcp", "server.address": "db.example", "network.peer.address": "192.0.2.7" } },
      { spanId: "3".repeat(16), parentSpanId: "1".repeat(16), kind: 3, name: "pg.connect", attributes: { "db.system.name": "postgresql", "server.address": "db.example" } },
      { spanId: "4".repeat(16), parentSpanId: "1".repeat(16), kind: 3, name: "GET", attributes: { "http.request.method": "GET", "server.address": "api.example" } },
    ]);
    await v.flushAll();
    expect(await v.forVigie(() => v.query("SELECT Host FROM provider_calls"))).toEqual([{ Host: "api.example" }]);
  });

  test("a call that is not HTTP, and a message only fetched, are neither a request nor a job", async () => {
    one("other", [
      { spanId: "1".repeat(16), kind: 2, name: "shop.Stock/Get", attributes: { "rpc.system": "grpc" } },
      { spanId: "2".repeat(16), kind: 5, name: "receive", attributes: { "messaging.system": "aws_sqs", "messaging.operation.type": "receive", "messaging.destination.name": "receipts" } },
      { spanId: "3".repeat(16), kind: 3, name: "GET", attributes: { "http.request.method": "GET", "url.full": "https://api.example/x" } },
    ]);
    after(11);
    expect(await routes()).toEqual([]);
  });
});

/** What it holds, counted in every map, set and list of it. */
function held(from: unknown, seen = new Set<unknown>()): number {
  if (!from || typeof from !== "object" || seen.has(from)) return 0;
  seen.add(from);
  const inside = from instanceof Map ? [...from.values()] : from instanceof Set || Array.isArray(from) ? [...from] : Object.values(from);
  return (from instanceof Map || from instanceof Set || Array.isArray(from) ? inside.length : 0) + inside.reduce<number>((sum, one) => sum + held(one, seen), 0);
}

describe.skipIf(!CH)("the worst day", () => {
  const MOST = 20_000;
  const project = { id: "default", dataKey: "" };
  const hex = (n: number, size: number) => n.toString(16).padStart(size, "0");
  let n = 1;
  type Row = Parameters<Awaited<ReturnType<typeof fresh>>["spans"]>[0][number];
  const row = (now: number, over: Partial<Row> = {}): Row => ({
    Timestamp: new Date(now - 20).toISOString().replace("T", " ").replace("Z", "000000"), TraceId: hex(n, 32), SpanId: hex(n++, 16), ParentSpanId: "", SpanName: "GET", SpanKind: "Server", ServiceName: "shop", Project: "default", Environment: "PRD", ServiceVersion: "1", InstanceId: "",
    Duration: 2e7, StatusCode: "Unset", StatusMessage: "", SpanAttributes: { "http.request.method": "GET", "url.path": "/", "http.response.status_code": "200" }, ResourceAttributes: {}, EventsName: [], EventsAttributes: [], ...over,
  });
  const fresh = async () => {
    const it = new v.FromSpans();
    await it.start();
    return it;
  };

  test("an hour of 100 requests a second to one address is not kept, and each is counted once", async () => {
    const it = await fresh();
    const began = Date.now();
    let made = 0;
    for (let second = 0; second < 3_600; second++) {
      const at = began + second * 1000;
      it.spans(Array.from({ length: 100 }, () => row(at)), project, at);
      made += it.due(at).length;
    }
    // What came in the last ten seconds still waits.
    expect(made).toBe(100 * 3_590);
    // Each has a few places where it is looked for.
    expect(held(it)).toBeLessThan(MOST * 6);
    it.due(began + 3_600_000 + 16 * 60_000);
    it.due(began + 3_600_000 + 32 * 60_000);
    expect(held(it)).toBeLessThan(10);
  }, 60_000);

  test("one trace with 30,000 jobs in it, each with an error and a try put back, takes no more time than 30,000 traces", async () => {
    const took = async (oneTrace: boolean) => {
      const it = await fresh();
      const began = Date.now();
      const start = performance.now();
      for (let batch = 0; batch < 60; batch++) {
        const at = began + batch * 1000;
        it.spans(Array.from({ length: 500 }, () => {
          const over = oneTrace ? { TraceId: "a".repeat(32) } : {};
          return row(at, { ...over, SpanKind: "Consumer", ParentSpanId: "b".repeat(16), EventsName: ["exception"], EventsAttributes: [{ "exception.message": "x" }], SpanAttributes: { "messaging.operation.type": "process", "messaging.destination.name": "receipts" } });
        }), project, at);
        it.due(at);
      }
      return performance.now() - start;
    };
    const apart = await took(false);
    expect(await took(true)).toBeLessThan(apart * 5 + 200);
  }, 60_000);

  test("an app whose name or version is another one each time, for a week, leaves no more than it may", async () => {
    const it = await fresh();
    const began = Date.now();
    for (let hour = 0; hour < 7 * 24; hour++) {
      const at = began + hour * 3_600_000;
      it.spans(Array.from({ length: 300 }, (_, i) => row(at, i % 2 ? { ServiceName: `job-${n}` } : { ServiceVersion: `${n}` })), project, at);
      it.lines(Array.from({ length: 300 }, () => ({ ...row(at), ServiceName: `run-${n}`, LogAttributes: { method: "GET", path: "/" } })), at);
      it.due(at + 11_000);
    }
    expect(held(it)).toBeLessThan(MOST * 6);
    // Two weeks later nobody remembers them.
    it.lines([{ ...row(0), LogAttributes: { method: "GET", path: "/" } }], began + 21 * 86_400_000);
    it.due(began + 21 * 86_400_000);
    it.due(began + 22 * 86_400_000);
    expect(held(it)).toBeLessThan(10);
  }, 60_000);

  test("while it does not know yet who sends lines, it keeps no more than it may", async () => {
    const it = new v.FromSpans();
    for (let i = 0; i < 60; i++) {
      it.spans(Array.from({ length: 1_000 }, () => row(Date.now())), project);
      it.due();
    }
    expect(held(it)).toBeLessThan(MOST * 6);
    // Vigie stops at that moment: those of which no line came get theirs.
    it.lines([{ ...row(Date.now()), ServiceName: "own", LogAttributes: { method: "GET", path: "/", status: "200" } }]);
    it.spans([row(Date.now(), { ServiceName: "own" })], project);
    expect(it.due(Date.now(), true)).toHaveLength(MOST);
  });
});

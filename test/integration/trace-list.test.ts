/** The traces page on a real store: an hour of a small shop, whose checkouts hang on one host. Everything here is invented. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { kindOf, nameOf } from "../../server/answers/trace-steps.ts";
import { traceApart, traceField, traceLines, traceNear } from "../../server/api/trace-list.ts";
import { tracePage } from "../../server/api/trace-page.ts";
import { KIND, STEP } from "../../server/api/trace-search.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { findTool } from "../../server/mcp/tools/find.ts";
import { CACHE_CALL_OF, cacheCallOf, TABLE_OF, tableOf } from "../../server/lib/said-calls.ts";
import { migrate } from "../../server/schema.ts";

const CH = process.env.CLICKHOUSE_URL;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const window = { env: "PRD", from: NOW - 3_600_000, to: NOW };

type One = { trace: string; id: string; parent?: string; name: string; kind?: string; at: number; ms: number; service?: string; host?: string; status?: string; message?: string; attrs?: Record<string, string> };
const text = (value: string) => `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const span = ({ trace, id, parent = "", name, kind = "Internal", at, ms, service = "shop-api", host = "api-1", status = "Ok", message = "", attrs = {} }: One) =>
  `('PRD', '${new Date(at).toISOString().slice(0, 23).replace("T", " ")}', '${trace}', '${id}', '${parent}', ${text(name)}, '${kind}', '${service}', 'v7', '${host}', ${Math.round(ms * 1e6)}, '${status}', ${text(message)}, map(${Object.entries(attrs).flatMap(([key, value]) => [text(key), text(value)]).join(", ")}))`;
const call = (method: string, route: string, status: string, account: string) => ({ "http.request.method": method, "http.route": route, "http.response.status_code": status, "workspace.accountId": account, "user.id": `usr_${account}` });
const db = (statement: string) => ({ "db.system": "postgresql", "db.query.text": statement });

const spans: One[] = [
  // Forty carts, quick, on two hosts.
  ...Array.from({ length: 40 }, (_, i): One[] => {
    const [trace, at] = [`cart${i}`, NOW - 3_000_000 + i * 60_000];
    return [
      { trace, id: "a", name: "GET /v1/cart", kind: "Server", at, ms: 40, host: `api-${1 + (i % 2)}`, attrs: call("GET", "/v1/cart", "200", `cus_${i % 5}`) },
      { trace, id: "b", parent: "a", name: "pg", kind: "Client", at: at + 5, ms: 10, attrs: db('SELECT "id" FROM "cart_line" WHERE "cart_id" = $1') },
      { trace, id: "c", parent: "a", name: "redis", kind: "Client", at: at + 16, ms: 20, attrs: { "db.system": "redis", "redis.command": "GET cart:*" } },
    ];
  }).flat(),
  // Ten checkouts that wait for the stock, all on api-2; four of them are refused.
  ...Array.from({ length: 10 }, (_, i): One[] => {
    const [trace, at, bad] = [`pay${i}`, NOW - 1_200_000 + i * 60_000, i < 4];
    return [
      { trace, id: "a", name: "POST /v1/orders/:id/checkout", kind: "Server", at, ms: 2000 + i, host: "api-2", status: bad ? "Error" : "Ok", message: bad ? "Card declined is not handled" : "", attrs: { ...call("POST", "/v1/orders/:id/checkout", bad ? "500" : "200", "cus_1"), "flag.cart": "new" } },
      { trace, id: "b", parent: "a", name: "pg", kind: "Client", at: at + 10, ms: 1800, host: "api-2", attrs: db("UPDATE public.stock SET held = held + 1 WHERE id = $1") },
      { trace, id: "c", parent: "a", name: "POST api.paynest.example", kind: "Client", at: at + 1815, ms: 150, host: "api-2", status: bad ? "Error" : "Ok", message: bad ? "HTTP 402 card_declined" : "", attrs: { "server.address": "api.paynest.example", "url.full": "https://api.paynest.example/v1/charges", "http.response.status_code": bad ? "402" : "200" } },
    ];
  }).flat(),
  // Called by something that does not send its own spans.
  { trace: "outside", id: "z", parent: "unseen", name: "GET /v1/feed", kind: "Server", at: NOW - 600_000, ms: 8, attrs: call("GET", "/v1/feed", "200", "cus_9") },
];

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await exec(`INSERT INTO spans (Environment, Timestamp, TraceId, SpanId, ParentSpanId, SpanName, SpanKind, ServiceName, ServiceVersion, InstanceId, Duration, StatusCode, StatusMessage, SpanAttributes) VALUES ${spans.map(span).join(", ")}`);
}, 60_000);
afterAll(async () => { if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

const SHA = "8f2c1d0b7a6e5f4c3b2a19087f6e5d4c3b2a1908";
describe.skipIf(!CH)("the store cuts a name as the page does", () => {
  test.each([
    ["the table of a statement", TABLE_OF, tableOf, ['INSERT INTO "products"("slug") VALUES ($1)', "insert into products(slug) values (?)", "INSERT INTO `shop`.`products`(`slug`) VALUES (?)", "INSERT INTO [dbo].[products]([slug]) VALUES (@0)", "SELECT * FROM \n products", "UPDATE only stock SET a = 1", "BEGIN"]],
    ["the call to a cache", CACHE_CALL_OF, cacheCallOf, [`evalsha ${SHA} 9 bull:mails:wait bull:mails:active`, `evalsha ${SHA} 0 now`, `evalsha ${SHA}`, `evalsha ${SHA} [3 other arguments]`, `evalsha ${SHA} 1`, `evalsha ${SHA} ?`, `evalsha ${SHA} 1 [2 other arguments]`, "eval return 1 1 stock:7781", "GET session:*", "set product:12 {\"a\":\n1} EX 60", "xread COUNT 1 STREAMS mails:out 0", "ping", ""]],
  ] as const)("%s", async (_, inStore, onPage, texts) => {
    const cut = await query<{ said: string }>(`SELECT ${inStore("one")} AS said FROM (SELECT arrayJoin({texts:Array(String)}) AS one)`, { params: { texts: [...texts] } });
    expect(cut.map(({ said }) => said)).toEqual(texts.map(onPage));
  });
});

describe.skipIf(!CH)("the traces page", () => {
  const found = async (q: string) => (await traceField({ ...window, q })).sums.all.traces;

  test("the picture holds every trace once, and says when nothing was ever received", async () => {
    const field = await traceField(window);
    expect(field).toMatchObject({ sums: { all: { traces: 51, failed: 4 } }, never: false });
    const cells = Object.values(field.cells).flat();
    expect(cells.every(([x]) => x >= 0 && x < field.across)).toBe(true);
    expect(cells.reduce((sum, [, , traces]) => sum + traces, 0)).toBe(51);
    expect(await traceField({ ...window, q: "nothing-like-this" })).toMatchObject({ sums: { all: { traces: 0, p50: 0 } }, never: false });
    expect(await traceField({ ...window, env: "STG" })).toMatchObject({ sums: { all: { traces: 0 } }, never: true });
  });

  test("requests, jobs and the rest are told apart, each with its own figures", async () => {
    const at = { ...window, env: "KINDS" };
    const one = (trace: string, name: string, ms: number, attrs: Record<string, string>) => span({ trace, id: "a", name, at: NOW - 1_800_000, ms, attrs }).replace("'PRD'", "'KINDS'");
    await exec(`INSERT INTO spans (Environment, Timestamp, TraceId, SpanId, ParentSpanId, SpanName, SpanKind, ServiceName, ServiceVersion, InstanceId, Duration, StatusCode, StatusMessage, SpanAttributes) VALUES ${[
      one("quick", "GET /v1/cart", 40, call("GET", "/v1/cart", "200", "cus_1")), one("gone", "GET /v1/cart", 40, call("GET", "", "404", "cus_1")), one("mail", "task receipts.email", 900, { "task.kind": "receipts.email" }), one("page", "load /basket", 2000, {}),
    ].join(", ")}`);
    const { sums, cells } = await traceField(at);
    expect(sums.all).toMatchObject({ traces: 4, failed: 0, refused: 1 });
    expect(sums.request).toMatchObject({ traces: 2, refused: 1, p50: 40, p95: 40 });
    expect(sums.job).toMatchObject({ traces: 1, refused: 0, p50: 900 });
    expect([cells.request, cells.job, cells.other].map((some) => some.reduce((sum, [, , traces]) => sum + traces, 0))).toEqual([2, 1, 1]);
    expect((await traceLines({ ...at, is: "job" })).rows.map(({ id }) => id)).toEqual(["mail"]);
    // One that has no route is named after its span, without the method, which is said beside it.
    expect((await traceLines({ ...at, is: "request" })).rows.map(({ method, name }) => [method, name])).toEqual([["GET", "/v1/cart"], ["GET", "/v1/cart"]]);
  });

  test("reads what is typed", async () => {
    expect(await found("route:/checkout")).toBe(10);
    expect(await found("route:/checkout took:>1s failed")).toBe(4);
    expect(await found("took<20ms")).toBe(1);
    expect(await found('error:"402 card_declined"')).toBe(4);
    expect(await found("error:*")).toBe(4);
    expect(await found('step:"SELECT cart_line"')).toBe(40);
    expect(await found('slowest:"UPDATE stock"')).toBe(10);
    expect(await found("slowest!=\"UPDATE stock\"")).toBe(41);
    expect(await found("host:api-2")).toBe(30);
    expect(await found("customer:cus_1 method:GET")).toBe(8);
    expect(await found("flag.cart:new status>=500")).toBe(4);
    expect(await found("GET /v1/cart")).toBe(40);
    expect(await found("trace:outside")).toBe(1);
    expect(await found("it's \\ \"quoted\" {x:String}")).toBe(0);
  });

  test("a row says why it failed and where the time went", async () => {
    const { rows, next } = await traceLines({ ...window, failed: true, slowest: true });
    expect(next).toBeNull();
    expect(rows.map(({ id }) => id)).toEqual(["pay3", "pay2", "pay1", "pay0"]);
    expect(rows[0]).toMatchObject({ method: "POST", name: "/v1/orders/:id/checkout", bad: true, why: "402 card_declined", host: "api-2", customer: { id: "cus_1" } });
    expect(rows[0]!.parts.map(([kind]) => kind)).toEqual(["code", "database", "provider"]);
    expect(rows[0]!.spans).toBe(3);
    expect(rows[0]!.parts.reduce((sum, [, share]) => sum + share, 0)).toBeCloseTo(1);
  });

  test("a connection kept open on purpose is not among the slowest, unless somebody asks for it", async () => {
    const at = { ...window, env: "OPEN" };
    const one = (trace: string, route: string, status: string, ms: number) => span({ trace, id: "a", name: `GET ${route}`, kind: "Server", at: NOW - 1_800_000, ms, attrs: call("GET", route, status, "cus_1") }).replace("'PRD'", "'OPEN'");
    await exec(`INSERT INTO spans (Environment, Timestamp, TraceId, SpanId, ParentSpanId, SpanName, SpanKind, ServiceName, ServiceVersion, InstanceId, Duration, StatusCode, StatusMessage, SpanAttributes) VALUES ${[
      one("events", "/__transmit/events", "200", 1_200_000), one("events-2", "/__transmit/events", "200", 1_100_000), one("events-closed", "/__transmit/events", "200", 12_000), one("socket", "/v1/chat", "101", 900_000), one("screen", "/v1/orders/live", "200", 600_000), one("slow-live", "/v1/scores/live", "200", 8_000), one("cart", "/v1/cart", "200", 40),
    ].join(", ")}`);
    const slowest = async (more: Partial<Parameters<typeof traceLines>[0]> = {}) => (await traceLines({ ...at, slowest: true, ...more })).rows.map(({ id }) => id);
    expect(await slowest()).toEqual(["slow-live", "cart"]);
    expect(await slowest({ q: "route:/__transmit/events" })).toEqual(["events", "events-2", "events-closed"]);
    expect(await slowest({ box: { from: at.from, to: at.to, least: 500_000, most: 2_000_000 } })).toEqual(["events", "events-2", "socket", "screen"]);
    expect(await traceLines(at)).toMatchObject({ rows: { length: 7 } });
    expect((await traceField(at)).sums.all.traces).toBe(7);
  });

  test("pages follow each other without a gap", async () => {
    const seen: string[] = [];
    for (let offset: number | null = 0; offset !== null;) { const page = await traceLines({ ...window, offset, limit: 20 }); seen.push(...page.rows.map(({ id }) => id)); offset = page.next; }
    expect(new Set(seen).size).toBe(51);
  });

  test("a box says what sets its traces apart, and a dot finds its trace", async () => {
    const box = { from: window.from, to: window.to, least: 1000, most: 10_000 };
    const { traces, middle, apart } = await traceApart({ ...window, box });
    expect([traces, Math.round(middle)]).toEqual([10, 2005]);
    const by = Object.fromEntries(apart.map((one) => [one.field, one]));
    expect(by.slowest).toMatchObject({ label: "Slowest", value: "UPDATE stock", inside: 1, others: 0 });
    expect(by.route).toMatchObject({ value: "/v1/orders/:id/checkout", inside: 1 });
    expect(by.error).toMatchObject({ value: "402 card_declined", inside: 0.4 });
    expect(by["flag.cart"]).toMatchObject({ value: "new", inside: 1 });
    expect(by.service).toBeUndefined();
    const at = NOW - 1_200_000 + 5 * 60_000;
    expect(await traceNear({ ...window, box: { from: at - 200_000, to: at + 200_000, least: 1500, most: 2700 } })).toMatchObject({ id: "pay5", t: at, duration: 2005 });
  });

  test("the store names a step as the trace page does", async () => {
    const rows = await query<{ k: string; s: string; name: string; kind: string; attrs: Record<string, string>; statement: string; peer: string; httpStatus: number }>(`SELECT ${KIND} AS k, ${STEP} AS s, SpanName AS name, SpanKind AS kind, SpanAttributes AS attrs, DbStatement AS statement, PeerHost AS peer, HttpStatus AS httpStatus FROM spans WHERE Environment = 'PRD'`);
    expect(rows).toHaveLength(spans.length);
    for (const row of rows) {
      expect(row.k).toBe(kindOf(row));
      expect(row.s).toBe(row.k === "provider" ? nameOf(row).split(" ")[0]! : nameOf(row));
    }
  });

  test("a trace whose lines came without steps still says which job it was", async () => {
    const line = (id: string, ago: number, body: string, of: string) => `('PRD', fromUnixTimestamp64Milli(toInt64(${NOW - ago})), '${id}', 'told', 'shop-worker', 'info', '${body}', map('task.id', 'tsk_9'${of}))`;
    await exec(`INSERT INTO logs (Environment, Timestamp, EventId, TraceId, ServiceName, SeverityText, Body, LogAttributes) VALUES ${line("one", 9000, "Starting label.print, attempt 1", "")}, ${line("two", 7000, "task label.print ok", ", 'task.kind', 'label.print', 'outcome', 'succeeded', 'durationMs', '2000'")}`);
    const page = await tracePage({ id: "told", env: "PRD" });
    expect(page).toMatchObject({ name: "label.print", job: true, task: "tsk_9", took: 2000, failed: false, steps: [] });
    expect(page.logs.map(({ body }) => body)).toEqual(["Starting label.print, attempt 1", "task label.print ok"]);
  });
});

describe.skipIf(!CH)("the slowest traces, as an agent asks for them", () => {
  const find = findTool.run as unknown as (asked: object, call: object) => Promise<{ data: { says: string }[]; notes?: string[] }>;
  const at = { environment: "LIVE", project: DEFAULT_PROJECT, from: window.from, to: window.to, now: NOW, limit: 2 };
  test("screens that stay open last the longest, and do not hide what is slow", async () => {
    const one = (trace: string, route: string, ms: number) => span({ trace, id: "a", name: `GET ${route}`, kind: "Server", at: NOW - 1_800_000, ms, attrs: call("GET", route, "200", "cus_1") }).replace("'PRD'", "'LIVE'");
    await exec(`INSERT INTO spans (Environment, Timestamp, TraceId, SpanId, ParentSpanId, SpanName, SpanKind, ServiceName, ServiceVersion, InstanceId, Duration, StatusCode, StatusMessage, SpanAttributes) VALUES ${[
      ...["live-1", "live-2", "live-3"].map((trace) => one(trace, trace === "live-1" ? "/v1/screens/stream" : "/__transmit/events", 600_000)), one("slow", "/v1/reports", 900), one("quick", "/v1/cart", 40), one("other", "/v1/cart", 30),
    ].join(", ")}`);
    const { data, notes } = await find({ what: "traces", sort: "slowest", query: "" }, at);
    expect(data.map(({ says }) => says)).toEqual(["GET /v1/reports", "GET /v1/cart"]);
    expect(notes).toEqual(["3 connections kept open on purpose, such as live screens, are left out: they are not slow."]);

    const only = await find({ what: "traces", sort: "slowest", query: "/v1/screens" }, at);
    expect(only).not.toHaveProperty("nothing");
    expect(only).toMatchObject({ data: [], notes: ["1 connection kept open on purpose, such as a live screen, is left out: it is not slow."] });
    expect((await find({ what: "traces", query: "/v1/screens" }, at)).data).toHaveLength(1);
  });
  test("an answer that streams for ten seconds is slow, and one that stays open says so itself, whatever its address", async () => {
    const one = (trace: string, ms: number) => span({ trace, id: "a", name: "GET /v1/told", kind: "Server", at: NOW - 1_800_000, ms, attrs: { ...call("GET", "/v1/told", "200", "cus_1"), "http.response.header.content-type": "text/event-stream" } }).replace("'PRD'", "'STREAM'");
    await exec(`INSERT INTO spans (Environment, Timestamp, TraceId, SpanId, ParentSpanId, SpanName, SpanKind, ServiceName, ServiceVersion, InstanceId, Duration, StatusCode, StatusMessage, SpanAttributes) VALUES ${[one("answer", 10_000), one("screen", 600_000)].join(", ")}`);
    expect((await traceLines({ ...window, env: "STREAM", slowest: true })).rows.map(({ id }) => id)).toEqual(["answer"]);
    expect((await traceLines({ ...window, env: "STREAM" })).rows).toHaveLength(2);
  });
});

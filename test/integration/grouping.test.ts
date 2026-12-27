import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { issueMakeup, mergeIssues, splitIssue } from "../../server/api/grouping.ts";
import { type Actor } from "../../server/api/http.ts";
import { issueList, issuePage, judgeIssue } from "../../server/api/issues.ts";
import { HERE, type Origin } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { seenIn } from "../../server/mcp/problems.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** Which errors are one issue: by themselves, and once people said so. Real errors on a real ClickHouse. */
const CH = process.env.CLICKHOUSE_URL;
const now = Date.now();
const HOME: Origin = { ...HERE, environment: "PRD" };
const day = { env: "PRD", from: now - 86_400_000, to: now + 60_000 };
const actor: Actor = { ...owner, id: "ada", through: "app" };

type Thrown = { message: string; stack?: string; name?: string; customer?: string };
const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
let sent = 0;
const throws = (errors: Thrown[], version = "1.4.0", at = now - 60_000) =>
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "api", "service.version": version }) }, scopeLogs: [{ logRecords: errors.map(({ message, stack = "", name = "Error", customer = "" }) => ({ timeUnixNano: `${at + sent++}000000`, severityText: "ERROR", body: { stringValue: message }, attributes: kv({ "error.name": name, "error.message": message, ...(stack && { "error.stack": stack }), ...(customer && { "workspace.accountId": customer }) }) })) }] }] }, HOME);
const stack = (...frames: string[]) => ["Error: x", ...frames.map((frame) => `    at ${frame}`)].join("\n");
const issues = () => db.query<{ fingerprint: string; message: string; events: number; status: string }, []>("SELECT fingerprint, message, events, status FROM issues ORDER BY first_seen, message").all();
const saying = (text: string) => issues().find(({ message }) => message.includes(text))!.fingerprint;

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
}, 60_000);
beforeEach(async () => {
  for (const table of ["issues", "issue_parts", "issue_splits", "issue_activity"]) db.exec(`DELETE FROM ${table}`);
  if (!CH) return;
  await flushAll();
  for (const table of ["logs", "spans"]) await exec(`TRUNCATE TABLE ${table}`);
});

describe.skipIf(!CH)("one bug is one issue", () => {
  test("after the app was built again", () => {
    throws([{ message: "no label", stack: stack("ship (/app/dist/orders-BxYzAbCd.js:12:9)", "pay (/app/dist/cart-a1b2c3d4.js:4:1)") }]);
    throws([{ message: "no label", stack: stack("ship (/app/dist/orders-QwErTyUi.js:90:2)", "pay (/app/dist/cart-ffee1122.js:7:7)") }], "1.5.0");
    expect(issues()).toHaveLength(1);
    expect(issues()[0]!.events).toBe(2);
  });

  test("of an app that sends no version is new in the list and on its page", async () => {
    throws([{ message: "no label" }], "");
    await flushAll();
    const [row] = (await forVigie(() => issueList(day))).rows;
    const page = await forVigie(() => issuePage({ ...day, fp: row!.fp }));
    expect([row!.state, page.state, page.timeline.at(-1)?.says]).toEqual(["New", "New", "First error"]);
  });

  describe("told by a span and by a line of its trace", () => {
    let traces = 0;
    const trace = () => (++traces).toString(16).padStart(32, "b");
    const at = `${now - 60_000}000000`;
    const place = (file: string) => stack(`pay (/app/src/${file}.ts:12:9)`);
    const resource = { attributes: kv({ "service.name": "api" }) };
    const line = (traceId: string, attributes: Record<string, string>, body = "") => accept("logs", { resourceLogs: [{ resource, scopeLogs: [{ logRecords: [{ timeUnixNano: at, severityText: "ERROR", body: { stringValue: body || attributes["error.message"] }, traceId, attributes: kv(attributes) }] }] }] }, HOME);
    const span = (traceId: string, message: string, where: string) => accept("traces", { resourceSpans: [{ resource, scopeSpans: [{ spans: [{ traceId, spanId: "a".repeat(16), name: "POST /pay", kind: 2, startTimeUnixNano: at, endTimeUnixNano: at, status: { code: 2 }, attributes: kv({ "http.request.method": "POST", "http.route": "/pay", "http.response.status_code": "500" }), events: [{ name: "exception", timeUnixNano: at, attributes: kv({ "exception.type": "CardRefused", "exception.message": message, "exception.stacktrace": where }) }] }] }] }] }, HOME);
    const all = () => db.query<{ fingerprint: string; name: string; message: string; events: number; stack: string | null; entry: string; status: string }, []>("SELECT fingerprint, name, message, events, stack, entry, status FROM issues ORDER BY first_seen, message").all();
    const says = { "error.message": "Card 4242 refused" };

    test("it is one, with the title and the place of the one with a stack, whichever comes first", () => {
      const [first, second, third] = [trace(), trace(), trace()];
      line(first, says);
      span(first, "Card 1111 refused", place("pay"));
      span(second, "Card 2222 refused", place("pay"));
      line(second, says);
      line(third, says);
      expect(all()).toMatchObject([{ name: "CardRefused", events: 3, entry: "POST /pay", stack: place("pay"), message: expect.stringMatching(/^Card (1111|2222) refused$/) }]);
    });

    test("the line of the request that only has its status is about the same failure", () => {
      const [first, second] = [trace(), trace()];
      const request = { method: "POST", path: "/pay", "route.pattern": "/pay", status: "500", outcome: "failed" };
      line(first, request, "POST /pay 500");
      span(first, "Card 1111 refused", place("pay"));
      span(second, "Card 2222 refused", place("pay"));
      line(second, request, "POST /pay 500");
      expect(all()).toMatchObject([{ name: "CardRefused", events: 2 }]);
    });

    test("two places that say the same are two issues, and a failure counts in one of them", () => {
      const [first, second, third] = [trace(), trace(), trace()];
      line(first, says);
      span(first, "Card 1111 refused", place("pay"));
      line(second, says);
      span(second, "Card 1111 refused", place("refund"));
      span(third, "Card 1111 refused", place("refund"));
      line(third, says);
      expect(all().map(({ events, stack }) => [events, stack]).toSorted()).toEqual([[1, place("pay")], [2, place("refund")]]);
    });

    test("what each had before it was known is kept, and can be taken out again", () => {
      const [alone, seen, both] = [trace(), trace(), trace()];
      line(alone, says);
      const lines = all()[0]!.fingerprint;
      span(seen, "Card 1111 refused", place("pay"));
      expect(all()).toHaveLength(2);
      line(both, says);
      span(both, "Card 1111 refused", place("pay"));
      expect(all()).toMatchObject([{ name: "CardRefused", events: 3 }]);
      splitIssue({ fp: lines, part: lines }, actor);
      expect(all().map(({ events }) => events).toSorted()).toEqual([1, 2]);
    });

    test("a failed query that three of them name each in their way is one", () => {
      const one = trace();
      const where = place("products");
      const said = "select `card` from `products` where `slug` = 'moon-lamp' - no such column: card";
      line(one, { "exception.type": "SQLITE_ERROR", "exception.message": said, "exception.stacktrace": where });
      line(one, { method: "POST", "route.pattern": "/pay", status: "500", outcome: "failed", "error.name": "SqliteError", "error.message": said, "error.stack": where });
      span(one, "no such column: card", "");
      expect(all()).toMatchObject([{ events: 1, stack: where, message: "select `card` from `products` where `slug` = ? - no such column: card" }]);
    });

    test("a client that hides what the database said in its exception is read from its step", () => {
      const one = trace();
      const said = 'column "card" of relation "products" does not exist';
      line(one, { method: "POST", "route.pattern": "/pay", status: "500", outcome: "failed", "error.name": "QueryFailedError", "error.message": said });
      const times = { startTimeUnixNano: at, endTimeUnixNano: at };
      const request = { traceId: one, spanId: "a".repeat(16), name: "POST /pay", kind: 2, ...times, status: { code: 2 }, attributes: kv({ "http.request.method": "POST", "http.route": "/pay", "http.response.status_code": "500" }) };
      const query = { traceId: one, spanId: "b".repeat(16), parentSpanId: request.spanId, name: "pg.query:UPDATE shop", kind: 3, ...times, status: { code: 2, message: said }, attributes: kv({ "db.system.name": "postgresql" }), events: [{ name: "exception", timeUnixNano: at, attributes: kv({ "exception.message": "PostgreSQL error of type 'error' occurred (code: 42703)" }) }] };
      accept("traces", { resourceSpans: [{ resource, scopeSpans: [{ spans: [request, query] }] }] }, HOME);
      expect(all()).toMatchObject([{ name: "QueryFailedError", events: 1, message: said }]);
    });

    test("two errors of one trace that say something else are two", () => {
      const one = trace();
      line(one, { "error.message": "No label" });
      span(one, "Card 1111 refused", place("pay"));
      expect(all()).toHaveLength(2);
    });
  });

  test("whatever the order, the customer and the address in its message", () => {
    throws([1, 2, 3].map((n) => ({ message: `Order order_${7780 + n} of lea${n}@acme.example refused` })));
    expect(issues()).toHaveLength(1);
  });

  test("two causes behind one helper are two issues", () => {
    throws(["refund", "ship"].map((place) => ({ message: "Expected a value", stack: stack("must (/app/src/must.ts:3:9)", `${place} (/app/src/${place}.ts:8:3)`) })));
    expect(issues()).toHaveLength(2);
  });

  test("a failure that the log, the request and the trace all tell happened once", async () => {
    const [service, at] = [{ attributes: kv({ "service.name": "api" }) }, `${now - 30_000}000000`];
    const thrown = { "exception.type": "Error", "exception.message": "no price", "exception.stacktrace": stack("price (/app/src/price.ts:3:9)") };
    for (const traceId of ["a", "b"].map((letter) => letter.repeat(32))) {
      const record = (body: string, fields: Record<string, string>) => accept("logs", { resourceLogs: [{ resource: service, scopeLogs: [{ logRecords: [{ timeUnixNano: at, severityText: "ERROR", traceId, body: { stringValue: body }, attributes: kv(fields) }] }] }] }, HOME);
      record("no price", thrown);
      accept("traces", { resourceSpans: [{ resource: service, scopeSpans: [{ spans: [{ traceId, spanId: "c".repeat(16), name: "POST /orders", kind: 2, startTimeUnixNano: at, endTimeUnixNano: at, status: { code: 2 }, attributes: [], events: [{ name: "exception", timeUnixNano: at, attributes: kv(thrown) }] }] }] }] }, HOME);
      record("POST /orders (500)", { method: "POST", "route.pattern": "/orders", status: "500", outcome: "failed", "error.name": "Error", "error.message": "no price", "error.stack": thrown["exception.stacktrace"] });
    }
    await flushAll();
    expect(issues()).toMatchObject([{ message: "no price", events: 2 }]);
    expect((await forVigie(() => issueList({ ...day, services: "" }))).rows).toMatchObject([{ n: 2, where: "POST /orders" }]);
  });

  test("an issue from before this keeps its history", () => {
    const old = Bun.hash("PRD|Error|at ship (/app/dist/orders-*.js").toString(36);
    db.query("INSERT INTO issues (fingerprint, name, message, service, environment, first_seen, last_seen, events, why) VALUES (?, 'Error', 'no label', 'api', 'PRD', 1, 1, 40, 'The printer is off')").run(old);
    throws([{ message: "no label", stack: stack("ship (/app/dist/orders-a1b2c3d4.js:12:9)", "pay (/app/dist/cart-a1b2c3d4.js:4:1)") }]);
    expect(issues()).toMatchObject([{ fingerprint: old, events: 41 }]);
  });
});

describe.skipIf(!CH)("merging", () => {
  test("puts the past and the future of two issues together, on every screen", async () => {
    throws([{ message: "connect timed out", customer: "a" }, { message: "connect timed out", customer: "b" }, { message: "socket hang up", customer: "c" }]);
    const [into, other] = [saying("timed out"), saying("hang up")];
    mergeIssues({ into, fps: [other], why: "Same provider" }, actor);
    throws([{ message: "socket hang up", customer: "d" }]);
    await flushAll();
    expect(issues()).toMatchObject([{ fingerprint: into, message: "connect timed out", events: 4 }]);
    const { rows } = await forVigie(() => issueList({ ...day, services: "" }));
    expect(rows).toMatchObject([{ fp: into, n: 4, customers: 4 }]);
    const page = await forVigie(() => issuePage({ ...day, fp: other }));
    expect(page).toMatchObject({ fp: into, errors: 4, customersHit: 4 });
    expect(page.latest).toHaveLength(4);
    expect([...(await forVigie(() => seenIn({ from: day.from, to: day.to }, "PRD")))]).toMatchObject([[into, { n: 4 }]]);
  });

  test("can be taken back, and each gets what came since", async () => {
    throws([{ message: "connect timed out" }, { message: "socket hang up" }]);
    const [into, other] = [saying("timed out"), saying("hang up")];
    mergeIssues({ into, fps: [other] }, actor);
    throws([{ message: "socket hang up" }, { message: "socket hang up" }]);
    await flushAll();
    const makeup = await forVigie(() => issueMakeup({ ...day, fp: into }));
    expect(makeup.says).toMatchObject([{ message: "socket hang up", part: other, n: 3 }, { message: "connect timed out", part: into, n: 1 }]);
    expect(makeup.merged).toMatchObject([{ fp: other, message: "socket hang up", events: 3, by: actor.name }]);
    splitIssue({ fp: into, part: other }, actor);
    expect(issues().map(({ message, events }) => [message, events]).toSorted()).toEqual([["connect timed out", 1], ["socket hang up", 3]]);
    expect((await forVigie(() => issuePage({ ...day, fp: other }))).errors).toBe(3);
  });

  test("a merged issue called fixed comes back when any part of it does", async () => {
    throws([{ message: "connect timed out" }, { message: "socket hang up" }]);
    const [into, other] = [saying("timed out"), saying("hang up")];
    mergeIssues({ into, fps: [other] }, actor);
    await forVigie(() => judgeIssue({ fp: other, verdict: "fixed" }, actor));
    expect(issues()).toMatchObject([{ status: "resolved" }]);
    throws([{ message: "socket hang up" }], undefined, Date.now());
    expect(issues()).toMatchObject([{ status: "open", message: "connect timed out" }]);
  });

  test("three into one, through another", () => {
    throws(["alpha", "beta", "gamma"].map((message) => ({ message })));
    const [a, b, c] = ["alpha", "beta", "gamma"].map(saying) as [string, string, string];
    mergeIssues({ into: b, fps: [a] }, actor);
    mergeIssues({ into: c, fps: [a] }, actor);
    throws([{ message: "alpha" }]);
    expect(issues()).toMatchObject([{ fingerprint: c, events: 4 }]);
    splitIssue({ fp: c, part: b }, actor);
    expect(issues().map(({ message, events }) => [message, events]).toSorted()).toEqual([["beta", 3], ["gamma", 1]]);
  });

  test("is refused between environments", () => {
    throws([{ message: "alpha" }]);
    accept("logs", { resourceLogs: [{ scopeLogs: [{ logRecords: [{ timeUnixNano: `${now}000000`, severityText: "ERROR", body: { stringValue: "beta" } }] }] }] }, { ...HERE, environment: "STG" });
    expect(() => mergeIssues({ into: saying("alpha"), fps: [saying("beta")] }, actor)).toThrow("Only issues of one environment");
  });
});

test.skipIf(!CH)("splitting gives the errors that say one thing an issue of their own, from then on", async () => {
  const at = stack("call (/app/src/api.ts:3:9)");
  throws([{ message: "answered 503", stack: at }, { message: "answered nothing", stack: at }]);
  expect(issues()).toHaveLength(1);
  const { fp } = splitIssue({ fp: issues()[0]!.fingerprint, message: "answered nothing" }, actor);
  throws([{ message: "answered nothing", stack: at }, { message: "answered 502", stack: at }]);
  expect(issues().map(({ message, events }) => [message, events]).toSorted()).toEqual([["answered 502", 3], ["answered nothing", 1]]);
  await flushAll();
  expect(await forVigie(() => issueMakeup({ ...day, fp: issues().find((issue) => issue.fingerprint !== fp)!.fingerprint }))).toMatchObject({ split: [{ fp, says: "answered nothing" }], total: 2 });
  // Merged back: they are together again, and may be split again.
  const main = issues().find((issue) => issue.fingerprint !== fp)!.fingerprint;
  mergeIssues({ into: main, fps: [fp] }, actor);
  throws([{ message: "answered nothing", stack: at }]);
  expect(issues()).toMatchObject([{ events: 5 }]);
  expect(splitIssue({ fp: main, message: "answered nothing" }, actor).fp).toBe(fp);
  expect(issues()).toHaveLength(2);
});

describe.skipIf(!CH)("a storm", () => {
  test("an app with something new in each message makes a list one can read", () => {
    const letters = (n: number) => n.toString().replace(/\d/g, (digit) => "abcdefghij"[Number(digit)]!);
    throws(Array.from({ length: 2_000 }, (_, i) => ({ message: `Token ${letters(i)} is wrong`, name: "TokenError" })));
    throws([{ message: "Token zzz is wrong", name: "TokenError" }]);
    expect(issues().length).toBeLessThanOrEqual(201);
    const rest = issues().find(({ message }) => message.startsWith("Too many kinds"))!;
    expect(issues().reduce((sum, { events }) => sum + events, 0)).toBe(2_001);
    expect(rest.events).toBeGreaterThan(1_700);
  });
});

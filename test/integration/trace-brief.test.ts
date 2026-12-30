/** Where a trace spent its time, on a real store: a small one, and one of 5,000 steps. Everything here is invented. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { traceBrief } from "../../server/api/trace-brief.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

const CH = process.env.CLICKHOUSE_URL;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const DB = "map('db.system', 'postgresql', 'db.query.text', 'SELECT \"amount\" FROM \"price\" WHERE \"id\" = $1')";
const host = (name: string) => `map('server.address', '${name}', 'url.full', 'https://${name}/v1/charges')`;
/** `at` and `ms` may be SQL of `number`. */
const put = (trace: string, id: string, parent: string, name: string, kind: string, at: string, ms: string, attrs: string, bad = "0", many = 1) =>
  exec(`INSERT INTO spans (Environment, Timestamp, TraceId, SpanId, ParentSpanId, SpanName, SpanKind, ServiceName, ServiceVersion, InstanceId, Duration, StatusCode, SpanAttributes)
    SELECT 'PRD', fromUnixTimestamp64Milli(toInt64(${NOW} + ${at})), '${trace}', ${id}, '${parent}', '${name}', '${kind}', 'shop-api', 'v7', 'api-1', toUInt64((${ms}) * 1e6), if(${bad}, 'Error', 'Ok'), ${attrs} FROM numbers(${many})`);

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  // Two queries of 100 ms side by side from 10 to 160, a call that failed, a key read once: 1 s in all.
  await put("small", "'a'", "", "POST /v1/orders", "Server", "0", "1000", "map()");
  await put("small", "concat('q', toString(number))", "a", "pg", "Client", "10 + number * 50", "100", DB, "0", 2);
  await put("small", "'p'", "a", "POST", "Client", "200", "600", host("api.paynest.example"), "1");
  await put("small", "'r'", "a", "redis", "Client", "820", "5", "map('db.system', 'redis', 'redis.command', 'GET cart:*')");
  await put("alone", "'a'", "", "tick", "Internal", "0", "3", "map()");
  // A page asks the shop twice, side by side. The first request asks the bank, and goes on for 300 ms after its answer.
  await put("page", "'page'", "", "GET /checkout", "Client", "0", "500", host("shop.example"));
  await put("page", "'one'", "page", "POST /v1/orders", "Server", "20", "200", "map()");
  await put("page", "'inner'", "one", "charge", "Internal", "25", "100", "map()");
  await put("page", "'bank'", "inner", "POST", "Client", "30", "80", host("api.paynest.example"));
  await put("page", "'mail'", "one", "POST", "Client", "200", "320", host("mail.example"));
  await put("page", "'late'", "one", "POST", "Client", "400", "90", host("late.example"));
  await put("page", "'two'", "page", "GET /v1/cart", "Server", "20", "400", "map()");
  await put("page", "'read'", "two", "pg", "Client", "30", "300", DB);
  // An import: a step of its own code around each query, and thirty hosts.
  await put("huge", "'a'", "", "import.products", "Internal", "0", "60000", "map()");
  await put("huge", "concat('s', toString(number))", "a", "row", "Internal", "number * 20", "15", "map()", "0", 1969);
  await put("huge", "concat('q', toString(number))", "a", "pg", "Client", "number * 15", "10", DB, "0", 3000);
  await put("huge", "concat('h', toString(number))", "a", "POST", "Client", "50000 + number * 10", "20 + number", "map('server.address', concat('host-', toString(number), '.example'))", "0", 30);
}, 60_000);
afterAll(async () => { if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

describe.skipIf(!CH)("a trace in brief", () => {
  test("its time by what took it, a provider by its host, the longest first", async () => {
    const { lasted, steps, calls, own, kinds, repeated, longest } = await traceBrief({ id: "small" });
    expect({ lasted, steps, calls }).toEqual({ lasted: 1000, steps: 5, calls: 4 });
    // The two queries overlap: together they took 150 ms on the clock, not 200.
    expect(kinds).toEqual([
      { kind: "provider", host: "api.paynest.example", calls: 1, bad: 1, ms: 600 },
      { kind: "database", host: "", calls: 2, bad: 0, ms: 150 },
      { kind: "cache", host: "", calls: 1, bad: 0, ms: 5 },
    ]);
    expect(own).toBeCloseTo(245, 3);
    expect(repeated).toEqual({ kind: "database", name: "SELECT price", statement: 'SELECT "amount" FROM "price" WHERE "id" = $1', times: 2, ms: 150 });
    expect(longest).toEqual({ kind: "provider", step: "p", name: "paynest.example /v1/charges", ms: 600, bad: true });
  });

  test("one that calls nothing is all its own code, and one that is gone says so", async () => {
    expect(await traceBrief({ id: "alone" })).toEqual({ id: "alone", lasted: 3, steps: 1, calls: 0, own: 3, kinds: [], repeated: null, longest: null });
    await expect(traceBrief({ id: "never" })).rejects.toThrow("This trace is gone");
  });

  test("of a request inside a trace it is what is inside that request, and no longer than it", async () => {
    for (const span of ["one", "inner", "bank"]) {
      const { lasted, steps, calls, kinds, longest } = await traceBrief({ id: "page", span });
      expect({ lasted, steps, calls, kinds, longest: longest?.step }).toEqual({ lasted: 200, steps: 4, calls: 2, longest: "bank", kinds: [{ kind: "provider", host: "api.paynest.example", calls: 1, bad: 0, ms: 80 }, { kind: "provider", host: "mail.example", calls: 1, bad: 0, ms: 20 }] });
    }
    expect((await traceBrief({ id: "page", span: "two" })).kinds).toEqual([{ kind: "database", host: "", calls: 1, bad: 0, ms: 300 }]);
    // Of no request, or of one that Vigie does not have: the trace.
    for (const span of ["page", "gone", undefined]) expect((await traceBrief({ id: "page", span })).lasted).toBe(520);
  });

  test("5,000 steps are no more to send than fifty", async () => {
    const brief = await traceBrief({ id: "huge" });
    expect(await traceBrief({ id: "huge", span: "q7" })).toEqual(brief);
    expect({ steps: brief.steps, calls: brief.calls, kinds: brief.kinds.length }).toEqual({ steps: 5000, calls: 3030, kinds: 31 });
    expect(brief.kinds[0]).toMatchObject({ kind: "database", calls: 3000, ms: 30_000 });
    expect(brief.repeated).toMatchObject({ times: 3000 });
    expect(brief.kinds.every(({ ms }) => ms <= brief.lasted)).toBe(true);
    expect(JSON.stringify(brief).length).toBeLessThan(3500);
  });
});

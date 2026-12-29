import { beforeAll, describe, expect, test } from "bun:test";
import { traceApart, traceField } from "../../server/api/trace-list.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

/** Six thousand requests, of which those with a large basket are slow. Everything here is invented. */
const CH = process.env.CLICKHOUSE_URL;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const window = { env: "PRD", from: NOW - 3_600_000, to: NOW };

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await exec(`INSERT INTO spans (Environment, Timestamp, TraceId, SpanId, ParentSpanId, SpanName, SpanKind, ServiceName, ServiceVersion, InstanceId, Duration, StatusCode, StatusMessage, SpanAttributes)
    SELECT 'PRD', toDateTime64(${NOW / 1000 - 3000}, 3) + number / 3, concat('basket', toString(number)), 'a', '', 'POST /v1/basket', 'Server', 'shop-api', 'v7', concat('api-', toString(number % 3)), (if(number % 20 = 0, 900, 30) + number % 7) * 1000000, 'Ok', '',
      map('http.route', '/v1/basket', 'basket.lines', toString(if(number % 20 = 0, 60 + number % 37, number % 25)), 'durationMs', toString(if(number % 20 = 0, 900, 30)), 'request.size', toString(number % 4001)) FROM numbers(6000)`);
}, 60_000);

describe.skipIf(!CH)("what sets the slow ones apart", () => {
  test("a number says from where on, and how long they took is not a reason", async () => {
    const { traces, apart } = await traceApart({ ...window, box: { ...window, least: 500, most: 10_000 } });
    expect(traces).toBe(300);
    expect(apart).toEqual([{ field: "basket.lines", label: "basket.lines", value: ">=60", said: ">=60", inside: 1, others: 0 }]);
  });
  test("pressing it keeps those", async () => {
    expect((await traceField({ ...window, q: "basket.lines:>=60" })).sums.all.traces).toBe(300);
    // Those without the field are not "less than 3".
    expect((await traceField({ ...window, q: "nothing.here:<=3" })).sums.all.traces).toBe(0);
  });
});

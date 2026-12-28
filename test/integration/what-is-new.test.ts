/** What is new in each sending of a metric that counts since the start of its app: when it arrives, after a restart of the app or of Vigie, by the hour, and in a store from before. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { describe as asJson } from "../../server/builder/collect.ts";
import { field, metric, type Question } from "../../server/builder/index.ts";
import { type Data } from "../../sdk/json/index.ts";
import { reading } from "../../server/access/reading.ts";
import { metricSeries } from "../../server/api/metrics.ts";
import { config } from "../../server/config.ts";
import { accept, flushAll, learnLastTotals } from "../../server/ingest/pipeline.ts";
import { handleIngest } from "../../server/ingest/routes.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { createToken } from "../../server/state/tokens.ts";
import { startAccounts } from "../support/new-server.ts";
import { answer } from "../../server/query/index.ts";
import { migrate } from "../../server/schema.ts";
import { upgradeTotals } from "../support/totals.ts";

const MINUTE = 60_000;
const now = Math.floor(Date.now() / MINUTE) * MINUTE;
const nano = (at: number) => `${at}000000`;
const values = (all: Record<string, string>) => Object.entries(all).map(([key, value]) => ({ key, value: { stringValue: value } }));

type Point = { ago: number; value: number; /** Minutes ago. */ start: number; page?: string };
const STEPS = [10, 20, 50];
const point = ({ ago, start, page = "/" }: Point) => ({ timeUnixNano: nano(now - ago * MINUTE), startTimeUnixNano: nano(now - start * MINUTE), attributes: values({ page }) });
const from = (instance: string, metrics: object[]) => accept("metrics", { resourceMetrics: [{ resource: { attributes: values({ "service.name": "web", ...(instance && { "service.instance.id": instance }) }) }, scopeMetrics: [{ metrics }] }] });
const counter = (name: string, points: Point[], instance = name) => from(instance, points.map((one) => ({ name, unit: "orders", sum: { isMonotonic: true, aggregationTemporality: 2, dataPoints: [{ ...point(one), asDouble: one.value }] } })));
/** All of them at 15. */
const histogram = (name: string, points: Point[], instance = name) => from(instance, points.map((one) => ({ name, unit: "ms", histogram: { aggregationTemporality: 2, dataPoints: [{ ...point(one), count: one.value, sum: one.value * 15, bucketCounts: [0, one.value, 0, 0], explicitBounds: STEPS }] } })));

const ask = async (question: Question, minutes: number): Promise<Data> => {
  const { query: asked, ...vocabulary } = asJson(question);
  const told = await answer(asked, { vocabulary, environment: "DEV", time: { from: now - minutes * MINUTE, to: now + 1, now }, reads: "everything", sees: { people: "shown", sql: true } });
  if (told.state !== "measured") throw new Error(JSON.stringify(told));
  return told.data;
};
const value = field.number("metric.value");
const added = async (name: string, minutes = 60) => (await ask(metric(name, { value }).sum("value"), minutes) as { value: number }).value;
const counted = async (name: string, minutes = 60) => (await ask(metric(name).count(), minutes) as { value: number }).value;
const drawn = async (question: Question, minutes: number) => { const data = await ask(question, minutes); return data.shape === "time" ? data.series.map(({ points }) => points.reduce((sum, { value }) => sum + (value ?? 0), 0)) : []; };

describe.skipIf(!process.env.CLICKHOUSE_URL)("what is new in a metric", () => {
  beforeAll(async () => { await startAccounts(config.environments); await migrate(); }, 60_000);
  afterAll(() => exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false }));

  // First of all: the others say something of the last hour.
  test("Vigie was away for the night, and what was counted meanwhile is not lost", async () => {
    counter("night", [{ ago: 500, value: 1000, start: 6000 }, { ago: 490, value: 1010, start: 6000 }]);
    await flushAll();
    await learnLastTotals();
    counter("night", [{ ago: 2, value: 1500, start: 6000 }]);
    await flushAll();
    expect(await added("night", 600)).toBe(500);
  });

  test("a page cannot send how much it counted since it was opened, and is told", async () => {
    Object.assign(config.ingest, { requireKey: true });
    const key = createToken({ kind: "browser", name: "shop-web", environment: "DEV", sites: ["https://shop.example"] }).secret;
    const sent = (temporality: number) => handleIngest(new Request("http://127.0.0.1/v1/metrics", { method: "POST", headers: { authorization: `Bearer ${key}`, origin: "https://shop.example", "content-type": "application/json" }, body: JSON.stringify({ resourceMetrics: [{ resource: { attributes: values({ "service.name": "shop-web" }) }, scopeMetrics: [{ metrics: [{ name: "from.page", sum: { isMonotonic: true, aggregationTemporality: temporality, dataPoints: [{ ...point({ ago: 1, value: 1, start: 2 }), asDouble: 4 }] } }] }] }] }) }));
    const told = await sent(2);
    expect([told!.status, await told!.json()]).toEqual([200, { partialSuccess: { rejectedDataPoints: "1", errorMessage: expect.stringContaining("delta") } }]);
    expect(await (await sent(1))!.json()).toEqual({ partialSuccess: {} });
    Object.assign(config.ingest, { requireKey: false });
    await flushAll();
    expect(await query<{ value: number }>("SELECT Value AS value FROM metrics_sum WHERE MetricName LIKE '%from.page'")).toEqual([{ value: 4 }]);
  });

  test("a restart under the same name is one, whether it counted less by then or already more", async () => {
    counter("restart.less", [{ ago: 10, value: 5, start: 11 }, { ago: 9, value: 3, start: 9.5 }]);
    counter("restart.more", [{ ago: 10, value: 5, start: 11 }, { ago: 9, value: 7, start: 9.5 }]);
    histogram("restart.more.ms", [{ ago: 10, value: 5, start: 11 }, { ago: 9, value: 7, start: 9.5 }]);
    await flushAll();
    expect([await added("restart.less"), await added("restart.more"), await counted("restart.more.ms")]).toEqual([8, 12, 12]);
  });

  test("the first of a label counts, for an app that sends when it started and not when the label did", async () => {
    const old = [50, 40, 30, 20, 10].map((ago) => ({ ago, value: 100, start: 600 }));
    counter("errors", [...old, ...[30, 20, 10].map((ago) => ({ ago, value: 1, start: 600, page: "/new" }))]);
    await flushAll();
    expect(await added("errors")).toBe(1);
  });

  test("the first of a metric counts too, when the app was heard since it started", async () => {
    counter("visits", [30, 20, 10].map((ago) => ({ ago, value: 9, start: 31 })), "shop-1");
    counter("first.order", [{ ago: 10, value: 1, start: 31 }], "shop-1");
    // Heard in the middle of its life, for a few minutes: this may have been counted for days.
    counter("visits", [14, 12].map((ago) => ({ ago, value: 9000, start: 9000 })), "shop-2");
    counter("old.orders", [{ ago: 10, value: 5000, start: 9000 }], "shop-2");
    await flushAll();
    expect([await added("first.order"), await added("old.orders")]).toEqual([1, 0]);
  });

  test("an app that sends every 15 minutes, over the hour and over the 5 minutes of an alert", async () => {
    counter("rare", [45, 30, 15, 0].map((ago, i) => ({ ago, value: (i + 1) * 100, start: 6000 })));
    await flushAll();
    expect([await added("rare"), await added("rare", 5)]).toEqual([300, 100]);
  });

  test("what comes twice or late is counted once", async () => {
    counter("late", [{ ago: 10, value: 5, start: 11 }, { ago: 8, value: 9, start: 11 }, { ago: 9, value: 7, start: 11 }, { ago: 8, value: 9, start: 11 }]);
    await flushAll();
    expect(await added("late")).toBe(9);
  });

  test("what was counted while Vigie was stopped is not lost", async () => {
    counter("over.a.stop", [{ ago: 10, value: 5, start: 6000 }, { ago: 9, value: 7, start: 6000 }]);
    histogram("over.a.stop.ms", [{ ago: 10, value: 5, start: 6000 }, { ago: 9, value: 7, start: 6000 }]);
    await flushAll();
    const learning = learnLastTotals();
    // It arrives before the last ones are read back, and waits for them.
    counter("over.a.stop", [{ ago: 5, value: 10, start: 6000 }]);
    histogram("over.a.stop.ms", [{ ago: 5, value: 10, start: 6000 }]);
    await learning;
    await flushAll();
    expect([await added("over.a.stop"), await counted("over.a.stop.ms")]).toEqual([5, 5]);
  });

  test("hours that are summed up say what the sendings say", async () => {
    const day = Array.from({ length: 1500 }, (_, i) => 1500 - i);
    // 3 more each minute on one page and 1 on the other, by two processes.
    for (const instance of ["w-1", "w-2"]) for (const [page, by] of [["/", 3], ["/pay", 1]] as const) {
      counter("sold", day.map((ago) => ({ ago, value: (1501 - ago) * by, start: 1501, page })), instance);
      histogram("took", day.map((ago) => ({ ago, value: (1501 - ago) * by, start: 1501, page })), instance);
    }
    await flushAll();
    const page = field.text("page");
    const [sold, took] = [metric("sold", { value, page }), metric("took", { page })];
    // A day and some, cut where no hour is whole. By the hour it is read from the hours, by ten minutes from the sendings.
    const minutes = 24 * 60 + 17;
    const first = now - minutes * MINUTE;
    const each = day.filter((ago) => now - ago * MINUTE >= first).length;
    expect(await ask(sold.sum("value").by("page"), minutes)).toMatchObject({ groups: [{ by: { page: "/" }, value: each * 6 }, { by: { page: "/pay" }, value: each * 2 }] });
    expect(await drawn(sold.sum("value").over("1h"), minutes)).toEqual([each * 8]);
    expect(await drawn(sold.sum("value").over("10m"), minutes)).toEqual([each * 8]);
    expect(await ask(took.count(), minutes)).toMatchObject({ value: each * 8 });
    expect(await drawn(took.where({ page: "/pay" }).count().over("1h"), minutes)).toEqual([each * 2]);
    expect(await drawn(took.where({ page: "/pay" }).count().over("10m"), minutes)).toEqual([each * 2]);
    expect(await ask(took.avg("value"), minutes)).toMatchObject({ value: 15 });
    expect((await ask(took.p95("value"), minutes) as { value: number }).value).toBeWithin(19, 20);
    // Where a counter stands is still what was sent.
    expect(await ask(sold.max("value"), minutes)).toMatchObject({ value: 4500 });
    const series = await reading("everything", () => metricSeries({ env: "DEV", from: first, to: now, name: "sold", type: "Sum", agg: "sum", groupBy: "page" }));
    expect(series.filter(({ series }) => series === "/pay").reduce((sum, { v }) => sum + v, 0)).toBe(each * 2);
  });

  test("a store from before is worked out once, and says what arriving would have", async () => {
    const random = ((seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647)(7);
    for (let process = 0; process < 12; process++) {
      let start = 400 + Math.floor(random() * 4000);
      const totals = new Map<string, number>();
      const sent: { name: string; point: Point }[] = [];
      for (let ago = 400; ago > 0; ago--) {
        if (random() < 0.01) { start = ago + 0.5; totals.clear(); }
        for (const page of ["/", "/cart", "/pay"]) if (random() < 0.05 || totals.has(page)) totals.set(page, (totals.get(page) ?? 0) + Math.floor(random() * 3));
        // Some sendings are lost on the way.
        if (random() < 0.9) for (const [page, value] of totals) sent.push({ name: "mixed", point: { ago, value, start, page } });
      }
      counter("mixed", sent.map(({ point }) => point), `p-${process}`);
      histogram("mixed.ms", sent.map(({ point }) => point), `p-${process}`);
    }
    await flushAll();
    const counters = "SELECT cityHash64(Attributes) AS series, toString(TimeUnix) AS at, Value AS total, Added AS new FROM metrics_sum WHERE MetricName = 'mixed' ORDER BY series, at";
    const histograms = "SELECT cityHash64(Attributes) AS series, toString(TimeUnix) AS at, Holds AS holds, NewCount AS count, NewSum AS sum, NewCounts AS counts FROM metrics_histogram WHERE MetricName = 'mixed.ms' ORDER BY series, at";
    const hours = "SELECT Hour, cityHash64(Attributes) AS series, sum(Added) AS added, sum(Sendings) AS sendings FROM metrics_sum_1h WHERE MetricName = 'mixed' GROUP BY Hour, series ORDER BY Hour, series";
    const steps = "SELECT Hour, cityHash64(Attributes) AS series, sum(Count) AS n, sum(Sum) AS s, sumForEachMerge(Counts) AS c FROM metrics_histogram_1h WHERE MetricName = 'mixed.ms' GROUP BY Hour, series ORDER BY Hour, series";
    const all = () => Promise.all([counters, histograms, hours, steps].map((sql) => query(sql)));
    const arrived = await all();
    expect(arrived[0]!.length).toBeGreaterThan(5_000);
    // As the upgrade finds it: nobody said what is new, and there are no hours.
    for (const table of ["metrics_sum_1h", "metrics_histogram_1h"]) await exec(`TRUNCATE TABLE ${table}`);
    await exec("ALTER TABLE metrics_sum UPDATE Added = 0 WHERE 1 SETTINGS mutations_sync = 1");
    await exec("ALTER TABLE metrics_histogram UPDATE Holds = 0, NewCount = 0, NewSum = 0, NewCounts = [] WHERE 1 SETTINGS mutations_sync = 1");
    await upgradeTotals();
    expect(await all()).toEqual(arrived);
    // One that stopped halfway begins again.
    await upgradeTotals();
    expect(await all()).toEqual(arrived);
  }, 60_000);

  test("forty series over a week fit in the memory of one question", async () => {
    const [series, minutes] = [40, 7 * 1440];
    for (let day = 0; day < 7; day++)
      await exec(`INSERT INTO metrics_histogram (TimeUnix, MetricName, MetricUnit, ServiceName, Environment, Attributes, Count, Sum, BucketCounts, ExplicitBounds, AggregationTemporality)
        SELECT fromUnixTimestamp64Milli(toInt64(${now} - (${day * 1440} + intDiv(number, ${series})) * ${MINUTE})), 'wide', 'ms', 'web', 'DEV', map('page', toString(number % 20), 'service.instance.id', concat('w-', toString(intDiv(number % ${series}, 20)))),
          (${minutes} - ${day * 1440} - intDiv(number, ${series})) * 15 AS n, n * 10, arrayMap(i -> toUInt64(intDiv(n, 15)), range(15)), arrayMap(i -> i * 10., range(14)), 2 FROM numbers(${1440 * series})`);
    await upgradeTotals();
    const started = performance.now();
    expect(await ask(metric("wide").count(), minutes)).toMatchObject({ value: (minutes - 1) * series * 15 });
    expect(await ask(metric("wide").p95("value").over("1h"), minutes)).toMatchObject({ shape: "time" });
    expect((await reading("everything", () => metricSeries({ env: "DEV", from: now - minutes * MINUTE, to: now, name: "wide", type: "Histogram", agg: "p95" }))).length).toBeGreaterThan(50);
    expect(performance.now() - started).toBeLessThan(8_000);
  }, 120_000);

  test("the power went as a day took the place of the one before, and both are there: each sending counts once", async () => {
    histogram("cut.ms", [{ ago: 3000, value: 5, start: 3001 }, { ago: 2999, value: 9, start: 3001 }]);
    counter("cut", [{ ago: 3000, value: 5, start: 3001 }, { ago: 2999, value: 9, start: 3001 }]);
    await flushAll();
    const rows = (table: string, name: string) => query<{ n: number }>(`SELECT count() AS n FROM ${table} WHERE MetricName = '${name}'`).then(([row]) => row!.n);
    for (const table of ["metrics_histogram", "metrics_sum"]) await exec(`INSERT INTO ${table} SELECT * FROM ${table} WHERE MetricName LIKE 'cut%'`);
    expect([await rows("metrics_histogram", "cut.ms"), await rows("metrics_sum", "cut")]).toEqual([4, 4]);
    await upgradeTotals();
    expect([await rows("metrics_histogram", "cut.ms"), await rows("metrics_sum", "cut")]).toEqual([2, 2]);
    expect([await counted("cut.ms", 6000), await added("cut", 6000)]).toEqual([9, 9]);
  }, 60_000);
});

/** Histograms and counters, sent as apps send them and asked as everything else is. The numbers are invented; what they were made of is known, so every answer can be checked. */
import { beforeAll, describe, expect, test } from "bun:test";
import { describe as asJson } from "../../server/builder/collect.ts";
import { field, metric, type Question } from "../../server/builder/index.ts";
import { type DataOf } from "../../server/builder/query.ts";
import { type Answer } from "../../sdk/json/index.ts";
import { reading } from "../../server/access/reading.ts";
import { metricSeries } from "../../server/api/metrics.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { answer } from "../../server/query/index.ts";
import { READS } from "../../server/mcp/catalogue/reads.ts";
import { type Call } from "../../server/mcp/tool.ts";
import { migrate } from "../../server/schema.ts";

const MINUTE = 60_000;
const now = Math.floor(Date.now() / MINUTE) * MINUTE;
const nano = (at: number) => `${at}000000`;
const values = (attributes: Record<string, string>) => Object.entries(attributes).map(([key, value]) => ({ key, value: { stringValue: value } }));

type Sending = { at: number; of: readonly number[]; page?: string; start?: number };
/** What a client library makes of the values it was given. */
function point({ at, of, page = "/", start }: Sending, steps: readonly number[], ends: boolean) {
  const bucketCounts = Array<number>(steps.length + 1).fill(0);
  for (const value of of) bucketCounts[steps.filter((step) => value > step).length]!++;
  return { timeUnixNano: nano(at), startTimeUnixNano: nano(start ?? at - MINUTE), count: String(of.length), sum: of.reduce((sum, value) => sum + value, 0), bucketCounts: bucketCounts.map(String), explicitBounds: steps, attributes: values({ page }), ...(ends && { min: Math.min(...of), max: Math.max(...of) }) };
}
const send = (name: string, service: string, steps: readonly number[], aggregationTemporality: number | string, sendings: readonly Sending[], { ends = true, unit = "ms" } = {}) =>
  accept("metrics", { resourceMetrics: [{ resource: { attributes: values({ "service.name": service }) }, scopeMetrics: [{ metrics: [{ name, unit, histogram: { aggregationTemporality, dataPoints: sendings.map((one) => point(one, steps, ends)) } }] }] }] }, HERE);

const count = (name: string, aggregationTemporality: number, dataPoints: { at: number; value: number; start?: number; page?: string }[], isMonotonic = true) =>
  accept("metrics", { resourceMetrics: [{ resource: { attributes: values({ "service.name": "web" }) }, scopeMetrics: [{ metrics: [{ name, unit: "orders", sum: { isMonotonic, aggregationTemporality, dataPoints: dataPoints.map(({ at, value, start, page = "/" }) => ({ timeUnixNano: nano(at), ...(start && { startTimeUnixNano: nano(start) }), asDouble: value, attributes: values({ page }) })) } }] }] }] }, HERE);

const DELTA = 1;
const TOTAL = 2;
const TENS = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
const FIFTIES = [50, 100, 150, 200];
const upTo = (count: number, from = 1) => Array.from({ length: count }, (_, i) => from + i);

const ask = <Q extends Question>(question: Q, from = now - 60 * MINUTE) => {
  const { query, ...vocabulary } = asJson(question);
  return answer(query, { vocabulary, environment: "DEV", time: { from, to: now + 1, now }, reads: "everything", sees: { people: "shown", sql: true } }) as Promise<Answer<DataOf<Q>>>;
};
const data = async <Q extends Question>(question: Q, from?: number): Promise<DataOf<Q>> => {
  const told = await ask(question, from);
  if (told.state !== "measured") throw new Error(JSON.stringify(told));
  return told.data;
};
const render = metric("page.render", { page: field.text("page") });
const total = metric("page.total");

describe.skipIf(!process.env.CLICKHOUSE_URL)("metrics that hold many", () => {
  beforeAll(async () => {
    await migrate();
    // 1 to 200 ms on one page, by an app with fine steps and another with coarse ones.
    send("page.render", "web", TENS, DELTA, [{ at: now - 5 * MINUTE, of: upTo(200) }]);
    send("page.render", "edge", FIFTIES, "AGGREGATION_TEMPORALITY_DELTA", [{ at: now - 4 * MINUTE, of: upTo(200) }, { at: now - 3 * MINUTE, of: [900], page: "/slow" }]);
    // The usual way of OpenTelemetry: all since the start, again at each sending. It restarts once.
    const first = upTo(100);
    const start = now - 9 * MINUTE;
    send("page.total", "web", TENS, TOTAL, [
      { at: now - 8 * MINUTE, of: first, start },
      { at: now - 7 * MINUTE, of: first, start },
      { at: now - 6 * MINUTE, of: [...first, ...upTo(10, 151)], start },
      { at: now - 5 * MINUTE, of: [42], start: now - 5.5 * MINUTE },
    ]);
    // It started long before the period: how much of its first sending is new, nobody can say.
    send("page.old", "web", TENS, TOTAL, [{ at: now - 8 * MINUTE, of: upTo(150), start: now - 9000 * MINUTE }, { at: now - 7 * MINUTE, of: [...upTo(150), 20, 20], start: now - 9000 * MINUTE }]);
    send("page.bare", "web", [], DELTA, [{ at: now - 5 * MINUTE, of: [10, 20, 60] }], { ends: false });
    send("page.seconds", "web", [0.1, 0.5, 1], DELTA, [{ at: now - 5 * MINUTE, of: [0.2, 0.4] }], { unit: "s" });
    const [fresh, old] = [now - 9 * MINUTE, now - 9000 * MINUTE];
    count("orders.total", TOTAL, [{ at: now - 8 * MINUTE, value: 3, start: fresh }, { at: now - 7 * MINUTE, value: 3, start: fresh }, { at: now - 6 * MINUTE, value: 10, start: fresh }, { at: now - 5 * MINUTE, value: 2, start: now - 5.5 * MINUTE }]);
    count("orders.total", TOTAL, [{ at: now - 8 * MINUTE, value: 5000, start: old, page: "/b2b" }, { at: now - 7 * MINUTE, value: 5004, start: old, page: "/b2b" }]);
    count("orders.each", DELTA, [{ at: now - 8 * MINUTE, value: 3 }, { at: now - 7 * MINUTE, value: 4 }]);
    // It goes up and down: a level, whatever its sort.
    count("orders.open", TOTAL, [{ at: now - 8 * MINUTE, value: 12, start: old }, { at: now - 7 * MINUTE, value: 9, start: old }], false);
    // One process that runs for days and sends all it counts each minute: the first order of a new region is new.
    const days = (region: string, value: number, at: number) => accept("metrics", { resourceMetrics: [{ resource: { attributes: values({ "service.name": "till", "service.instance.id": "till-1" }) }, scopeMetrics: [{ metrics: [{ name: "till.sold", sum: { isMonotonic: true, aggregationTemporality: TOTAL, dataPoints: [{ timeUnixNano: nano(at), startTimeUnixNano: nano(old), asDouble: value, attributes: values({ region }) }] } }] }] }] });
    for (const at of [66, 64, 62, 5]) days("eu", 900, now - at * MINUTE);
    days("us", 1, now - 5 * MINUTE);
    days("us", 3, now - 4 * MINUTE);
    await flushAll();
  }, 60_000);

  test("percentiles, whatever steps each app has", async () => {
    const of = async (question: Question) => (await data(question) as { value: number }).value;
    const all = render.where({ page: "/" });
    expect(await of(all.p50("value"))).toBeWithin(98, 103);
    expect(await of(all.p95("value"))).toBeWithin(188, 192);
    expect(await of(all.p99("value"))).toBeWithin(196, 200);
  });
  test("what a histogram says exactly stays exact", async () => {
    expect(await data(render.where({ page: "/" }).avg("value"))).toEqual({ shape: "one", value: 100.5, of: 400 });
    expect(await data(render.count())).toEqual({ shape: "one", value: 401, of: 401 });
    expect(await data(render.min("value"))).toMatchObject({ value: 1 });
    expect(await data(render.max("value").by("page"))).toEqual({ shape: "groups", groups: [{ by: { page: "/slow" }, value: 900, of: 1 }, { by: { page: "/" }, value: 200, of: 400 }], more: false });
  });
  test("a share of the values, and a condition on them", async () => {
    expect((await data(render.where({ page: "/" }).share({ value: { atMost: 100 } }))).value).toBeWithin(49, 51);
    const slow = await data(render.where({ value: { above: 100 } }).avg("value"));
    // The average of the whole sending would be under 100, which no slow one is.
    expect(slow.value).toBeWithin(150, 154);
  });
  test("counted since the start, each measure counts once", async () => {
    expect(await data(total.count())).toMatchObject({ value: 111 });
    expect((await data(total.avg("value"))).value).toBeCloseTo((5050 + 1555 + 42) / 111, 6);
    const { series } = await data(total.count().over("1m"));
    expect(series[0]!.points.filter(({ value }) => value).map(({ at, value }) => [Math.round((now - at) / MINUTE), value])).toEqual([[8, 100], [6, 10], [5, 1]]);
  });
  test("what an app counted before the period is not new", async () => {
    expect(await data(metric("page.old").count())).toMatchObject({ value: 2 });
    // Its last sending is a little before the period, and still says what is new.
    expect(await data(metric("page.old").count(), now - 7.5 * MINUTE)).toMatchObject({ value: 2 });
  });
  test("without steps, only its average is known", async () => {
    expect(await data(metric("page.bare").avg("value"))).toMatchObject({ value: 30, of: 3 });
    expect(await data(metric("page.bare").p95("value"))).toMatchObject({ value: 30 });
  });
  test("a list has one row for each sending", async () => {
    const { rows } = await data(render.rows("page", "value"));
    expect(rows.map(({ page, value }) => [page, value])).toEqual([["/slow", 900], ["/", 100.5], ["/", 100.5]]);
  });

  test("a counter adds up to what was counted, not to its totals one after the other", async () => {
    const amount = field.number("metric.value");
    const orders = metric("orders.total", { page: field.text("page"), value: amount });
    expect((await data(orders.sum("value").by("page")) as { groups: unknown }).groups).toEqual([{ by: { page: "/" }, value: 12, of: 4 }, { by: { page: "/b2b" }, value: 4, of: 2 }]);
    expect(await data(metric("orders.each", { value: amount }).sum("value"))).toMatchObject({ value: 7 });
    // The same, with nothing said of its value.
    expect(await data(metric("orders.each").sum("value"))).toMatchObject({ value: 7 });
    // A sum that also goes down is a level.
    expect(await ask(metric("orders.open").sum("value"))).toMatchObject({ state: "no data", because: "not recorded" });
    // Where it stands is still what it said.
    expect(await data(orders.max("value"))).toMatchObject({ value: 5004 });
    expect(await data(metric("orders.open").max("value"))).toMatchObject({ value: 12 });
  });

  test("the first total of something new counts, when its app was already heard without it", async () => {
    const sold = metric("till.sold", { region: field.text("region") });
    expect(await data(sold.sum("value").by("region"))).toMatchObject({ groups: [{ by: { region: "us" }, value: 3 }, { by: { region: "eu" }, value: 0 }] });
    // Whatever the period: it was worked out when it came.
    expect(await data(sold.sum("value"), now - 5.5 * MINUTE)).toMatchObject({ value: 3 });
  });

  test("an agent reads how much a counter added, and where a level stands", async () => {
    const tool = READS.find(({ name }) => name === "metrics.read")!;
    const call = { environment: "DEV", from: now - 60 * MINUTE, to: now, limit: 20 } as Call;
    const read = (name: string) => reading("everything", () => tool.run({ name } as never, call));
    expect(await read("orders.total")).toMatchObject({ data: [{ series: "web", added: 16, mostAtOnce: 7 }], understood: expect.stringContaining("how much was added") });
    expect(await read("orders.open")).toMatchObject({ data: [{ series: "web", latest: 9, highest: 12 }] });
  });

  test("an agent, and a page that is sent, read the same numbers", async () => {
    const read = async (asked: { name: string; type: string; agg: string; groupBy?: string; filters?: Record<string, string> }) => (await reading("everything", () => metricSeries({ env: "DEV", from: now - 60 * MINUTE, to: now, ...asked }))).map(({ series, v }) => [series, v] as const);
    const slow = await read({ name: "page.render", type: "Histogram", agg: "p95", groupBy: "service.name", filters: { page: "/" } });
    expect(slow.map(([service]) => service).toSorted()).toEqual(["edge", "web"]);
    for (const [, value] of slow) expect(value).toBeWithin(186, 194);
    expect((await read({ name: "page.total", type: "Histogram", agg: "count" })).reduce((all, [, value]) => all + Number(value), 0)).toBe(111);
    expect((await read({ name: "orders.total", type: "Sum", agg: "rate", filters: { page: "/" } })).reduce((all, [, value]) => all + value, 0)).toBe(12);
    await expect(read({ name: "page.render", type: "Histogram", agg: "latest" })).rejects.toThrow("A histogram has no latest.");
  });
});

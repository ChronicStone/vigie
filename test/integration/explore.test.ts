/** Explore on a real store: an hour of a small shop whose checkout breaks at the end. Everything here is invented. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { AskJson } from "../../sdk/json/index.ts";
import { type AlertRule } from "../../sdk/v1.ts";
import { localAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { alertTargets } from "../../server/api/alerts.ts";
import { tilesOf } from "../../server/boards/board.ts";
import { metricsHere } from "../../server/boards/catalog.ts";
import { dashboard } from "../../server/api/dashboards.ts";
import { explore, exploreAsk, exploreKept, exploreValues, keepQuestion } from "../../server/api/explore.ts";
import { dropSavedView } from "../../server/api/saved-views.ts";
import { type Actor } from "../../server/api/http.ts";
import { providerBoard } from "../../server/api/providers.ts";
import { config } from "../../server/config.ts";
import { runConsole } from "../../server/api/metrics.ts";
import { checkTypedRule } from "../../server/api/reliability.ts";
import { type Watched, valueNow, valuesOver } from "../../server/definitions/watching.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { upgradeTotals } from "../support/totals.ts";

const CH = process.env.CLICKHOUSE_URL;
const HOUR = 3_600_000;
const NOW = Math.floor(Date.now() / 600_000) * 600_000;
const hours = { env: "PRD", from: NOW - 2 * HOUR, to: NOW };
const by: Actor = { id: "ada", name: "Ada", through: "app", access: localAccess() };
const as = <T>(run: () => T) => reading("everything", run);

const time = (at: number) => `'${new Date(at).toISOString().slice(0, 23).replace("T", " ")}'`;
const line = (at: number, service: string, fields: Record<string, string | number>) => `(${time(at)}, 'PRD', '${service}', 'v7', map(${Object.entries(fields).flatMap(([key, value]) => [`'${key}'`, `'${value}'`]).join(", ")}))`;
const request = (at: number, method: string, route: string, status: number, ms: number) => line(at, "shop-api", { method, "route.pattern": route, status, durationMs: ms, outcome: status >= 500 ? "failed" : "succeeded" });
const task = (at: number, kind: string, outcome: string, waited: number) => line(at, "shop-worker", { "task.kind": kind, operation: `task.${kind}`, outcome, durationMs: 100, "task.waitMs": waited });
type Named = { show: string; only?: Record<string, string>; by?: string; against?: "day" | "week" };
const splitsOf = ({ metrics }: Awaited<ReturnType<typeof metricsHere>>, key: string) => metrics.find((one) => one.key === key)!.fields.filter(({ use }) => use === "split").map(({ id }) => id);
const minutes = (count: number, before = 0) => Array.from({ length: count }, (_, i) => NOW - before - (i + 1) * 60_000 + 30_000);

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  const lines = [
    // Four carts a minute, and as many a day before.
    ...[0, 24 * HOUR].flatMap((before) => minutes(120, before)).flatMap((at) => [1, 2, 3, 4].map((n) => request(at + n, "GET", "/cart", 200, 40))),
    // One checkout a minute. In the last twenty minutes, it breaks and takes ten times longer.
    ...minutes(120).map((at) => request(at, "POST", "/checkout", at > NOW - 20 * 60_000 ? 500 : 200, at > NOW - 20 * 60_000 ? 3000 : 300)),
    ...minutes(60).map((at, i) => task(at, i % 2 ? "receipt.send" : "stock.count", i % 6 === 1 ? "failed" : "succeeded", i % 2 ? 900 : 20)),
  ];
  await exec(`INSERT INTO logs (Timestamp, Environment, ServiceName, ServiceVersion, LogAttributes) VALUES ${lines.join(", ")}`);
  // A test place where jobs try again, a cache sits beside the providers, and one provider's client sends no status.
  const tries = ["succeeded", "succeeded", "succeeded", "failed:RETRY", "failed:RETRY", "failed:GIVE_UP"].map((said) => { const [outcome, type = ""] = said.split(":"); return `(${time(NOW - 30_000)}, 'DEV', 'shop-worker', 'v7', map('task.kind', 'receipt.send', 'operation', 'task.receipt.send', 'outcome', '${outcome}', 'taskOutcome.type', '${type}', 'durationMs', '100'))`; });
  await exec(`INSERT INTO logs (Timestamp, Environment, ServiceName, ServiceVersion, LogAttributes) VALUES ${tries.join(", ")}`);
  const call = (host: string, seconds: number, state: string, more: string) => `(${time(NOW - 30_000)}, 'DEV', 'shop-api', 'call', 'Client', '${state}', ${seconds}000000000, map('server.address', '${host}'${more}))`;
  await exec(`INSERT INTO spans (Timestamp, Environment, ServiceName, SpanName, SpanKind, StatusCode, Duration, SpanAttributes) VALUES ${[
    ...[1, 2, 3].map(() => call("cache", 0, "Unset", ", 'db.system', 'redis'")),
    call("api.pay.example", 1, "Unset", ", 'http.response.status_code', '200'"), call("api.pay.example", 1, "Error", ", 'http.response.status_code', '402'"),
    call("api.model.example", 2, "Unset", ""), call("api.model.example", 2, "Error", ""),
  ].join(", ")}`);
  await exec(`INSERT INTO metrics_gauge (TimeUnix, Environment, ServiceName, MetricName, MetricUnit, Attributes, Value) VALUES ${minutes(120).flatMap((at) => [`(${time(at)}, 'PRD', 'shop-worker', 'queue.waiting', 'jobs', map('queue', 'mail', 'user.id', 'u1'), 30)`, `(${time(at)}, 'PRD', 'shop-worker', 'queue.waiting', 'jobs', map('queue', 'stock', 'user.id', 'u2'), 10)`]).join(", ")}`);
  await exec(`INSERT INTO metrics_sum (TimeUnix, Environment, ServiceName, MetricName, MetricUnit, Attributes, Value) VALUES ${minutes(120).map((at) => `(${time(at)}, 'PRD', 'shop-api', 'orders.paid', 'orders', map(), 3)`).join(", ")}`);
  // As OpenTelemetry sends them unless told otherwise: all since the start, at each sending.
  await exec(`INSERT INTO metrics_sum (TimeUnix, Environment, ServiceName, MetricName, MetricUnit, Attributes, Value, IsMonotonic, AggregationTemporality) VALUES ${minutes(120).map((at, i) => `(${time(at)}, 'PRD', 'shop-api', 'orders.sent', 'orders', map(), ${9000 - i * 5}, true, 2)`).join(", ")}`);
  await exec(`INSERT INTO metrics_histogram (TimeUnix, Environment, ServiceName, MetricName, MetricUnit, Attributes, Count, Sum, BucketCounts, ExplicitBounds, AggregationTemporality) VALUES ${minutes(120).map((at) => `(${time(at)}, 'PRD', 'shop-api', 'cart.render', 'ms', map('page', '/cart'), 100, 5000, [0, 100, 0], [40, 60], 1)`).join(", ")}`);
  // Written straight in the table, as rows from before the upgrade.
  await upgradeTotals();
}, 60_000);
afterAll(async () => { if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

describe.skipIf(!CH)("Explore", () => {
  const ask = (asked: Named) => as(() => explore({ ...hours, ...asked }, by));

  test("a line says what it comes to over the period: all of them for a count, and one figure for the rest", async () => {
    const wholes = async (show: string) => Object.fromEntries((await ask({ show, by: "route" })).lines.map(({ label, whole }) => [label, whole]));
    expect(await wholes("requests")).toEqual({ "GET /cart": 480, "POST /checkout": 120 });
    const slow = await wholes("requests.p95");
    expect(slow["GET /cart"]).toBeCloseTo(40, 0);
    expect(slow["POST /checkout"]).toBeCloseTo(3000, 0);
    expect((await ask({ show: "requests.p95" })).lines[0]!.whole).toBe(300);
  });
  test("offers what Vigie heard of, and nothing else", async () => {
    const heard = await as(() => metricsHere(hours, by));
    const keys = heard.metrics.map(({ key }) => key);
    expect(keys).toContain("all:requests");
    expect(keys).toContain("all:jobs");
    expect(keys).toContain("metric:queue.waiting");
    expect(keys).not.toContain("all:calls");
    expect(keys).not.toContain("all:models");
    // Who someone is is never something to split a metric by.
    expect(splitsOf(heard, "metric:queue.waiting")).toEqual(["@queue", "service"]);
  });

  test("a metric that sent nothing in the period does not take the others with it", async () => {
    const before = { ...hours, from: hours.from - 24 * HOUR, to: hours.to - 24 * HOUR };
    const keysOf = async (keys?: string[]) => (await as(() => metricsHere({ ...before, keys }, by))).metrics.map(({ key }) => key);
    expect(await keysOf()).toContain("all:requests");
    expect(await keysOf()).not.toContain("metric:queue.waiting");
    // What a chart shows already keeps its name.
    expect(await keysOf(["metric:queue.waiting"])).toContain("metric:queue.waiting");
  });

  test("a question is asked whole, by the keys of the catalog, and a name of before is the same question", async () => {
    const whole: AskJson = { from: "all:requests", measure: { p95: "duration" }, where: [{ method: "POST", route: "/checkout" }], by: ["status"] };
    const [asked, named] = await as(() => Promise.all([explore({ ...hours, ask: whole }, by), explore({ ...hours, show: "requests.p95", only: { route: "POST /checkout" }, by: "status" }, by)]));
    expect(asked.lines.map(({ label, now, trouble }) => [label, now, trouble])).toEqual([["500", 3000, true], ["200", null, false]]);
    expect(asked.lines).toEqual(named.lines);
    expect(asked.split).toEqual({ id: "status", label: "Status" });
    expect(asked.asked).toEqual(whole);
    // The services that are chosen are watched and kept with it, and are no choice of the question.
    const only = await as(() => explore({ ...hours, services: "shop-api", ask: whole }, by));
    expect([only.asked, only.ask.where]).toEqual([whole, [...whole.where!, { service: ["shop-api"] }]]);
    const jobs = await as(() => explore({ ...hours, ask: { from: "all:jobs", measure: "count", by: ["job"] } }, by));
    // Over steps of five minutes the busiest had less than one a minute.
    expect([jobs.split?.label, jobs.per, jobs.lines.map(({ label }) => label).toSorted()]).toEqual(["Job", "hour", ["receipt.send", "stock.count"]]);
    expect(await as(() => explore({ ...hours, ask: { from: "metric:gone", measure: { avg: "value" } } }, by))).toMatchObject({ lines: [], nothing: "silent" });
    await expect(as(() => explore({ ...hours, ask: { from: "gone", measure: "count" } }, by))).rejects.toThrow("Nothing here is called gone.");
    // Two fields to split by are one line for each pair.
    expect((await as(() => explore({ ...hours, ask: { from: "all:requests", measure: "count", by: ["method", "status"] } }, by))).lines.map(({ label }) => label)).toEqual(["GET 200", "POST 200", "POST 500"]);
  });

  test("so many a minute, split by route, with what is in trouble now", async () => {
    const { lines, per, step } = await ask({ show: "requests", by: "route" });
    // Lines that cross are followed up to 48 steps.
    expect({ per, step }).toEqual({ per: "minute", step: 300_000 });
    expect(lines.map(({ label, now, trouble }) => ({ label, now, trouble }))).toEqual([{ label: "GET /cart", now: 4, trouble: false }, { label: "POST /checkout", now: 1, trouble: false }]);
    const failed = await ask({ show: "requests.failed", by: "route" });
    expect(failed.lines).toMatchObject([{ label: "POST /checkout", now: 1, change: "new", trouble: true }]);
    const slow = await ask({ show: "requests.p95", only: { route: "POST /checkout" } });
    expect(slow.lines).toMatchObject([{ label: "Slowest 5%", now: 3000, change: 9 }]);
    expect(slow.asked.where).toEqual([{ method: "POST", route: "/checkout" }]);
  });

  test("against another day: the line of that day, and how far each part is from it", async () => {
    const whole = await ask({ show: "requests", only: { route: "GET /cart" }, against: "day" });
    expect(whole.lines[0]).toMatchObject({ now: 4, change: 0 });
    expect(new Set(whole.past)).toEqual(new Set([4]));
    const split = await ask({ show: "requests", by: "route", against: "day" });
    expect(split.past).toBeNull();
    expect(split.lines.map(({ change }) => change)).toEqual([0, "new"]);
    expect((await ask({ show: "requests", against: "week" })).lines[0]).toMatchObject({ change: null });
  });

  test("a metric needs no definition: a level is averaged, a counter adds up", async () => {
    expect((await ask({ show: "metric:queue.waiting", by: "@queue" })).lines.map(({ label, now }) => [label, now])).toEqual([["mail", 30], ["stock", 10]]);
    expect(await ask({ show: "metric:orders.paid" })).toMatchObject({ per: "minute", lines: [{ now: 3 }] });
  });

  test("a counter that sends its total is read as what is new, and has no short SQL that would add the totals up", async () => {
    expect(await ask({ show: "metric:orders.sent" })).toMatchObject({ per: "minute", lines: [{ now: 5 }], sql: null });
  });

  test("a histogram is offered by its slowest 5%, and can be split", async () => {
    expect(splitsOf(await as(() => metricsHere(hours, by)), "metric:cart.render")).toEqual(["@page", "service"]);
    const { lines, sql, problem, title, means } = await ask({ show: "metric:cart.render", by: "@page" });
    expect({ sql, problem, title, means }).toEqual({ sql: null, problem: null, title: "cart.render, slowest 5%", means: { kind: "duration" } });
    expect(lines).toMatchObject([{ label: "/cart" }]);
    expect(lines[0]!.now).toBeWithin(58, 60);
  });

  test("the SQL it writes gives the same numbers", async () => {
    for (const asked of <Named[]>[
      { show: "requests", by: "route" }, { show: "requests.p95", by: "route" }, { show: "requests.failing", only: { route: "POST /checkout" } }, { show: "requests.failed", by: "release" },
      { show: "jobs.waited", by: "kind" }, { show: "jobs.failed", only: { kind: "receipt.send" } }, { show: "metric:queue.waiting", by: "@queue" }, { show: "metric:orders.paid" },
    ]) {
      const { lines, start, step, sql } = await ask(asked);
      const { rows } = await as(() => runConsole({ ...hours, sql: sql! }));
      expect(rows.length, JSON.stringify(asked)).toBeGreaterThan(0);
      for (const row of rows) {
        const line = lines.find(({ label }) => row.series === undefined || row.series === label)!;
        expect(line.values[(Date.parse(`${row.at}Z`) - start) / step], JSON.stringify([asked, row])).toBeCloseTo(Number(row.value), 3);
      }
    }
  });

  test("a name says the same number as the page that has it", async () => {
    const total = async (show: string) => { const { lines, sql } = await as(() => explore({ ...hours, env: "DEV", show }, by)); const { rows } = await as(() => runConsole({ ...hours, env: "DEV", sql: sql! })); const now = lines[0]?.now ?? null; expect(now, show).toBeCloseTo(Number(rows.at(-1)!.value), 3); return now; };
    expect([await total("jobs"), await total("jobs.failed"), await total("jobs.failing")]).toEqual([3, 1, 25]);
    expect([await total("calls"), await total("calls.failed"), await total("calls.p95")]).toEqual([4, 2, 2000]);
    const [providers, { asked, refused }] = await as(async () => [await providerBoard({ ...hours, env: "DEV" }), (await runConsole({ ...hours, env: "DEV", sql: "SELECT count() AS asked, countIf(Failed) AS refused FROM provider_calls" })).rows[0] as { asked: number; refused: number }]);
    expect({ asked: Number(asked), refused: Number(refused) }).toEqual({ asked: 4, refused: 2 });
    expect(JSON.stringify(providers)).toContain("api.model.example");
  });

  test("silence is not zero, and what is not there is said", async () => {
    expect(await as(() => explore({ ...hours, env: "STG", show: "requests" }, by))).toMatchObject({ lines: [], nothing: "silent" });
    expect(await ask({ show: "requests.p95", only: { route: "GET /nothing" } })).toMatchObject({ lines: [], nothing: "nothing matched" });
    await expect(ask({ show: "metric:gone" })).rejects.toThrow("Nothing here is called gone.");
  });

  test("the step that still fills is not drawn as a fall", async () => {
    const now = Date.now();
    await exec(`INSERT INTO logs (Timestamp, Environment, ServiceName, ServiceVersion, LogAttributes) VALUES ${[...Array.from({ length: 90 }, (_, i) => request(now - 60_000 * (i + 1), "GET", "/cart", 200, 200)), request(now - 50, "GET", "/cart", 200, 3)].join(", ").replaceAll("'PRD'", "'QA'")}`);
    const { lines, step, start } = await as(() => explore({ env: "QA", from: now - HOUR, to: now, show: "requests.p95", by: "route" }, by));
    const over = Math.floor((now - start) / step);
    expect(lines[0]!.values.slice(over)).toEqual([null]);
    expect(lines[0]!.values.slice(0, over).filter((value) => value !== null && value < 190)).toEqual([]);
  });

  test("someone who may not know who people are cannot split by them, nor find them", async () => {
    const limited: Actor = { ...by, access: { ...by.access, allowances: [] } as never };
    expect(splitsOf(await as(() => metricsHere(hours, limited)), "all:requests")).not.toContain("user");
    expect((await as(() => explore({ ...hours, show: "requests", by: "user" }, limited))).split).toBeNull();
  });

  test("what to narrow it to, and what to ask", async () => {
    const values = await as(() => exploreValues({ ...hours, show: "requests" }, by));
    expect(values.find(({ id }) => id === "route")!.values).toEqual([{ value: "GET /cart", count: 480 }, { value: "POST /checkout", count: 120 }]);
    const found = await as(() => exploreValues({ ...hours, show: "requests", q: "check" }, by));
    expect(found).toEqual([{ id: "route", label: "Route", values: [{ value: "POST /checkout", count: 120 }], more: false }]);
    const asked = await as(() => exploreAsk(hours, by));
    expect(asked.map(({ title }) => title)).toEqual(["Which route got slower?", "Which route fails?", "Which job waits?"]);
    expect(asked[0]!.values.length).toBeGreaterThan(20);
  });

  test("a question watched by an alert has a past of four weeks by five minutes, in one piece", async () => {
    await as(async () => {
      const { ask } = await explore({ ...hours, show: "requests" }, by);
      const step = 300_000;
      const values = await valuesOver({ source: "question", ask }, { from: NOW - 28 * 24 * HOUR, to: NOW, step }, "PRD");
      expect(new Set(values.map(({ t }) => t)).size).toBe(values.length);
      expect(values.reduce((sum, { v }) => sum + v, 0)).toBe(120 * 4 * 2 + 120);
    });
  });

  test("any metric can be watched as it was drawn, without a definition", async () => {
    const asked = async (show: string, by_?: string): Promise<AlertRule> => ({ when: { source: "question", ask: (await ask({ show, by: by_ })).ask }, above: 1, window: "1800s" });
    for (const [show, split, from, to] of [["metric:queue.waiting", "@queue", 30, 30], ["metric:orders.paid", undefined, 85, 90], ["metric:orders.sent", undefined, 140, 150], ["metric:cart.render", "@page", 58, 60]] as const) {
      const rule = await asked(show, split);
      as(() => checkTypedRule(rule, by, "PRD"));
      const value = await as(() => valueNow(rule.when as Watched, HOUR / 2, "PRD", NOW));
      expect(value, show).toBeWithin(from, to + 0.1);
      expect((await as(() => valuesOver(rule.when as Watched, { from: NOW - HOUR, to: NOW, step: 600_000 }, "PRD"))).length, show).toBeGreaterThan(4);
    }
  });

  test("the page of alerts offers every sort of metric, each by what it can say", async () => {
    // Alerts watch one environment, which is this machine's own unless it is told otherwise.
    const watched = config.alertEnvironment;
    config.alertEnvironment = "PRD";
    const { metrics } = await as(() => alertTargets(NOW + HOUR)).finally(() => { config.alertEnvironment = watched; });
    expect(metrics).toEqual([
      { name: "cart.render", unit: "ms", ask: { from: "metric:cart.render", measure: { p95: "value" } } },
      { name: "orders.paid", unit: "orders", ask: { from: "metric:orders.paid", measure: { sum: "value" } } },
      { name: "orders.sent", unit: "orders", ask: { from: "metric:orders.sent", measure: { sum: "value" } } },
      { name: "queue.waiting", unit: "jobs", ask: null },
    ]);
  });

  test("keeps a question for later, or on a dashboard, as a panel of the SDK", async () => {
    await as(async () => {
      const { id } = await keepQuestion({ in: "saved", name: "Checkout",  at: '{"show":"requests.p95"}' }, by);
      expect(exploreKept().saved).toContainEqual({ id, name: "Checkout", at: '{"show":"requests.p95"}' });
      dropSavedView({ id }, by);
      expect(exploreKept().saved.some((one) => one.id === id)).toBe(false);
      const { ask: question } = await explore({ ...hours, show: "requests.failed", by: "route" }, by);
      const board = await keepQuestion({ in: "dashboard", name: "Failures", at: "", called: "Launch", question: { ask: question } }, by);
      await keepQuestion({ in: "dashboard", name: "By hand", at: "", dashboard: board.id, question: { env: "PRD", sql: "select 1", drawn: "table" } }, by);
      const made = dashboard(board.id);
      expect(made.title).toBe("Launch");
      expect(tilesOf(made)).toMatchObject([{ title: "Failures", ask: { from: "requests", measure: "count", where: [{ status: { atLeast: 500 } }], by: ["method", "route"] } }, { title: "By hand", sql: "select 1" }]);
      await expect(keepQuestion({ in: "saved", name: " ", at: "" }, by)).rejects.toThrow("Give it a name.");
    });
  });
});

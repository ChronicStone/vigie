import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { homeFigures, homeList, homeMachines, homeNeeds, homeQueues, homeRelease, homeRoute } from "../../server/api/home.ts";
import { localAccess } from "../../server/access/can.ts";
import { config } from "../../server/config.ts";
import { customerList } from "../../server/api/customers.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { upgradeTotals } from "../support/totals.ts";

/** One hour of a small shop: two workers of which the second stops 20 minutes ago, and one queue that is late since. */
const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const NOW = Math.floor(Date.now() / MINUTE) * MINUTE;
const input = { env: "PRD", from: NOW - 60 * MINUTE, to: NOW };
const iso = (at: number) => new Date(at).toISOString();
const logs: object[] = [];
const gauges: object[] = [];
const sums: object[] = [];

const lines = (rows: object[]) => rows.map((row) => JSON.stringify(row)).join("\n");
const gauge = (at: number, name: string, value: number, service: string, instance: string, attributes: Record<string, string> = {}, unit = "") => void gauges.push({ TimeUnix: iso(at), MetricName: name, MetricUnit: unit, ServiceName: service, Environment: "PRD", Attributes: { ...attributes, "service.instance.id": instance }, Value: value });
for (let minute = 60; minute > 0; minute--) {
  const at = NOW - minute * MINUTE + 5000;
  const log = (attributes: Record<string, string>, service = "api") => void logs.push({ Timestamp: iso(at), ServiceName: service, InstanceId: "one", ServiceVersion: minute > 30 ? "v1" : "v2", Environment: "PRD", SeverityText: "info", LogAttributes: attributes });
  for (let i = 0; i < 4; i++) log({ method: "GET", "route.pattern": "/cart", status: i === 0 && minute <= 10 ? "500" : "200", durationMs: "40", "user.id": `u${i}` });
  log({ method: "POST", "route.pattern": "/pay", status: "200", durationMs: "400", "user.id": "u0" });
  log({ "task.kind": "mail", "task.id": `m${minute}`, "task.key": `order:${minute}`, durationMs: "30", outcome: minute === 5 ? "failed" : "succeeded", "taskOutcome.type": minute === 5 ? "RETRY" : "DONE" }, "worker");
  // The counter started long ago and the process restarts half an hour ago.
  sums.push({ TimeUnix: iso(at), MetricName: "orders.paid", MetricUnit: "", ServiceName: "api", Environment: "PRD", Attributes: {}, Value: minute > 30 ? 1000 + (60 - minute) * 2 : (31 - minute) * 2, IsMonotonic: true, AggregationTemporality: 2 });
  sums.push({ TimeUnix: iso(at), MetricName: "http.server.active", MetricUnit: "", ServiceName: "api", Environment: "PRD", Attributes: {}, Value: 5, IsMonotonic: true, AggregationTemporality: 1 });
  gauge(at, `${config.taskMetrics}.backlog`, minute <= 20 ? 21 - minute : 0, "worker", "w-1", { "task.kind": "mail", "task.state": "due" });
  gauge(at, `${config.taskMetrics}.oldest_due_age`, minute <= 20 ? (21 - minute) * 60 : 0, "worker", "w-1", { "task.kind": "mail" });
  gauge(at, `${config.taskMetrics}.backlog`, 1, "worker", "w-1", { "task.kind": "index", "task.state": "due" });
  gauge(at, `${config.taskMetrics}.oldest_due_age`, 2, "worker", "w-1", { "task.kind": "index" });
  gauge(at, "process.cpu.utilization", 0.3, "worker", "w-1", {}, "1");
  if (minute > 20) gauge(at, "process.cpu.utilization", 60, "worker", "w-2", {}, "%");
  gauge(at, "process.memory.usage", 300 * 1048576, "worker", "w-1", {}, "By");
  for (const [state, value] of [["used", 7], ["idle", 3]] as const) gauge(at, "db.client.connection.count", value, "api", "one", { state });
  gauge(at, "db.client.connection.max", 40, "api", "one");
}

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await insert("logs", lines(logs));
  await insert("metrics_gauge", lines(gauges));
  await insert("metrics_sum", lines(sums));
  // Written straight in the table, as rows from before the upgrade.
  await upgradeTotals();
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("home", () => {
  const all = (values: readonly (number | null)[]) => values.reduce<number>((sum, value) => sum + (value ?? 0), 0);

  test("a figure is the sum of its curve when every step is over", async () => {
    const { totals, requests, jobs, own } = await homeFigures(input);
    expect(totals).toMatchObject({ requests: 300, failed: 10, finished: 59, failedJobs: 1, customers: 4 });
    expect(all(requests.all)).toBe(totals.requests);
    expect(all(requests.failed)).toBe(10);
    expect(all(jobs.finished)).toBe(59);
    expect(all(own)).toBe(totals.own!.n);
  });

  test("the first events of a new app count at once, though their minute is not over", async () => {
    const at = NOW + MINUTE;
    await insert("logs", JSON.stringify({ Timestamp: iso(at), ServiceName: "api", Environment: "STG", SeverityText: "info", LogAttributes: { method: "GET", "route.pattern": "/cart", status: "200", durationMs: "40" } }));
    const { any, totals, requests } = await homeFigures({ env: "STG", from: at - 60 * MINUTE + 5000, to: at + 5000 });
    expect(any).toBe(true);
    expect(totals.requests).toBe(1);
    expect(all(requests.all)).toBe(1);
  });

  test("an app that only sends events of its own has them on Home, and is not asked to connect", async () => {
    const sold = (env: string, at: number, more: Record<string, string> = {}) => JSON.stringify({ Timestamp: iso(at), ServiceName: "till", Environment: env, SeverityText: "info", LogAttributes: { operation: "ticket.printed", ...more } });
    const hour = (env: string, back = 0) => Array.from({ length: 60 }, (_, i) => sold(env, NOW - back - (i + 0.5) * MINUTE));
    await insert("logs", [...hour("OWN"), ...hour("OWN", 1440 * MINUTE).slice(0, 59), ...hour("OWN", 1440 * MINUTE)].join("\n"));
    const asked = { env: "OWN", from: NOW - 60 * MINUTE, to: NOW, against: "day" as const };
    const { any, works, totals, events, past, changes } = await homeFigures(asked);
    expect({ any, works, events: totals.events, requests: totals.requests }).toEqual({ any: true, works: false, events: 60, requests: 0 });
    expect(all(events)).toBe(60);
    expect([all(past!.events), changes.events]).toEqual([119, 60 / 119 - 1]);
    expect(await homeFigures({ ...asked, from: NOW - 9 * 1440 * MINUTE, to: NOW - 8 * 1440 * MINUTE })).toMatchObject({ any: false, works: false });
    // One that is asked things and is quiet now has not become such an app: its requests are what is missing.
    await insert("logs", [...hour("QUIET"), sold("QUIET", NOW - 300 * MINUTE, { method: "GET", "route.pattern": "/cart", status: "200" })].join("\n"));
    expect(await homeFigures({ ...asked, env: "QUIET" })).toMatchObject({ any: false, works: true, totals: { events: null } });
  });

  test("an app that only reads a level has it on Home, and is not asked to connect", async () => {
    const read = (minute: number, value: number, MetricName = "room.temperature") => JSON.stringify({ TimeUnix: iso(NOW - minute * MINUTE), MetricName, ServiceName: "sensor", Environment: "HOUSE", Attributes: {}, Value: value });
    await insert("metrics_gauge", [read(30, 20), read(20, 21), read(10, 22.4), read(10, 9e7, "process.memory.usage")].join("\n"));
    const { any, works, reads, totals, own, changes } = await homeFigures({ env: "HOUSE", from: NOW - 60 * MINUTE, to: NOW });
    expect({ any, works, reads, own: totals.own, events: totals.events, change: changes.own }).toEqual({ any: true, works: false, reads: true, own: { name: "Room temperature", n: 22.4 }, events: null, change: null });
    expect(own.filter((value) => value !== null)).toEqual([20, 21, 22.4]);
  });

  test("the first orders of a new counter count", async () => {
    const paid = (minute: number, value: number) => JSON.stringify({ TimeUnix: iso(NOW - minute * MINUTE), StartUnix: iso(NOW - 40 * MINUTE), MetricName: "orders.paid", ServiceName: "till", Environment: "FIRST", Attributes: {}, Value: value, IsMonotonic: true, AggregationTemporality: 2 });
    await insert("metrics_sum", [paid(30, 3), paid(20, 3), paid(10, 5)].join("\n"));
    await upgradeTotals();
    const { any, reads, totals, own } = await homeFigures({ env: "FIRST", from: NOW - 60 * MINUTE, to: NOW });
    expect({ any, reads, own: totals.own }).toEqual({ any: true, reads: false, own: { name: "Orders paid", n: 5 } });
    expect(all(own)).toBe(5);
  });

  test("goes on to now, as Jobs does: a failure of the last minutes is in the figure over seven days", async () => {
    // Asked at 40 minutes past the hour, when each step of the curve is an hour.
    const to = Math.floor(Date.now() / (60 * MINUTE)) * 60 * MINUTE - 20 * MINUTE;
    const run = (id: string, at: number, outcome: "succeeded" | "failed") => JSON.stringify({ Timestamp: iso(at), ServiceName: "worker", Environment: "ENDS", SeverityText: "info", LogAttributes: { "task.id": id, "task.kind": "mail", outcome, "taskOutcome.type": outcome === "failed" ? "FAIL" : "DONE", durationMs: "5" } });
    await insert("logs", [run("yesterday", to - DAY, "succeeded"), run("just now", to - 30 * MINUTE, "succeeded"), run("lost", to - 25 * MINUTE, "failed")].join("\n"));
    const over = { env: "ENDS", from: to - 7 * DAY, to };
    const mail = (await queueBoard(over)).queues.find(({ id }) => id === "mail")!;
    const { totals, jobs } = await homeFigures(over);
    expect([totals.finished, totals.failedJobs]).toEqual([2, 1]);
    expect([mail.finished, mail.gaveUp]).toEqual([2, 1]);
    // The hour that still fills is not drawn, or it would look like a fall.
    expect(all(jobs.finished)).toBe(1);
  });

  test("the app's own counter counts what was added, over a restart, and plumbing is not one", async () => {
    const { totals } = await homeFigures(input);
    // 58 before the restart, then 2 for each of the 30 minutes after it.
    expect(totals.own).toEqual({ name: "Orders paid", n: 118 });
  });

  test("nothing a week ago is not a change of a hundred percent", async () => {
    expect(Object.values((await homeFigures(input)).changes)).toEqual([null, null, null, null, null, null, null]);
  });

  test("the same hours of yesterday: the figures, the lines and which route became slower", async () => {
    const DAY = 1440 * MINUTE;
    const calls = (at: number, durationMs: string) => ({ Timestamp: iso(at), ServiceName: "api", Environment: "DAY", SeverityText: "info", LogAttributes: { method: "GET", "route.pattern": "/list", status: "200", durationMs } });
    await insert("logs", Array.from({ length: 60 }, (_, i) => [calls(NOW - (i + 1) * MINUTE, "300"), calls(NOW - DAY - (i + 1) * MINUTE, "200")]).flat().map((row) => JSON.stringify(row)).join("\n"));
    const here = { ...input, env: "DAY" };
    const day = await homeFigures({ ...here, against: "day" });
    expect(day.changes.requests).toBe(0);
    expect(day.changes.took).toBeCloseTo(0.5);
    expect(all(day.past!.requests)).toBe(60);
    expect(day.past!.took.at(-1)).toBeCloseTo(200);
    expect((await homeList({ ...here, list: "routes", against: "day" })).rows[0]!.change).toBeCloseTo(0.5);
    // Nobody was there last week: nothing is drawn, and nothing changed.
    expect((await homeFigures(here)).past).toBeNull();
    expect((await homeList({ ...here, list: "routes" })).rows[0]!.change).toBeNull();
  });

  test("an app heard since yesterday, or not heard for a while then, is not compared with that day", async () => {
    // As many every minute, since 26 hours.
    const call = (env: string, minutes: number, more: Record<string, string> = {}) => ({ Timestamp: iso(NOW - minutes * MINUTE), ServiceName: "api", Environment: env, SeverityText: "info", LogAttributes: { method: "GET", "route.pattern": "/cart", status: "200", duration: "200", ...more } });
    const rows = Array.from({ length: 26 * 60 }, (_, i) => call("NEW", i + 1)).concat(Array.from({ length: 48 * 60 }, (_, i) => (i > 30 * 60 && i < 40 * 60 ? [] : [call("GAP", i + 1)])).flat(), Array.from({ length: 48 * 60 }, (_, i) => call("OLD", i + 1)));
    await insert("logs", rows.map((row) => JSON.stringify(row)).join("\n"));
    const over = async (env: string) => { const asked = { env, from: NOW - DAY, to: NOW, against: "day" as const }; const { changes, past } = await homeFigures(asked); const [row] = (await homeList({ ...asked, list: "routes" })).rows; return [changes.requests, changes.took, row!.change, past === null]; };
    expect(await over("NEW")).toEqual([null, null, null, true]);
    expect(await over("GAP")).toEqual([null, null, null, true]);
    const [requests, took, change, none] = await over("OLD");
    expect(requests).toBeCloseTo(0, 1);
    expect([took, change, none]).toEqual([0, 0, false]);
  });

  test("one service alone is compared with its own hours of yesterday, whatever jobs ran then", async () => {
    const line = (at: number, ServiceName: string, LogAttributes: Record<string, string>) => JSON.stringify({ Timestamp: iso(at), ServiceName, Environment: "TWO", SeverityText: "info", LogAttributes });
    const asks = (service: string, back: number) => Array.from({ length: 60 }, (_, i) => line(NOW - back - (i + 0.5) * MINUTE, service, { method: "GET", "route.pattern": "/cart", status: "200", durationMs: "40" }));
    const works = (back: number) => Array.from({ length: 60 }, (_, i) => line(NOW - back - (i + 0.5) * MINUTE, "worker", { "task.kind": "mail", "task.id": `two${back}-${i}`, durationMs: "30", outcome: "succeeded", "taskOutcome.type": "DONE" }));
    await insert("logs", [...asks("shop", 0), ...asks("shop", 0), ...asks("shop", DAY), ...asks("new", 0), ...works(0), ...works(DAY)].join("\n"));
    const asked = { env: "TWO", from: NOW - 60 * MINUTE, to: NOW, against: "day" as const };
    const shop = await homeFigures({ ...asked, services: "shop" });
    expect([shop.totals.requests, shop.changes.requests, all(shop.past!.requests)]).toEqual([120, 1, 60]);
    // The jobs of another service were heard yesterday, and this one was not there yet.
    const added = await homeFigures({ ...asked, services: "new" });
    expect([added.totals.requests, added.changes.requests, added.past]).toEqual([60, null, null]);
    expect((await homeList({ ...asked, services: "shop", list: "routes" })).rows[0]).toMatchObject({ name: "/cart", n: 120, change: 0 });
  });

  test("a customer is an account, whoever of it came, as on the page Customers", async () => {
    const row = (attrs: Record<string, string>) => JSON.stringify({ Timestamp: iso(NOW - 10 * MINUTE), ServiceName: "api", Environment: "FIRMS", SeverityText: "error", LogAttributes: attrs });
    const people = Array.from({ length: 30 }, (_, i) => row({ method: "GET", "route.pattern": "/cart", status: "200", duration: "20", "workspace.accountId": `acc_${i % 10}`, "user.id": `user_${i}` }));
    // What a browser says of someone never says of which account. The last one has none.
    await insert("logs", [...people, row({ "error.message": "x is undefined", "user.id": "user_3" }), row({ "error.message": "x is undefined", "user.id": "alone" })].join("\n"));
    const asked = { env: "FIRMS", from: NOW - 60 * MINUTE, to: NOW };
    const { totals, customers } = await homeFigures(asked);
    expect(totals.customers).toBe(11);
    expect(Math.max(...customers.map((n) => n ?? 0))).toBe(11);
    expect((await customerList(asked)).counts.all).toBe(11);
  });

  test("a release that began in the period is marked, the one before it is not", async () => {
    expect((await homeFigures({ ...input, from: NOW - 40 * MINUTE })).releases.map(({ version }) => version)).toEqual(["v2"]);
  });

  test("the routes with their own p95, and one of them alone", async () => {
    const { total, rows } = await homeList({ ...input, list: "routes" });
    expect(total).toBe(2);
    expect(rows.map(({ id, n }) => [id, n])).toEqual([["POST /pay", 60], ["GET /cart", 240]]);
    expect(rows[1]!.failed).toBeCloseTo(10 / 240);
    const one = await homeRoute({ ...input, method: "POST", route: "/pay" });
    expect(all(one.all)).toBe(60);
    // Its legend says what its row says.
    const row = (await homeList({ ...input, list: "routes" })).rows.find(({ name }) => name === "/pay")!;
    expect([one.totals.requests, one.totals.took?.[1]]).toEqual([row.n, row.p95]);
  });

  test("the late queue comes first, with how long and how many", async () => {
    const { queues } = await homeQueues(input);
    expect(queues.map(({ queue, late, now }) => [queue, late, now.waiting])).toEqual([["mail", true, 20], ["index", false, 1]]);
    expect(queues[0]!.now.oldest).toBe(20 * MINUTE);
    // The curve ends on the figure beside it, and a wait never falls while it goes on.
    const curve = queues[0]!.oldest.slice(-4).map(Number);
    expect(curve.at(-1)).toBe(20 * MINUTE);
    expect(curve).toEqual(curve.toSorted((a, b) => a - b));
  });

  test("a worker that stopped is silent; units are read as they came", async () => {
    const { cpu, memory, connections, mostConnections } = await homeMachines(input);
    expect(cpu.map(({ name, silent }) => [name, silent])).toEqual([["w-1", false], ["w-2", true]]);
    expect(cpu[0]!.values.findLast((value) => value !== null)).toBeCloseTo(30);
    expect(memory.findLast((value) => value !== null)).toBeCloseTo(300);
    expect(mostConnections).toBe(40);
    expect(connections.findLast((value) => value !== null)).toBe(7);
    // Three that stopped together, while the queues still report: none of them is the one that fell, and no line is without a figure.
    const at = (minute: number) => iso(NOW - minute * MINUTE + 5000);
    const stopped = ["w-1", "w-2", "w-3"].flatMap((name) => Array.from({ length: 20 }, (_, i) => ({ TimeUnix: at(59 - i), MetricName: "process.cpu.utilization", MetricUnit: "1", ServiceName: "worker", Environment: "QUIET", Value: 0.1, Attributes: { "service.instance.id": name } })));
    await insert("metrics_gauge", lines([...stopped, { TimeUnix: at(1), MetricName: `${config.taskMetrics}.backlog`, MetricUnit: "", ServiceName: "worker", Environment: "QUIET", Value: 2, Attributes: { "task.kind": "mail", "task.state": "due" } }]));
    const quiet = await homeMachines({ ...input, env: "QUIET" });
    expect(quiet.cpu.map(({ name, silent, values }) => [name, silent, values.some((value) => value !== null)])).toEqual([["Busiest", false, true]]);
  });

  test("what needs someone leads to it", async () => {
    const { needs } = await homeNeeds(input, { id: "ada", name: "Ada", through: "app", access: localAccess() });
    expect(needs[0]).toMatchObject({ about: "queue", title: "mail", value: 20, to: "/jobs/kinds/mail" });
  });

  test("what runs now is told by the last hours, and the months before them are read once", async () => {
    const versions = (rows: number, version: string, every: string) => exec(`INSERT INTO logs (Timestamp, Environment, ServiceName, ServiceVersion) SELECT now() - ${every}, 'DEV', 'api', ${version} FROM numbers(${rows})`);
    // Four versions in seventy days, the last of them for seventeen.
    await versions(20_000, "concat('v', toString(4 - intDiv(number, 5000)))", "toIntervalMinute(number * 5)");
    const real = globalThis.fetch;
    let rows = 0;
    const asked = async () => {
      rows = 0;
      globalThis.fetch = Object.assign(async (...of: Parameters<typeof fetch>) => {
        const answer = await real(...of);
        rows += ((await answer.clone().json().catch(() => null)) as { statistics?: { rows_read: number } } | null)?.statistics?.rows_read ?? 0;
        return answer;
      }, real);
      try { return (await homeRelease({ env: "DEV" }))?.version; } finally { globalThis.fetch = real; }
    };
    expect(await asked()).toBe("v4");
    expect(rows).toBeGreaterThanOrEqual(20_000);
    expect(await asked()).toBe("v4");
    // How many of them stand in the piece of the last hours depends on the time of day.
    expect(rows).toBeLessThan(10_000);
    // Going back to an old one is no release, and a new one is known at once.
    await versions(1, "'v2'", "toIntervalSecond(1)");
    expect(await asked()).toBe("v4");
    await versions(1, "'v5'", "toIntervalSecond(1)");
    expect(await asked()).toBe("v5");
    expect(rows).toBeLessThan(10_000);
  });
});

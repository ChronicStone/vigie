import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { alertList } from "../../server/api/alerts.ts";
import { boardTile } from "../../server/api/boards.ts";
import { customerList } from "../../server/api/customers.ts";
import { dashboard } from "../../server/api/dashboards.ts";
import { explore } from "../../server/api/explore.ts";
import { homeFigures, homeList, homeQueues } from "../../server/api/home.ts";
import { type Actor, type ScopeInput } from "../../server/api/http.ts";
import { incidentList } from "../../server/api/incidents.ts";
import { issueList } from "../../server/api/issues.ts";
import { logVolume } from "../../server/api/log-page.ts";
import { pageList } from "../../server/api/pages.ts";
import { processBoard } from "../../server/api/process-board.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { routeList, routePage } from "../../server/api/routes.ts";
import { runTotals } from "../../server/api/runs.ts";
import { serviceBoard, servicePage } from "../../server/api/services.ts";
import { shell } from "../../server/api/shell.ts";
import { visitList, webOverview } from "../../server/api/web.ts";
import { config } from "../../server/config.ts";
import { loadExtensions } from "../../server/extensions/index.ts";
import { flushAll, startPipeline, stopPipeline } from "../../server/ingest/pipeline.ts";
import { handleIngest } from "../../server/ingest/routes.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { wholeMinutes } from "../../server/lib/period.ts";
import { type Call } from "../../server/mcp/tool.ts";
import { nowTool } from "../../server/mcp/tools/now.ts";
import { queryTool } from "../../server/mcp/tools/query.ts";
import { migrate } from "../../server/schema.ts";
import { seedBoards } from "../../server/seed-boards.ts";
import { seed } from "../../server/seed.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/**
 * One fact is one number. Each test names a fact and asks every place that says it, for the same period: two that differ
 * is a fault, unless their words differ too. The periods begin and end at no round moment, as those of people do.
 */
const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const env = config.ingest.defaultEnvironment;
const actor: Actor = { ...owner, id: "ada", through: "app" };
const CHECKOUT = "/v1/orders/:id/checkout";
let ended = 0;

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  await loadExtensions();
  startPipeline();
  seedBoards();
  const door = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => (await handleIngest(request)) ?? new Response(null, { status: 404 }) });
  await seed({ target: `http://127.0.0.1:${door.port}`, hours: 3, environment: env, rate: 14, live: false });
  await flushAll();
  ended = Date.now();
  await door.stop(true);
}, 180_000);
afterAll(async () => {
  if (!CH) return;
  await stopPipeline(1000);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

const sum = (values: readonly (number | null)[]) => values.reduce<number>((all, value) => all + (value ?? 0), 0);
/** What a place says of the period: the number, or what stands there in its place. */
type Place = (asked: ScopeInput) => Promise<number | null | undefined>;
const agent = async (query: object, { from, to }: ScopeInput) => {
  const call: Call = { actor, project: "default", environment: env, from, to, now: ended, limit: 50 };
  return ((await queryTool.run({ query } as never, call)).data as { value: number } | null)?.value ?? 0;
};
const tile = (board: string, id: string): Place => async (asked) => {
  const { drawing } = await boardTile({ ...asked, tile: dashboard(board).tiles[id]! }, actor);
  return drawing.is === "number" ? drawing.value : null;
};
const lines = (filters: { field: string; op: "is"; values: string[] }[]): Place => async (asked) => (await logVolume({ ...asked, filters } as never)).lines;
/** What a chart draws adds up to what it says, but for the first and the last step of a period that begins inside one. */
const PER = { minute: MINUTE, hour: 60 * MINUTE, day: 1440 * MINUTE };
const drawn = (show: string): Place => async (asked) => {
  const { lines: [line], per, step } = await explore({ ...asked, show }, actor);
  return Math.round((sum(line?.values ?? []) * step) / PER[per ?? "minute"]);
};
const minutes = ({ from, to }: ScopeInput) => (to - from) / MINUTE;

/** Seen once, in a whole run of the suite on a busy machine: the counts by minute had one request more than the lines. What to look at if it comes back. */
async function whyNot() {
  const apart = await query("SELECT minute, sum(line) AS lines, sum(counted) AS counted FROM (SELECT toStartOfMinute(Timestamp) AS minute, 1 AS line, 0 AS counted FROM logs WHERE Kind = 'request' UNION ALL SELECT Minute AS minute, 0 AS line, Requests AS counted FROM req_1m) GROUP BY minute HAVING lines != counted");
  const ahead = await query("SELECT Timestamp, DurationMs, Route FROM logs WHERE Kind = 'request' AND Timestamp >= toDateTime64({ended:Int64} / 1000, 3)", { params: { ended } });
  return `Minutes that differ: ${JSON.stringify(apart)}. Said after the end: ${JSON.stringify(ahead)}`;
}

async function same(places: Record<string, Place>, { near = 0 }: { /** Two ways to add up the same, that round apart. */ near?: number } = {}) {
  for (const [long, ago] of [[60 * MINUTE, 0], [137 * MINUTE + 23_456, 11 * MINUTE + 7_890], [26 * MINUTE + 31_000, 40 * MINUTE + 1]] as const) {
    const asked = wholeMinutes({ env, from: ended - ago - long, to: ended - ago }, ended);
    const said = await forVigie(async () => Object.fromEntries(await Promise.all(Object.entries(places).map(async ([place, read]) => [place, await read(asked)] as const))));
    const [first] = Object.values(said);
    expect(first).toBeGreaterThan(0);
    if (Object.values(said).some((value) => typeof value !== "number" || Math.abs(value - first!) > first! * near)) throw new Error(`Not one number over ${minutes(asked)} minutes: ${JSON.stringify(said)}. ${await whyNot()}`);
  }
}

describe.skipIf(!CH)("one fact is one number", () => {
  test("requests", () => same({
    Home: async (asked) => (await homeFigures(asked)).totals.requests,
    "Services": async (asked) => Math.round((await serviceBoard(asked)).services.find(({ name }) => name === "shop-api")!.perMinute * minutes(asked)),
    "a service": async (asked) => Math.round((await servicePage({ ...asked, name: "shop-api" })).perMinute * minutes(asked)),
    "its machines": async (asked) => sum((await servicePage({ ...asked, name: "shop-api" })).machines.map(({ did }) => did)),
    Routes: async (asked) => { const { rows, unknown } = await routeList(asked); return sum(rows.map(({ calls }) => calls)) + unknown; },
    Logs: lines([{ field: "kind", op: "is", values: ["request"] }]),
    "a dashboard": tile("overview", "w0"),
    agents: (asked) => agent({ from: "requests", measure: "count" }, asked),
  }));

  test("requests of one route", () => same({
    Routes: async (asked) => (await routeList(asked)).rows.find(({ route }) => route === CHECKOUT)?.calls,
    "its page": async (asked) => (await routePage({ ...asked, method: "POST", route: CHECKOUT })).calls,
    Home: async (asked) => (await homeList({ ...asked, list: "routes" })).rows.find(({ name }) => name === CHECKOUT)?.n,
    agents: (asked) => agent({ from: "requests", where: [{ route: CHECKOUT }], measure: "count" }, asked),
  }));

  test("what Explore draws of a period that ends is what it counts", async () => {
    const asked = { env, from: Math.floor(ended / PER.hour) * PER.hour - 2 * PER.hour, to: Math.floor(ended / PER.hour) * PER.hour };
    await forVigie(async () => {
      expect(await drawn("requests")(asked)).toBe(await agent({ from: "requests", measure: "count" }, asked));
      expect(await drawn("visits.views")(asked)).toBe(sum((await pageList(asked)).rows.map(({ views }) => views)));
    });
  });

  test("failed requests", () => same({
    Home: async (asked) => (await homeFigures(asked)).totals.refused,
    agents: (asked) => agent({ from: "requests", where: [{ status: { atLeast: 400, below: 500 } }], measure: "count" }, asked),
  }));

  test("the slowest five in a hundred", () => same({
    Home: async (asked) => (await homeFigures(asked)).totals.took?.[1],
    Services: async (asked) => (await serviceBoard(asked)).services.find(({ name }) => name === "shop-api")?.p95,
    "a service": async (asked) => (await servicePage({ ...asked, name: "shop-api" })).p95,
    "a dashboard": tile("overview", "w2"),
    agents: (asked) => agent({ from: "requests", measure: { p95: "duration" } }, asked),
  }, { near: 0.01 }));

  test("jobs finished", () => same({
    Home: async (asked) => (await homeFigures(asked)).totals.finished,
    Jobs: async (asked) => sum((await queueBoard(asked)).queues.map(({ finished }) => finished)),
    Runs: async (asked) => (await runTotals(asked)).finished,
    Services: async (asked) => Math.round((await serviceBoard(asked)).services.find(({ work }) => work === "jobs")!.perMinute * minutes(asked)),
    "a service": async (asked) => Math.round((await servicePage({ ...asked, name: "shop-worker" })).perMinute * minutes(asked)),
    // One that was sent again after it was done waits now, and Jobs says so.
  }, { near: 0.01 }));

  test("jobs that wait", () => same({
    Home: async (asked) => sum((await homeQueues(asked)).queues.map(({ now }) => now.waiting)),
    Jobs: async (asked) => sum((await queueBoard(asked)).queues.map(({ waiting }) => waiting)),
    Runs: async (asked) => (await runTotals(asked)).waiting,
  }));

  test("visits, and the pages they saw", async () => {
    await same({
      Web: async (asked) => (await webOverview(asked, actor)).figures.visits.value,
      Visits: async (asked) => (await visitList(asked, actor)).counts.all,
      agents: (asked) => agent({ from: "all:visits", measure: "count" }, asked),
    });
    await same({
      Web: async (asked) => (await webOverview(asked, actor)).figures.views.value,
      Pages: async (asked) => sum((await pageList(asked)).rows.map(({ views }) => views)),
      Logs: lines([{ field: "kind", op: "is", values: ["page.viewed"] }]),
      agents: (asked) => agent({ from: "all:pages", measure: "count" }, asked),
    });
  });

  test("paid orders", async () => {
    const paid: Record<string, Place> = {
      "a dashboard": tile("storefront", "00"),
      agents: (asked) => agent({ from: "job:paynest.payment.ingest", where: [{ outcome: "succeeded" }], measure: "count" }, asked),
    };
    await same(paid);
    // Flows says how many of its orders reached the step: one paid just before the period and still in hand in it is one of them.
    await same({ ...paid, Flows: async (asked) => (await processBoard(asked, actor)).processes.find(({ id }) => id === "order-fulfilment")?.steps[0]?.through }, { near: 0.1 });
  });

  test("customers", () => same({
    Home: async (asked) => (await homeFigures(asked)).totals.customers,
    Customers: async (asked) => (await customerList(asked)).counts.all,
  }));

  test("open issues, and alerts that fire", async () => {
    const asked = { env, from: ended - 60 * MINUTE, to: ended };
    await forVigie(async () => {
      const { badges } = await shell({ env }, actor);
      const alerts = await alertList();
      const firing = alerts.filter(({ stands }) => stands === "firing").length;
      expect({ issues: badges.issues, alerts: badges.alerts }).toEqual({ issues: (await issueList(asked)).counts.open, alerts: firing });
      const open = incidentList().filter(({ to }) => !to);
      expect(open.length).toBe(new Set(open.map(({ alert }) => alert)).size);
    });
  });

  test("what waits, for an agent that asks what needs someone", async () => {
    const call: Call = { actor, project: "default", environment: env, from: ended - 60 * MINUTE, to: ended, now: ended, limit: 50 };
    await forVigie(async () => {
      const { data } = await nowTool.run({} as never, call);
      const waiting = sum((await queueBoard({ env, from: ended - 60 * MINUTE, to: ended })).queues.map((queue) => queue.waiting));
      expect((data as { says: string }).says).toContain(`${waiting} jobs waiting`);
    });
  });
});

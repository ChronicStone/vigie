import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { type Actor } from "../../server/api/http.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { releaseList, releasePage } from "../../server/api/releases.ts";
import { runFile } from "../../server/api/run-file.ts";
import { thingFile } from "../../server/api/thing-file.ts";
import { workerBoard } from "../../server/api/workers.ts";
import { config } from "../../server/config.ts";
import { loadExtensions } from "../../server/extensions/index.ts";
import { flushAll, startPipeline, stopPipeline } from "../../server/ingest/pipeline.ts";
import { handleIngest } from "../../server/ingest/routes.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { openRelease } from "../../server/mcp/open/watch.ts";
import { migrate } from "../../server/schema.ts";
import { saveLeaveOut } from "../../server/state/left-out.ts";
import { seed } from "../../server/seed.ts";
import { arrived } from "../../server/seed-history.ts";
import { owner } from "../support/new-server.ts";

/** The demo tells one story, and every page of Vigie is read with it. This reads it back, with as few calls as `vigie --seed` sends. */
const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const env = config.ingest.defaultEnvironment;
const actor: Actor = { ...owner, id: "ada", through: "app" };
let began = 0;
let ended = 0;

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await loadExtensions();
  startPipeline();
  const door = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => (await handleIngest(request)) ?? new Response(null, { status: 404 }) });
  began = Date.now();
  await seed({ target: `http://127.0.0.1:${door.port}`, hours: 3, environment: env, rate: 14, live: false, arrived });
  await flushAll();
  ended = Date.now();
  await door.stop(true);
}, 180_000);
afterAll(async () => {
  if (!CH) return;
  await stopPipeline(1000);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("the story of the demo", () => {
  test("no minute is empty, from three hours ago to now", async () => {
    for (const [table, time] of [["spans", "Timestamp"], ["logs", "Timestamp"], ["metrics_gauge", "TimeUnix"], ["req_1m", "Minute"]]) {
      const [found] = await query<{ first: number; last: number; gap: number }>(`SELECT arrayMin(minutes) AS first, arrayMax(minutes) AS last, arrayMax(arrayDifference(minutes)) AS gap FROM (SELECT arraySort(groupUniqArray(toInt64(toUnixTimestamp(toStartOfMinute(${time}))))) AS minutes FROM ${table} WHERE Environment = {env:String})`, { params: { env } });
      expect({ table, gap: Number(found!.gap) }).toEqual({ table, gap: 60 });
      expect(Number(found!.first) * 1000).toBeLessThanOrEqual(began - 179 * MINUTE);
      expect(Number(found!.last) * 1000).toBeGreaterThan(ended - 3 * MINUTE);
    }
  });

  test("worker-2 is silent, holds the parcel of order 7781, and 13 orders wait behind it", async () => {
    const period = { env, from: ended - 60 * MINUTE, to: ended };
    const [board, workers] = await forVigie(() => Promise.all([queueBoard(period), workerBoard(period)]));
    const parcels = board.queues.find(({ id }) => id === "parcelo.ship");
    expect(parcels).toMatchObject({ waiting: 13, running: 1, blocker: { kind: "worker", name: "worker-2" } });
    expect(workers.workers.find(({ name }) => name === "worker-2")).toMatchObject({ silent: true, behind: 13, holds: [{ about: "order_7781", kind: "parcelo.ship" }] });
    const run = await forVigie(() => runFile({ id: parcels!.blocker!.run!, env, to: ended }, actor));
    expect(run).toMatchObject({ state: "HELD", waiting: 13 });
    // What it had done before its worker went silent, up to now.
    expect(run.lanes?.lanes.map(({ kind }) => kind)).toContain("code");
    const { road } = await forVigie(() => thingFile({ ...period, process: "order-fulfilment", key: "order:order_7781" }, actor));
    expect(road).toMatchObject({ behind: 13, blocker: { name: "worker-2" } });
    // The tax may still come: it is one of the steps, and counted.
    expect(road!.steps.map(({ label, state }) => [label, state])).toEqual([["Paid", "done"], ["Receipt", "done"], ["E-mail", "done"], ["Label", "held"], ["Tax", "ahead"]]);
    // An hour later too: the demo is looked at after it was seeded.
    const later = { env, from: ended, to: ended + 60 * MINUTE };
    expect((await forVigie(() => queueBoard(later))).queues.find(({ id }) => id === "parcelo.ship")).toMatchObject({ waiting: 13, blocker: { name: "worker-2" } });
  });

  test("the newest release is the one at fault", async () => {
    const { releases } = await forVigie(() => releaseList({ env }, actor));
    expect(releases[0]).toMatchObject({ version: "1ed5c2dc", now: true });
    expect(releases[0]!.broke).toBeGreaterThan(0);
  });

  test("a release names the route nobody calls since and the one that lost its calls, not the import that is over", async () => {
    // The seed sends few calls. Here they are those of a real shop, from forty people, but for the one tab that asks every 15 seconds.
    const { releases } = await forVigie(() => releaseList({ env }, actor));
    const at = Math.floor(releases[0]!.at / MINUTE) * MINUTE;
    // To the end of this minute and past it, at one pace: however long ago the seed was, a minute since has as many calls.
    const end = (Math.floor(Date.now() / MINUTE) + 3) * MINUTE;
    const calls = async (route: string, from: number, to: number, each: string, people = 40) => exec(`INSERT INTO logs (Timestamp, Environment, ServiceName, ServiceVersion, LogAttributes) SELECT fromUnixTimestamp64Milli(toInt64(${from} + minute * 60000 + call * 1000)), '${env}', 'shop-api', if(${from} + minute * 60000 < ${at}, '287f5d61', '1ed5c2dc'), map('kind', 'request', 'method', 'GET', 'route.pattern', '${route}', 'status', '200', 'durationMs', '12', 'user.id', concat('u', toString((minute * 7 + call) % ${people}))) FROM (SELECT number AS minute, arrayJoin(range(toUInt32(${each}))) AS call FROM numbers(${(to - from) / MINUTE}))`);
    await calls("/v1/basket", at - 60 * MINUTE, at + 2 * MINUTE, "4");
    await calls("/v1/menu", at - 60 * MINUTE, at, "20 + number % 5");
    await calls("/v1/menu", at, end, "7");
    await calls("/v1/tab", at - 60 * MINUTE, at + 4 * MINUTE, "4", 1);
    await calls("/v1/health", at - 60 * MINUTE, at + 2 * MINUTE, "6");
    await calls("/v1/import", at - 50 * MINUTE, at - 40 * MINUTE, "90");
    await calls("/v1/steady", at - 60 * MINUTE, end, "33");
    // Someone chose this morning to keep none of them.
    forVigie(() => saveLeaveOut("default", [{ kind: "request", name: "/v1/health", keep: 0 }]));
    const { others } = await forVigie(() => releasePage({ env, version: "1ed5c2dc" }));
    // The seed's release dropped this one too. At this rate it had about as many calls as it takes to be named, so chance decides.
    const byChance = "/v1/taxes";
    expect(others.fewer.filter(({ name }) => name !== byChance).map(({ name, before, after }) => [name, Math.round(before), Math.round(after)])).toEqual([["/v1/basket", 4, 0], ["/v1/menu", 22, 7]]);
    expect(others.changed.concat(others.born as never).some(({ name }) => name === "/v1/menu")).toBe(false);
    // An agent that opens the release reads the same.
    const told = await forVigie(() => openRelease("1ed5c2dc", { actor, project: "default", environment: env, from: at, to: Date.now(), now: Date.now(), limit: 10 }));
    expect((told.facts!.calledLess as { what: string; aMinute: number; was: number }[]).filter(({ what }) => what !== `GET ${byChance}`)).toEqual([{ what: "GET /v1/basket", aMinute: 0, was: 4 }, { what: "GET /v1/menu", aMinute: 7, was: 22 }]);
  });
});

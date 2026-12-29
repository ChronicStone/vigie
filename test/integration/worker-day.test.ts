/** Who worked today: a lane for each place, whoever holds it, and the releases that came meanwhile. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { reading } from "../../server/access/reading.ts";
import { workerDay } from "../../server/api/workers.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const [MINUTE, HOUR] = [60_000, 3_600_000];
const NOW = Math.floor(Date.now() / 1000) * 1000;
const DAY = NOW - 10 * HOUR;
const line = (env: string, worker: string, version: string, hour: number) => `('${new Date(DAY + hour * HOUR).toISOString().slice(0, 23).replace("T", " ")}', '${env}', 'jobs', '${version}', map('workerId', '${worker}'))`;
/** From this hour to that one, a line each quarter. */
const life = (env: string, worker: string, version: string, from: number, to: number) => Array.from({ length: Math.round((to - from) * 4) + 1 }, (_, i) => line(env, worker, version, from + i / 4));

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  await exec(`INSERT INTO logs (Timestamp, Environment, ServiceName, ServiceVersion, LogAttributes) VALUES ${[
    // A name for good: worker-1 was there before the release, and after it.
    ...life("NAMES", "worker-1", "v7", 0, 4), ...life("NAMES", "worker-1", "v8", 4.1, 9.9),
    // A name for each deploy: b takes the place of a, and c works beside it.
    ...life("PODS", "pod-a", "v7", 0, 4), ...life("PODS", "pod-b", "v8", 4.1, 9.9), ...life("PODS", "pod-c", "v8", 5, 9.9),
  ].join(", ")}`);
}, 60_000);
afterAll(async () => { if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });
const day = (env: string) => reading("everything", () => workerDay({ env, to: NOW, day: DAY }));

test.skipIf(!CH)("a worker keeps its lane through a release, and the one of midnight did not come today", async () => {
  const { lanes, releases, workers } = await day("NAMES");
  expect(lanes.map((lane) => lane.map(({ name, release }) => `${name} ${release}`))).toEqual([["worker-1 v7", "worker-1 v8"]]);
  expect(releases).toEqual([{ name: "v8", at: DAY + 4.1 * HOUR }]);
  expect(workers).toBe(1);
});

test.skipIf(!CH)("a new name takes the lane of the one that has just gone, and never of one that is still there", async () => {
  const { lanes, workers } = await day("PODS");
  expect(lanes.map((lane) => lane.map(({ name }) => name))).toEqual([["pod-a", "pod-b"], ["pod-c"]]);
  expect(lanes[0]![1]!.to - NOW).toBeWithin(-15 * MINUTE, 1);
  expect(workers).toBe(3);
});

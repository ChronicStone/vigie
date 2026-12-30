/** A run that did not say how long it took: that is not known, which is not 0. */
import { beforeAll, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { type Actor } from "../../server/api/http.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { runFile } from "../../server/api/run-file.ts";
import { runList } from "../../server/api/runs.ts";
import { taskRun } from "../../server/api/tasks.ts";
import { handleSent } from "../../server/app.ts";
import { config } from "../../server/config.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const actor: Actor = { ...owner, id: "ada", through: "app" };
const env = config.mainEnvironment;

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
}, 60_000);

test.skipIf(!CH)("is said as such, and is in no median; one that says 0 is", async () => {
  const now = Date.now();
  const line = (kind: string, id: string, more: object) => ({ service: "worker", environment: "production", timestamp: new Date(now - 60_000).toISOString(), task: { id, kind, attempt: 1 }, outcome: "succeeded", ...more });
  const lines = [
    ...[40, 50, 60].map((durationMs) => line("letters.print", `timed-${durationMs}`, { durationMs })),
    ...[1, 2, 3, 4, 5].map((n) => line("letters.print", `untimed-${n}`, {})),
    line("cache.warm", "none", { durationMs: 0 }),
  ];
  expect((await handleSent(new Request("http://127.0.0.1/v1/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(lines) }), "127.0.0.1")).status).toBe(200);
  await flushAll();
  const day = { env, from: now - 3_600_000, to: now + 1_000, services: "" };
  const [{ rows }, { queues }, page, told] = await forVigie(() => Promise.all([runList({ ...day, state: "done" }), queueBoard(day), runFile({ id: "untimed-1", env, to: day.to }, actor), taskRun("untimed-1", env)]));
  const took = new Map(rows.map((run) => [run.id, run.took]));
  expect([took.get("untimed-1"), took.get("none"), took.get("timed-40")]).toEqual([null, 0, 40]);
  expect(queues.find(({ id }) => id === "letters.print")).toMatchObject({ usual: 50, finished: 8 });
  expect(page).toMatchObject({ usual: { took: 50 }, tries: [{ timed: false }] });
  expect(told.attempts[0]!.duration).toBe(null);
  // The summary of each minute, and what somebody asks in SQL.
  expect(await query("SELECT TaskKind AS kind, toUInt32(sum(Attempts)) AS runs, round(quantilesTDigestMerge(0.5, 0.95)(Quantiles)[1]) AS half FROM task_1m GROUP BY kind ORDER BY kind")).toEqual([{ kind: "cache.warm", runs: 1, half: 0 }, { kind: "letters.print", runs: 8, half: 50 }]);
  expect(await query("SELECT avg(DurationMs) AS took FROM task_attempts WHERE TaskKind = 'letters.print'")).toEqual([{ took: 50 }]);
}, 60_000);

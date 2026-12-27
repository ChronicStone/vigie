import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { forVigie, reading, type Reading } from "../../server/access/reading.ts";
import { bulkDryRun, bulkOne, bulkRun, stopUnfinished } from "../../server/api/bulk.ts";
import { unwatched } from "../../server/api/objectives.ts";
import { slos } from "../../server/api/reliability.ts";
import { runList, runsThatMatch } from "../../server/api/runs.ts";
import { standing } from "../../server/api/standing.ts";
import { schedules, taskHealth } from "../../server/api/tasks.ts";
import { type Actor } from "../../server/api/http.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { config } from "../../server/config.ts";
import { registry } from "../../server/extensions/index.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { HERE, type Origin } from "../../server/ingest/origin.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** A screen that says "nothing failed" has looked at everything. Real queries on a real ClickHouse. */
const CH = process.env.CLICKHOUSE_URL;
const now = Date.now();
const HOME: Origin = { ...HERE, environment: config.mainEnvironment };
const day = { env: config.mainEnvironment, from: now - 86_400_000, to: now + 60_000 };
const actor: Actor = { ...owner, id: "ada", through: "app" };
const before = { appApiUrl: config.appApiUrl, timezone: config.timezone, tasks: registry.catalog.tasks, slos: registry.catalog.slos, rules: registry.catalog.rules };

type Try = { id: string; at: number; outcome: "succeeded" | "failed" | "skipped"; type?: string; code?: string; kind?: string };
const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
const send = (tries: Try[], origin = HOME) =>
  accept(
    "logs",
    { resourceLogs: [{ resource: { attributes: kv({ "service.name": "worker" }) }, scopeLogs: [{ logRecords: tries.map(({ id, at, outcome, type = "", code = "", kind = "label.print" }) => ({ timeUnixNano: `${at}000000`, severityText: "INFO", body: { stringValue: kind }, attributes: kv({ "task.id": id, "task.kind": kind, "task.key": `order:${id}`, workerId: "worker-1", outcome, "taskOutcome.type": type, "taskOutcome.code": code }) })) }] }] },
    origin,
  );

let app: ReturnType<typeof Bun.serve>;
let asked: string[] = [];
let refuse = "";
const FAILED = Array.from({ length: 133 }, (_, i) => `failed-${i}`);

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  authDb.exec(`INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('ada', 'Ada', 'ada@shop.test', 1, 0, 0)`);
  authDb.exec(`INSERT INTO "account" (id, accountId, providerId, userId, accessToken, createdAt, updatedAt) VALUES ('ada-app', 'ada', 'app', 'ada', 'a-token', 0, 0)`);
  app = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch: (request) => {
      if (refuse) return Response.json({ message: refuse }, { status: 409 });
      asked.push(new URL(request.url).pathname.split("/")[3]!);
      return Response.json({ ok: true });
    },
  });
  Object.assign(config, { appApiUrl: `http://127.0.0.1:${app.port}` });
  // What failed this morning is behind thousands that went well since.
  send(FAILED.map((id, i) => ({ id, at: now - 10 * 3_600_000 + i, outcome: "failed", code: "PRINTER_OFF" })));
  for (let n = 0; n < 5; n++) send(Array.from({ length: 1_000 }, (_, i) => ({ id: `fine-${n}-${i}`, at: now - 3_600_000 + n * 1_000 + i, outcome: "succeeded" })));
  send([
    { id: "saved", at: now - 9 * 3_600_000, outcome: "failed", code: "PRINTER_OFF" },
    { id: "saved", at: now - 8 * 3_600_000, outcome: "succeeded" },
    { id: "waits", at: now - 7 * 3_600_000, outcome: "failed", type: "RETRY", code: "PRINTER_OFF" },
    { id: "lost", at: now - 60_000, outcome: "failed", type: "LEASE_LOST" },
  ]);
  await flushAll();
}, 60_000);
beforeEach(() => {
  asked = [];
  refuse = "";
});
afterAll(async () => {
  if (!CH) return;
  Object.assign(config, { appApiUrl: before.appApiUrl, timezone: before.timezone });
  Object.assign(registry.catalog, { tasks: before.tasks, slos: before.slos, rules: before.rules });
  await app.stop(true);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});
const bulk = bulkOne;
const settled = async (id: string) => {
  for (let i = 0; i < 400 && bulk(id).state === "running"; i++) await Bun.sleep(50);
  return bulk(id);
};
const vigie = <T>(run: () => T) => forVigie(run);

describe.skipIf(!CH)("nothing is left out", () => {
  test("every run that failed is found, behind any number that went well", async () => {
    const { rows, all, causes } = await vigie(() => runList({ ...day, state: "failed" }));
    expect(rows.map(({ id }) => id).toSorted()).toEqual(FAILED.toSorted());
    expect({ all, causes: causes.map(({ message, runs }) => [message, runs]) }).toEqual({ all: 133, causes: [["PRINTER_OFF", 133]] });
    // Over the limit it still says how many there are.
    expect(await vigie(() => runsThatMatch({ ...day, state: "failed" }, 10))).toMatchObject({ total: 133, ids: { length: 10 } });
  });

  test("a run that failed and ended well is not failed", async () => {
    const stands = await vigie(() => standing(day, ["saved", "waits", "failed-0"]));
    expect(["saved", "waits", "failed-0"].map((id) => stands.get(id)?.state)).toEqual(["done", "held", "failed"]);
  });

  test("run them all again means all of them, and none that recovered", async () => {
    const found = await vigie(() => bulkDryRun({ ...day, action: "requeue" }, actor));
    expect(found).toMatchObject({ runs: 133, left: [], note: null });
    vigie(() => bulkRun({ id: found.id, reason: "The printer is back" }, actor));
    expect(() => vigie(() => bulkRun({ id: found.id, reason: "The printer is back" }, actor))).toThrow("already ran");
    expect(await settled(found.id)).toMatchObject({ state: "done", done: 133, failed: 0 });
    expect(asked.toSorted()).toEqual(FAILED.toSorted());
  }, 40_000);

  test("all the runs of one error, and only those", async () => {
    const of = (cause: string) => vigie(() => bulkDryRun({ ...day, action: "requeue", filter: { kind: "label.print", cause } }, actor));
    // The one that went well since is not in that list any more. The one that tries again by itself never was.
    expect(await of("label.print PRINTER_OFF")).toMatchObject({ runs: 133, left: [] });
    expect(await of("label.print NO_PAPER")).toMatchObject({ runs: 0, left: [] });
  });

  test("a restart halfway through is said, and it goes on where it was", async () => {
    const { id } = await vigie(() => bulkDryRun({ ...day, action: "requeue", ids: FAILED.slice(0, 10) }, actor));
    db.query("UPDATE bulk_actions SET state = 'running', done = 3, failed = 1 WHERE id = ?").run(id);
    stopUnfinished();
    expect(bulk(id)).toMatchObject({ state: "stopped", note: "Vigie was restarted after 4 of 10. Nothing else was changed." });
    vigie(() => bulkRun({ id, reason: "Again" }, actor));
    expect(await settled(id)).toMatchObject({ state: "done", done: 9, failed: 1 });
    expect(asked.toSorted()).toEqual(bulk(id).eligible.slice(4).toSorted());
  }, 20_000);

  test("when the app refuses each one the same way it stops, and says why", async () => {
    const { id } = await vigie(() => bulkDryRun({ ...day, action: "requeue" }, actor));
    refuse = "Requeue is turned off";
    vigie(() => bulkRun({ id, reason: "Again" }, actor));
    expect(await settled(id)).toMatchObject({ state: "stopped", failed: 20, note: expect.stringContaining("Requeue is turned off") });
  }, 20_000);

  test("a worker that lost its run is counted", async () => {
    expect((await vigie(() => taskHealth(day))).verdict.liveness.lost).toBe(1);
  });

  test("a daily job runs at the hour of its own time zone", async () => {
    Object.assign(config, { timezone: "UTC" });
    Object.assign(registry.catalog, { tasks: { "backup.nightly": { at: "03:00", timezone: "Asia/Tokyo" }, "report.daily": { at: "03:00" } } });
    const clocks = await vigie(() => schedules(day));
    const hour = (kind: string) => new Date(clocks.find((clock) => clock.kind === kind)!.next!).toISOString().slice(11, 16);
    expect([hour("backup.nightly"), hour("report.daily")]).toEqual(["18:00", "03:00"]);
  });

  test("an objective is counted for the project that asks, not for the last one that did", async () => {
    const other: Origin = { ...HOME, project: { id: "other", dataKey: "other" } };
    send(Array.from({ length: 10 }, (_, i) => ({ id: `other-${i}`, at: now - 1_000 - i, outcome: "succeeded" })), other);
    await flushAll();
    const time = "Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND Kind = 'task'";
    Object.assign(registry.catalog, { slos: [{ id: "labels", name: "Labels", objective: 99, good: `SELECT countIf(Outcome != 'failed') AS v FROM logs WHERE ${time}`, total: `SELECT count() AS v FROM logs WHERE ${time}` }] });
    const as = (project: { id: string; dataKey: string }): Reading => ({ project, environments: null, people: "shown" });
    const totals = [];
    for (const project of [{ id: "default", dataKey: "" }, { id: "other", dataKey: "other" }]) totals.push((await reading(as(project), () => slos({ env: day.env })))[0]!.total);
    expect(totals).toEqual([5_137, 10]);
    // Someone who may only read another environment never gets the cached answer of this one.
    Object.assign(registry.catalog, { rules: [{ id: "queries", name: "Few queries", entry: { route: "/orders" }, atMost: 5 }] });
    expect((await reading(as({ id: "default", dataKey: "" }), () => unwatched({ env: day.env }, now))).length).toBeGreaterThanOrEqual(2);
    const otherEnv: Reading = { project: { id: "default", dataKey: "" }, environments: new Set(["STG"]), people: "shown" };
    expect(await reading(otherEnv, () => slos({ env: day.env }))).toEqual([]);
    expect(await reading(otherEnv, () => unwatched({ env: day.env }, now))).toEqual([]);
  });
});

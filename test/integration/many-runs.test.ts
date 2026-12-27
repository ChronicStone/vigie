import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { personAccess } from "../../server/access/can.ts";
import { forVigie } from "../../server/access/reading.ts";
import { bulkDryRun, bulkOne, bulkRun, stopUnfinished, type Picked } from "../../server/api/bulk.ts";
import { type Actor } from "../../server/api/http.ts";
import { runList } from "../../server/api/runs.ts";
import { scheduleFile } from "../../server/api/schedules.ts";
import { config } from "../../server/config.ts";
import { registry } from "../../server/extensions/index.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { auditPage } from "../../server/state/audit.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** Someone picks runs, reads what will happen, and presses. Runs do not wait for them. */
const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const env = config.mainEnvironment;
const period = { env, from: NOW - 60 * MINUTE, to: NOW };
const before = { appApiUrl: config.appApiUrl, tasks: registry.catalog.tasks };
const at = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();
const recorded = (id: string, minutes: number, kind = "shop.ship", runAt?: string) => JSON.stringify({ Timestamp: at(minutes), ServiceName: "api", Environment: env, TraceId: `made-${id}`, SpanId: id, SpanName: "record", EventsTimestamp: [at(minutes)], EventsName: ["task.recorded"], EventsAttributes: [{ "task.id": id, "task.kind": kind, "task.key": `order:${id}`, ...(runAt && { "task.runAt": runAt }) }] });
const said = (id: string, minutes: number, what: Record<string, string>, kind = "shop.ship") => JSON.stringify({ Timestamp: at(minutes), ServiceName: "worker", Environment: env, SeverityText: "info", TraceId: `run-${id}`, InstanceId: "worker-1", LogAttributes: { "task.id": id, "task.key": `order:${id}`, "task.attempt": "1", workerId: "worker-1", ...what, ...(what.action === "task.started" ? { operation: `task.${kind}` } : { "task.kind": kind }) } });
const started = (id: string, minutes: number) => said(id, minutes, { action: "task.started" });
const ended = (id: string, minutes: number, type: "FAIL" | "DONE", kind?: string) => said(id, minutes, { action: "task.attempt", outcome: type === "FAIL" ? "failed" : "succeeded", "taskOutcome.type": type, "taskOutcome.code": type === "FAIL" ? "PRINTER_OFF" : "", durationMs: "5" }, kind);

const actor: Actor = { ...owner, id: "ada", through: "app" };
const stranger: Actor = { ...owner, id: "bob", name: "Bob", through: "app" };
const reader: Actor = { name: "Eve", id: "eve", through: "app", access: personAccess({ userId: "eve" }, [{ project: "default", environments: null, permissions: new Set(["telemetry:read"]) }]) };
let app: ReturnType<typeof Bun.serve>;
let asked: { id: string; action: string; reason: string }[] = [];
let answers: Record<string, Response> = {};

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  authDb.exec(`INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('ada', 'Ada', 'ada@shop.test', 1, 0, 0)`);
  authDb.exec(`INSERT INTO "account" (id, accountId, providerId, userId, accessToken, createdAt, updatedAt) VALUES ('ada-app', 'ada', 'app', 'ada', 'a-token', 0, 0)`);
  app = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch: async (request) => {
      const [, , , id, , action] = new URL(request.url).pathname.split("/");
      if (answers[id!]) return answers[id!]!;
      asked.push({ id: id!, action: action!, ...((await request.json()) as { reason: string }) });
      return Response.json({ ok: true });
    },
  });
  Object.assign(config, { appApiUrl: `http://127.0.0.1:${app.port}` });
  await insert("spans", [...["w1", "w2", "w3", "w4"].map((id, i) => recorded(id, 30 - i)), recorded("runs", 20), recorded("over", 20), recorded("other", 25, "mail.send"), recorded("later", 25, "mail.later", at(-60)), ...["m1", "m2", "m3", "m4"].map((id) => recorded(id, 24, "mail.moves"))].join("\n"));
  await insert("logs", [started("runs", 1), started("over", 19), ended("over", 18, "DONE"), ended("f1", 40, "FAIL"), ended("f2", 40, "FAIL"), ended("saved", 40, "FAIL"), ended("saved", 10, "DONE")].join("\n"));
}, 60_000);
beforeEach(() => {
  asked = [];
  answers = {};
});
afterAll(async () => {
  if (!CH) return;
  Object.assign(config, { appApiUrl: before.appApiUrl });
  Object.assign(registry.catalog, { tasks: before.tasks });
  await app.stop(true);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

const vigie = <T>(run: () => T) => forVigie(run);
const look = (action: "requeue" | "cancel" | "run-now" | "ignore", which: Picked, by = actor) => vigie(() => bulkDryRun({ ...period, action, ...which }, by));
const press = (id: string, reason = "The strike is over", by = actor) => vigie(() => bulkRun({ id, reason }, by));
const settled = async (id: string) => {
  for (let i = 0; i < 400 && bulkOne(id).state === "running"; i++) await Bun.sleep(25);
  return bulkOne(id);
};

describe.skipIf(!CH)("many runs at once", () => {
  test("says what each action would touch, by queue, and what it leaves alone and why", async () => {
    const ids = ["w1", "w2", "other", "runs", "over", "f1", "never-seen"];
    expect(await look("cancel", { ids })).toMatchObject({ runs: 3, kinds: [{ kind: "shop.ship", runs: 2 }, { kind: "mail.send", runs: 1 }], left: [{ why: "running", runs: 1 }, { why: "done", runs: 1 }, { why: "failed", runs: 1 }, { why: "unknown", runs: 1 }] });
    expect(await look("run-now", { ids })).toMatchObject({ runs: 3, planned: 0 });
    // It is asked for in an hour. The list shows it too, and to cancel it is another thing than to cancel what waits.
    expect(await look("cancel", { ids: ["later", "w1"] })).toMatchObject({ runs: 2, planned: 1 });
    expect(await look("requeue", { ids })).toMatchObject({ runs: 1, kinds: [{ kind: "shop.ship", runs: 1 }] });
    expect(await look("ignore", { ids: ["w1"] })).toMatchObject({ runs: 0, kinds: [], left: [{ why: "waiting", runs: 1 }] });
  });

  test("all that match are the ones the list shows, and no other", async () => {
    for (const filter of [{ state: "waiting" as const, kind: "shop.ship" }, { state: "waiting" as const, q: "mail.send" }, { state: "failed" as const }]) {
      const shown = (await vigie(() => runList({ ...period, ...filter }))).rows.map(({ id }) => id).toSorted();
      const { id, runs, left } = await look(filter.state === "failed" ? "ignore" : "cancel", { filter });
      // "saved" gave up, was run again and went well: it is no longer among those that failed.
      expect(shown).not.toContain("saved");
      expect(left).toEqual([]);
      expect(bulkOne(id).eligible.toSorted()).toEqual(shown);
      expect(runs).toBe(shown.length);
    }
  });

  test("a run that moved between the look and the press is not touched, and each answer is counted", async () => {
    const { id, runs } = await look("cancel", { ids: ["m1", "m2", "m3", "m4"] });
    expect(runs).toBe(4);
    await insert("logs", said("m1", 0, { action: "task.started" }, "mail.moves"));
    // The app knows more than what Vigie heard so far.
    answers = { m2: Response.json({ message: "It is being sent" }, { status: 409 }), m3: Response.json({ message: "No such task" }, { status: 404 }) };
    press(id);
    expect(await settled(id)).toMatchObject({ state: "done", done: 1, failed: 1, skipped: 2, note: expect.stringContaining("It is being sent") });
    expect(asked).toEqual([{ id: "m4", action: "cancel", reason: "The strike is over" }]);
  });

  test("one line of audit says who, how many, which, why and how it went", async () => {
    const { id } = await look("run-now", { filter: { state: "waiting", kind: "shop.ship", q: "w" } });
    answers = { w2: Response.json({ message: "Paused" }, { status: 409 }) };
    press(id, "The printer is back");
    await settled(id);
    // The line comes just after the last run, and the one of the test before may come later still.
    const line = () => auditPage({}).rows.filter(({ target_id }) => target_id === id);
    for (let i = 0; i < 100 && !line().length; i++) await Bun.sleep(20);
    expect(line()).toMatchObject([{ actor_name: "Ada", action: "Ran many runs now", permission: "tasks:act", environment: env, target_type: "tasks", target_name: "4 runs · Waiting, shop.ship, “w”", result: "done", reason: "The printer is back · 3 done, 1 refused, 0 gone" }]);
  });

  test("it needs the right, a reason, and their own sign-in to the app, before anything is asked", async () => {
    await expect(look("cancel", { ids: ["w1"] }, reader)).rejects.toThrow("403|");
    // The app of another environment is not the one Vigie asks: the same id there may be another run.
    await expect(vigie(() => bulkDryRun({ ...period, env: "STG", action: "cancel", ids: ["w1"] }, actor))).rejects.toThrow("only on runs of Local");
    const { id } = await look("cancel", { ids: ["w1"] });
    expect(() => press(id, " ")).toThrow("Say why");
    expect(() => press(id, "Why not", reader)).toThrow("403|");
    expect(() => press(id, "Why not", stranger)).toThrow("sign-in");
    expect(bulkOne(id).state).toBe("dry-run");
    expect(asked).toEqual([]);
  });

  test("one that a restart cut short is in the audit too", async () => {
    const { id } = await look("cancel", { ids: ["w1", "w2"] });
    db.query("UPDATE bulk_actions SET state = 'running', done = 1, reason = 'Late' WHERE id = ?").run(id);
    const from = Date.now();
    stopUnfinished();
    expect(auditPage({ from }).rows).toMatchObject([{ actor_name: "Vigie", result: "failed", reason: "Late, asked by Ada · 1 done, 0 refused, 0 gone, stopped by a restart" }]);
    expect(bulkOne(id)).toMatchObject({ state: "stopped" });
  });

  test("another process holds Vigie's own database for longer than a write waits: it goes on after, and is told once", async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `slow${i}`);
    await insert("logs", ids.map((id) => ended(id, 15, "FAIL")).join("\n"));
    const { id } = await look("requeue", { ids });
    const holder = Bun.spawn(["bun", "-e", `const { Database } = await import("bun:sqlite"); const d = new Database(${JSON.stringify(db.filename)}); d.exec("BEGIN IMMEDIATE"); console.log("held"); await Bun.sleep(6500); d.exec("ROLLBACK")`], { stdout: "pipe" });
    press(id, "A backup runs");
    await holder.stdout.getReader().read();
    await holder.exited;
    for (let i = 0; i < 200 && bulkOne(id).state === "running"; i++) await Bun.sleep(25);
    expect(bulkOne(id)).toMatchObject({ state: "done", done: 40, failed: 0, skipped: 0 });
    expect(new Set(asked.map((one) => one.id)).size).toBe(40);
    expect(asked).toHaveLength(40);
    expect(auditPage({}).rows.filter(({ target_id }) => target_id === id)).toHaveLength(1);
  }, 30_000);
});

describe.skipIf(!CH)("the switch of a schedule", () => {
  test("who turned it off, when and why, the last change first", async () => {
    Object.assign(registry.catalog, { tasks: { "report.daily": { at: "03:00", switch: "reports" } } });
    const change = (Id: string, minutes: number, Enabled: number, Reason: string) => JSON.stringify({ Id, Key: "reports", Enabled, Reason, UserId: "u1", CreatedAt: at(minutes) });
    await insert("switch_changes", [change("1", 600, 1, ""), change("2", 60, 0, "The bank is closed")].join("\n"));
    const { switched } = await vigie(() => scheduleFile({ env, to: NOW, id: "report.daily" }));
    expect(switched.map(({ on, reason, at }) => ({ on, reason, at }))).toEqual([{ on: false, reason: "The bank is closed", at: NOW - 60 * MINUTE }, { on: true, reason: "", at: NOW - 600 * MINUTE }]);
  });
});

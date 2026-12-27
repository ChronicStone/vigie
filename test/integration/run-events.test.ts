import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { scopeOf } from "../../server/api/http.ts";
import { openRuns, openWork } from "../../server/api/open-runs.ts";
import { homeFigures } from "../../server/api/home.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { runList } from "../../server/api/runs.ts";
import { workerBoard } from "../../server/api/workers.ts";
import { forVigie, reading } from "../../server/access/reading.ts";
import { processBoard, processFile } from "../../server/api/process-board.ts";
import { defineProcess, step } from "@vigiejs/sdk/v1";
import { registry } from "../../server/extensions/index.ts";
import { owner } from "../support/new-server.ts";
import { config } from "../../server/config.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { normalizeLogs } from "../../server/ingest/normalize.ts";
import { exec, insert, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { RUN_EVENTS } from "../../server/state/migrations/run-events.ts";
import { uncounted } from "../../server/state/uncounted.ts";
import { writePastRuns } from "../../server/state/run-past.ts";

/** What is open in a queue that is behind, that stopped days ago, or that stands beside one with thousands in it. */
const CH = process.env.CLICKHOUSE_URL;
const [MINUTE, HOUR] = [60_000, 3_600_000];
const NOW = Math.floor(Date.now() / 1000) * 1000;
const logs: object[] = [];
const spans: object[] = [];
const at = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();
/** Each test has an environment of its own, so its queues are its own. */
const recorded = (env: string, kind: string, id: string, minutes: number, more: Record<string, string> = {}) => void spans.push({ Timestamp: at(minutes), ServiceName: "api", Environment: env, TraceId: `made-${id}`, SpanId: id, SpanName: "record", EventsTimestamp: [at(minutes)], EventsName: ["task.recorded"], EventsAttributes: [{ "task.id": id, "task.kind": kind, "task.key": `order:${id}`, ...more }] });
const said = (env: string, id: string, minutes: number, fields: Record<string, string>) => void logs.push({ Timestamp: at(minutes), ServiceName: "worker", Environment: env, SeverityText: "info", TraceId: `trace-${id}`, LogAttributes: { "task.id": id, "task.key": `order:${id}`, "workspace.accountId": `acc-${id}`, "user.id": `user-${id}`, "service.instance.id": fields.workerId ?? "worker-1", workerId: "worker-1", ...fields } });
const took = (env: string, kind: string, id: string, minutes: number, workerId = "worker-1") => said(env, id, minutes, { action: "task.started", operation: `task.${kind}`, workerId });
const ended = (env: string, kind: string, id: string, minutes: number, type = "DONE") => said(env, id, minutes, { action: "task.attempt", "task.kind": kind, outcome: type === "DONE" ? "succeeded" : type === "SKIP" ? "skipped" : "failed", "taskOutcome.type": type, "task.attempt": "1" });
const queueOf = async (env: string, kind: string, hours = 1) => (await queueBoard({ env, from: NOW - hours * HOUR, to: NOW })).queues.find(({ id }) => id === kind);

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  // Behind: 500 e-mails put in 90 minutes ago, 270 sent since, 20 more of 5 minutes ago.
  for (let i = 0; i < 500; i++) recorded("BEHIND", "mail.send", `b${i}`, 90 - i / 1000);
  for (let i = 0; i < 270; i++) ended("BEHIND", "mail.send", `b${i}`, 89 - i / 3.1);
  for (let i = 0; i < 20; i++) recorded("BEHIND", "mail.send", `new${i}`, 5);
  // One on its second try, an hour after it entered.
  recorded("BEHIND", "mail.receipt", "again", 180);
  ended("BEHIND", "mail.receipt", "again", 10, "RETRY");
  for (let i = 0; i < 30; i++) { recorded("BEHIND", "mail.receipt", `r${i}`, 60 - i * 2); ended("BEHIND", "mail.receipt", `r${i}`, 59 - i * 2); }
  // Lost: its end was never heard, and all that entered after it is over. A run let through first does not make the others lost.
  for (let i = 0; i < 200; i++) { recorded("LOST", "mail.send", `l${i}`, 200 - i); if (i !== 3) ended("LOST", "mail.send", `l${i}`, 199.5 - i); }
  for (let i = 0; i < 100; i++) recorded("LOST", "mail.slow", `s${i}`, 180 - i / 100);
  for (let i = 5; i < 40; i++) ended("LOST", "mail.slow", `s${i}`, 30 - i / 2);
  for (let i = 0; i < 5; i++) { recorded("LOST", "mail.slow", `quick${i}`, 9 - i); ended("LOST", "mail.slow", `quick${i}`, 8.5 - i); }
  // Monday morning: a worker took one on Friday and is gone since. Nothing ran after it. One more was planned for today.
  took("MONDAY", "order.ship", "friday", 60 * 62, "worker-9");
  for (let i = 0; i < 40; i++) recorded("MONDAY", "order.ship", `w${i}`, 60 * 30 + i);
  for (let i = 0; i < 3; i++) recorded("MONDAY", "order.ship", `today${i}`, 50 + i);
  recorded("MONDAY", "order.remind", "planned", 60 * 50, { "task.runAt": at(20) });
  // Seven invoices were drafted and never sent, five of them 30 hours ago. The others were sent, had nothing to send, or gave up.
  for (let i = 0; i < 7; i++) ended("BILLING", "bill.draft", `inv${i}`, i < 5 ? 60 * 30 + i : 120 + i);
  for (let i = 7; i < 20; i++) { ended("BILLING", "bill.draft", `inv${i}`, 60 * 31); ended("BILLING", "bill.send", `inv${i}`, 60 * 30, i === 8 ? "FAIL" : i === 9 ? "SKIP" : "DONE"); }
  // One queue with thousands in it, and another with a few, all younger.
  for (let i = 0; i < 12_000; i++) recorded("CROWD", "mail.bulk", `c${i}`, 50 - i / 1000);
  for (let i = 0; i < 5; i++) recorded("CROWD", "order.ship", `o${i}`, 10);
  const send = async (table: string, rows: object[]) => { for (let i = 0; i < rows.length; i += 5000) await insert(table, rows.slice(i, i + 5000).map((row) => JSON.stringify(row)).join("\n")); };
  await send("logs", logs);
  await send("spans", spans);
}, 120_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("what was said of each run", () => {
  test("a queue that is over an hour behind says all that waits", async () => {
    expect(await queueOf("BEHIND", "mail.send")).toMatchObject({ waiting: 250, late: true });
    expect((await queueOf("BEHIND", "mail.send"))!.oldest).toBeGreaterThan(89 * MINUTE);
  });

  test("one that is tried again waits from the end of its last try", async () => {
    expect((await openRuns(scopeOf({ env: "BEHIND", from: NOW - HOUR, to: NOW }), { kind: "mail.receipt" })).map(({ id, tries }) => ({ id, tries }))).toEqual([{ id: "again", tries: 1 }]);
  });

  test("a run whose end was missed is not shown for ever, and one let through first says nothing of the others", async () => {
    expect((await queueOf("LOST", "mail.send", 4))!.waiting).toBe(0);
    expect((await queueOf("LOST", "mail.slow", 4))!.waiting).toBe(65);
  });

  test("a queue whose worker is gone since Friday holds what came in at the weekend", async () => {
    const queue = (await queueOf("MONDAY", "order.ship"))!;
    expect(queue).toMatchObject({ waiting: 43, running: 1, late: true, blocker: { kind: "worker", name: "worker-9", run: "friday" } });
    expect(queue.oldest).toBeGreaterThan(30 * HOUR);
    expect((await queueOf("MONDAY", "order.remind"))).toMatchObject({ waiting: 1, oldest: 20 * MINUTE });
    const { workers } = await workerBoard({ env: "MONDAY", from: NOW - HOUR, to: NOW });
    expect(workers.find(({ name }) => name === "worker-9")).toMatchObject({ silent: true, behind: 43, holds: [{ id: "friday" }] });
  });

  test("thousands in one queue are counted whole, and hide no other queue", async () => {
    expect((await queueOf("CROWD", "mail.bulk"))!.waiting).toBe(12_000);
    expect((await queueOf("CROWD", "order.ship"))!.waiting).toBe(5);
    const { runs, depths } = await openWork(scopeOf({ env: "CROWD", from: NOW - HOUR, to: NOW }));
    expect(depths.get("mail.bulk")!.waiting).toBe(12_000);
    expect(runs.filter(({ kind }) => kind === "order.ship")).toHaveLength(5);
    // The last to come is found by its name, though thousands stand before it.
    const { rows, more } = await runList({ env: "CROWD", from: NOW - HOUR, to: NOW, state: "waiting", q: "c11999" });
    expect([rows.map(({ id }) => id), more]).toEqual([["c11999"], false]);
    expect((await runList({ env: "CROWD", from: NOW - HOUR, to: NOW, state: "waiting" })).more).toBe(true);
  });

  test("a try that says retry finished nothing: ten jobs put back four times each are ten finished", async () => {
    const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, value]) => ({ key, value: { stringValue: value } }));
    // As the packages send it: an outcome of their own, and no type.
    const tries = Array.from({ length: 10 }, (_, job) => Array.from({ length: 5 }, (_, n) => ({ timeUnixNano: `${NOW - (40 - job - n) * MINUTE}000000`, severityText: "INFO", body: { stringValue: "try" }, attributes: kv({ action: "task.attempt", "task.id": `p${job}`, "task.kind": "label.print", "task.attempt": String(n + 1), outcome: n < 4 ? "retry" : "succeeded" }) }))).flat();
    await insert("logs", normalizeLogs({ resourceLogs: [{ resource: { attributes: kv({ "service.name": "worker" }) }, scopeLogs: [{ logRecords: tries }] }] }, { ...HERE, environment: "RETRY" }).map((row) => JSON.stringify(row)).join("\n"));
    expect(await queueOf("RETRY", "label.print")).toMatchObject({ finished: 10, gaveUp: 0, waiting: 0 });
    const over = { env: "RETRY", from: NOW - HOUR, to: NOW };
    expect((await runList({ ...over, state: "done" })).rows).toHaveLength(10);
    expect((await homeFigures(over)).totals.finished).toBe(10);
  });

  test("Home and Jobs count what finished from the same moment", async () => {
    const half = 30 * MINUTE;
    const from = Math.floor((NOW - 25 * HOUR) / half) * half + 20 * MINUTE;
    const done = (id: string, at: number) => JSON.stringify({ Timestamp: new Date(at).toISOString(), ServiceName: "worker", Environment: "SAME", SeverityText: "info", LogAttributes: { "task.id": id, "task.kind": "mail", outcome: "succeeded", "taskOutcome.type": "DONE", durationMs: "5" } });
    await insert("logs", [done("before", from - 5 * MINUTE), done("first", from + 5 * MINUTE), done("last", from + 23 * HOUR)].join("\n"));
    const over = { env: "SAME", from, to: from + 24 * HOUR };
    const { finished } = (await homeFigures(over)).totals;
    expect([finished, (await queueBoard(over)).queues.find(({ id }) => id === "mail")!.finished, (await runList({ ...over, state: "done" })).rows.length]).toEqual([2, 2, 2]);
  });

  test("what stopped between two steps more than a day ago is under way, over any period", async () => {
    const before = registry.processes;
    const invoice = defineProcess({ id: "billing", title: "Billing", subject: "invoice", keyPrefix: "order:inv", steps: [step.task("bill.draft", { label: "Draft" }), step.task("bill.send", { label: "Sent", expectWithin: "10m" }), step.task("bill.remind", { label: "Reminded", optional: true })] });
    Object.assign(registry, { processes: [{ ...invoice, file: "processes/billing.ts" }] });
    try {
      const actor = { ...owner, id: "ada", through: "app" } as const;
      // The one that gave up is under way only where the period holds its end.
      for (const hours of [1, 24, 168]) {
        const over = { env: "BILLING", from: NOW - hours * HOUR, to: NOW };
        const one = (await forVigie(() => processBoard(over, actor))).processes.find(({ id }) => id === "billing")!;
        expect([hours, one.underWay, one.late]).toEqual([hours, hours === 168 ? 8 : 7, 7]);
        const { steps } = await forVigie(() => processFile({ ...over, id: "billing" }, actor));
        expect(steps.find(({ label }) => label === "Sent")!.waits.map(({ key }) => key).slice(0, 5).toSorted()).toEqual(["order:inv0", "order:inv1", "order:inv2", "order:inv3", "order:inv4"]);
      }
    } finally {
      Object.assign(registry, { processes: before });
    }
  });

  test("whoever may not know who people are gets no account of a run", async () => {
    const limited = { project: { id: "default", dataKey: "" }, environments: null } as never;
    const runs = await reading(limited, () => openRuns(scopeOf({ env: "BEHIND", from: NOW - HOUR, to: NOW }), { kind: "mail.receipt" }));
    expect(runs).toHaveLength(1);
    expect(runs[0]!.accountId).not.toContain("acc-");
  });

  test("the upgrade writes for the past what the views write as it arrives", async () => {
    const all = () => query("SELECT Environment, TaskKind, Said, count() AS n, sum(Settled) AS settled, uniqExact(Run) AS runs, sum(cityHash64(TaskId, TaskKey, Subject, AccountId, RunAt, Worker, Reason, TraceId, Place) % 1000003) AS sum FROM run_events GROUP BY ALL ORDER BY ALL");
    const arrived = await all();
    for (const sql of RUN_EVENTS.statements({} as never)) await exec(sql);
    expect(await all()).toEqual(arrived);
  }, 60_000);

  test("the days before the last seven are written while Vigie runs, each once, and it goes on where it stopped", async () => {
    const old = (id: string, days: number) => ({ Timestamp: at(days * 24 * 60), ServiceName: "worker", Environment: "PAST", SeverityText: "info", TraceId: `trace-${id}`, LogAttributes: { action: "task.attempt", "task.id": id, "task.kind": "mail.old", outcome: "succeeded", "taskOutcome.type": "DONE" } });
    await insert("logs", [old("yesterday", 1), old("ten", 10), old("twenty", 20)].map((row) => JSON.stringify(row)).join("\n"));
    const days = async () => (await query<{ TaskId: string; n: number }>("SELECT TaskId, count() AS n FROM run_events WHERE Environment = 'PAST' GROUP BY TaskId ORDER BY TaskId")).map(({ TaskId, n }) => `${TaskId} ${n}`);
    const start = async () => { for (const sql of RUN_EVENTS.statements({} as never)) await exec(sql); db.query("DELETE FROM settings WHERE key = 'runs written until'").run(); };
    await start();
    expect(await days()).toEqual(["yesterday 1"]);
    expect(uncounted.jobs).toBeNull();
    // One of an old day arrives before its turn: the view writes it, and the day is written whole.
    await insert("logs", JSON.stringify(old("late", 10)));
    await writePastRuns();
    expect(await days()).toEqual(["late 1", "ten 1", "twenty 1", "yesterday 1"]);
    expect(uncounted.jobs).toBeNull();
    // Stopped after the first of the two days: the other one is still to do, and nothing is there twice.
    await start();
    db.query("INSERT INTO settings (key, value) VALUES ('runs written until', ?)").run(at(10 * 24 * 60).slice(0, 10));
    await writePastRuns();
    expect(await days()).toEqual(["twenty 1", "yesterday 1"]);
    await writePastRuns();
    expect(await days()).toEqual(["twenty 1", "yesterday 1"]);
  }, 60_000);

  test("what is open is known whole from the first second, however long ago it was planned", async () => {
    const due = new Date(NOW - HOUR).toISOString();
    const [old, later]: [object[], object[]] = [[], []];
    const planned = (id: string, days: number) => old.push({ Timestamp: at(days * 24 * 60), ServiceName: "api", Environment: "LONG", TraceId: `made-${id}`, SpanId: id, SpanName: "record", EventsTimestamp: [at(days * 24 * 60)], EventsName: ["task.recorded"], EventsAttributes: [{ "task.id": id, "task.kind": "order.remind", "task.key": id, "task.runAt": due }] });
    const over = (id: string, days: number) => later.push({ Timestamp: at(days * 24 * 60), ServiceName: "worker", Environment: "LONG", SeverityText: "info", TraceId: `t-${id}`, LogAttributes: { action: "task.attempt", "task.id": id, "task.kind": "order.remind", outcome: "succeeded", "taskOutcome.type": "DONE" } });
    planned("waits", 12); planned("waits too", 25); planned("done early", 12); over("done early", 9); planned("done", 10); over("done", 0.01);
    await insert("spans", old.map((row) => JSON.stringify(row)).join("\n"));
    await insert("logs", later.map((row) => JSON.stringify(row)).join("\n"));
    const open = async (to: number) => (await openRuns(scopeOf({ env: "LONG", from: to - HOUR, to }))).map(({ id, state }) => `${id} ${state}`).toSorted();
    const whole = await open(NOW);
    expect(whole).toEqual(["waits too waiting", "waits waiting"]);
    for (const sql of RUN_EVENTS.statements({} as never)) await exec(sql);
    // Another moment, so that what was kept from the question before does not answer.
    expect(await open(NOW + 11 * MINUTE)).toEqual(whole);
    db.query("DELETE FROM settings WHERE key = 'runs written until'").run();
    await writePastRuns();
    expect(await open(NOW + 22 * MINUTE)).toEqual(whole);
  }, 60_000);

  test("while the older days are written, the lists leave them out rather than count wrong", async () => {
    const said = (id: string, days: number, outcome: string) => ({ Timestamp: at(days * 24 * 60), ServiceName: "worker", Environment: "AGO", SeverityText: "info", TraceId: `t-${id}-${outcome}`, LogAttributes: { action: "task.attempt", "task.id": id, "task.kind": "mail.old", outcome, "taskOutcome.type": outcome === "failed" ? "FAILED" : "DONE" } });
    await insert("logs", [said("mended", 12.1, "failed"), said("mended", 12, "succeeded"), said("fails", 1, "failed")].map((row) => JSON.stringify(row)).join("\n"));
    const failed = async () => (await reading("everything", () => runList({ env: "AGO", from: NOW - 30 * 24 * HOUR, to: NOW, state: "failed" } as never))).rows.map(({ id }) => id);
    expect(await failed()).toEqual(["fails"]);
    await exec("ALTER TABLE run_events DELETE WHERE Environment = 'AGO' AND TaskId = 'mended'", { settings: { mutations_sync: 1 } });
    expect(await failed()).toEqual(["fails", "mended"]);
    uncounted.jobs = at(7 * 24 * 60).slice(0, 10);
    try { expect(await failed()).toEqual(["fails"]); } finally { uncounted.jobs = null; }
  }, 60_000);
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { openRuns } from "../../server/api/open-runs.ts";
import { forVigie } from "../../server/access/reading.ts";
import { processBoard, processFile } from "../../server/api/process-board.ts";
import { troubles } from "../../server/api/customers.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { queueFile } from "../../server/api/queue-file.ts";
import { providerPage } from "../../server/api/providers.ts";
import { queuesLast } from "../../server/api/queues-last.ts";
import { runList, runsThatMatch, runTotals } from "../../server/api/runs.ts";
import { wentThrough } from "../../server/api/standing.ts";
import { scheduleBoard } from "../../server/api/schedules.ts";
import { type Actor, scopeOf } from "../../server/api/http.ts";
import { config } from "../../server/config.ts";
import { registry } from "../../server/extensions/index.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { findTool } from "../../server/mcp/tools/find.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { defineProcess, step } from "@vigiejs/sdk/v1";
import { field, flow, signal } from "../../server/builder/index.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { keep } from "../../server/definitions/store.ts";
import { collect } from "../../server/builder/collect.ts";
import { owner } from "../support/new-server.ts";

/** A shop where each order is paid, then gets a receipt. What waits and what runs is read from what the app said, never from the app. */
const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const input = { env: "PRD", from: NOW - 60 * MINUTE, to: NOW };
const before = { tasks: registry.catalog.tasks, processes: registry.processes };
const ago = (minutes: number) => NOW - minutes * MINUTE;
const logs: object[] = [];
const spans: object[] = [];

const attempt = (id: string, kind: string, key: string, minutes: number, type: string, { retryAt, code = "", worker = "worker-1" }: { retryAt?: number; code?: string; worker?: string } = {}) =>
  void logs.push({ Timestamp: new Date(ago(minutes)).toISOString(), ServiceName: "worker", Environment: "PRD", SeverityText: "info", TraceId: `trace-${id}-${minutes}`, LogAttributes: { "task.id": id, "task.kind": kind, "task.key": key, "task.attempt": "1", workerId: worker, durationMs: "500", outcome: type === "DONE" ? "succeeded" : "failed", "taskOutcome.type": type, "taskOutcome.code": code, ...(code && { "error.message": "The mailbox is full" }), ...(retryAt && { "task.retryAt": new Date(retryAt).toISOString() }) } });
const find = findTool.run as unknown as (asked: object, call: object) => Promise<{ data: { id: string; state: string }[] }>;
/** The app wrote it down to do, and said so on the span that did. */
const recorded = (id: string, kind: string, key: string, minutes: number) =>
  void spans.push({ Timestamp: new Date(ago(minutes)).toISOString(), ServiceName: "api", Environment: "PRD", TraceId: `made-${id}`, SpanId: id, SpanName: "record", EventsTimestamp: [new Date(ago(minutes)).toISOString()], EventsName: ["task.recorded"], EventsAttributes: [{ "task.id": id, "task.kind": kind, "task.key": key }] });

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  // 1 went all the way. 2 waits for its next try. 3 was never picked up. 4 gave up. 5 and 6 gave up the same way.
  attempt("pay-1", "shop.pay", "order:1", 50, "DONE");
  attempt("mail-1", "shop.mail", "order:1", 49, "DONE");
  attempt("pay-2", "shop.pay", "order:2", 40, "DONE");
  attempt("mail-2", "shop.mail", "order:2", 39, "RETRY", { retryAt: NOW + 5 * MINUTE, code: "TOO_FAST" });
  attempt("pay-3", "shop.pay", "order:3", 30, "DONE");
  recorded("mail-3", "shop.mail", "order:3", 30);
  attempt("pay-4", "shop.pay", "order:4", 20, "DONE");
  attempt("mail-4", "shop.mail", "order:4", 19, "FAIL", { code: "MAILBOX_FULL" });
  attempt("mail-5", "shop.mail", "order:5", 18, "FAIL", { code: "MAILBOX_FULL" });
  // It was written down, tried again, and went well: nothing waits.
  recorded("mail-6", "shop.mail", "order:6", 25);
  attempt("mail-6", "shop.mail", "order:6", 24, "RETRY", { code: "TOO_FAST" });
  attempt("mail-6", "shop.mail", "order:6", 23, "DONE");
  // Both gave up and were asked for again: one went through, a worker has the other. One was dismissed, one gave up twice.
  const others = logs.length;
  for (const id of ["again-done", "again-runs", "dismissed", "twice"]) attempt(id, "shop.print", `order:${id}`, 30, "FAIL", { code: "NO_PAPER" });
  attempt("again-done", "shop.print", "order:again-done", 10, "DONE");
  logs.push({ Timestamp: new Date(ago(1)).toISOString(), ServiceName: "worker", Environment: "PRD", SeverityText: "info", TraceId: "trace-again-runs", LogAttributes: { action: "task.started", operation: "task.shop.print", "task.id": "again-runs", "task.key": "order:again-runs", "task.attempt": "2", workerId: "worker-1" } });
  attempt("dismissed", "shop.print", "order:dismissed", 10, "SKIP");
  attempt("twice", "shop.print", "order:twice", 10, "FAIL", { code: "NO_PAPER" });
  for (const log of logs.slice(others)) Object.assign(log, { Environment: "PRESS" });
  // Asked for again, in queues that went on since: a worker died with one two days ago, the app wrote the other down once more five minutes ago.
  const [moved, noted] = [logs.length, spans.length];
  attempt("lost", "shop.ship", "order:lost", 3 * 1440, "FAIL", { code: "NO_ANSWER" });
  logs.push({ Timestamp: new Date(ago(2 * 1440)).toISOString(), ServiceName: "worker", Environment: "PRD", SeverityText: "info", TraceId: "trace-lost", LogAttributes: { action: "task.started", operation: "task.shop.ship", "task.id": "lost", "task.key": "order:lost", "task.attempt": "2", workerId: "gone" } });
  recorded("written", "shop.ship", "order:written", 360);
  attempt("written", "shop.ship", "order:written", 359, "FAIL", { code: "NO_ANSWER" });
  recorded("written", "shop.ship", "order:written", 5);
  // This one failed ten days ago and was taken eight days ago: longer than Vigie looks for what is open.
  attempt("ancient", "shop.ship", "order:ancient", 10 * 1440, "FAIL", { code: "NO_ANSWER" });
  logs.push({ Timestamp: new Date(ago(8 * 1440)).toISOString(), ServiceName: "worker", Environment: "PRD", SeverityText: "info", TraceId: "trace-ancient", LogAttributes: { action: "task.started", operation: "task.shop.ship", "task.id": "ancient", "task.key": "order:ancient", "task.attempt": "2", workerId: "gone" } });
  for (let i = 0; i < 30; i++) {
    recorded(`parcel-${i}`, "shop.ship", `order:p${i}`, 20 - i / 10);
    attempt(`parcel-${i}`, "shop.ship", `order:p${i}`, 19 - i / 10, "DONE");
  }
  for (const row of [...logs.slice(moved), ...spans.slice(noted)]) {
    const { LogAttributes } = Object.assign(row, { Environment: "MOVED" }) as { LogAttributes?: Record<string, string> };
    if (LogAttributes) LogAttributes["workspace.accountId"] = `acc_${LogAttributes["task.id"]}`;
  }
  // A provider refuses all six: each was asked once, and is asked again tomorrow. None of them is due.
  const [putOff, asked] = [logs.length, spans.length];
  for (let i = 0; i < 6; i++) {
    attempt(`refused-${i}`, "shop.mail", `order:r${i}`, 50 - i, "WAIT", { retryAt: NOW + 18 * 60 * MINUTE, code: "PROVIDER_DOWN" });
    Object.assign((logs.at(-1) as { LogAttributes: object }).LogAttributes, { outcome: "skipped" });
    spans.push({ Timestamp: new Date(ago(50 - i)).toISOString(), ServiceName: "worker", TraceId: `trace-refused-${i}-${50 - i}`, SpanId: `asked-${i}`, SpanName: "POST", SpanKind: "Client", StatusCode: "Error", SpanAttributes: { "server.address": "postwing.example", "http.request.method": "POST", "http.response.status_code": "503" } });
  }
  for (const row of [...logs.slice(putOff), ...spans.slice(asked)]) Object.assign(row, { Environment: "REFUSED" });
  // The first to enter is the last to be tried again, and one is due already.
  const [others2, asked2] = [logs.length, spans.length];
  for (let i = 0; i <= 1500; i++) {
    const at = i ? 50 - (i - 1) * 0.02 : 45;
    attempt(`many-${i}`, "shop.mail", `order:many-${i}`, at, "WAIT", { retryAt: i ? NOW + (3 * 60 - i * 0.1) * MINUTE : NOW - MINUTE, code: "PROVIDER_REFUSED" });
    Object.assign((logs.at(-1) as { LogAttributes: object }).LogAttributes, { outcome: "skipped" });
    spans.push({ Timestamp: new Date(ago(at)).toISOString(), ServiceName: "worker", TraceId: `trace-many-${i}-${at}`, SpanId: `many-${i}`, SpanName: "POST", SpanKind: "Client", StatusCode: "Error", SpanAttributes: { "server.address": "postwing.example", "http.request.method": "POST", "http.response.status_code": "503" } });
  }
  for (const row of [...logs.slice(others2), ...spans.slice(asked2)]) Object.assign(row, { Environment: "MANY" });
  const lines = (rows: object[]) => rows.map((row) => JSON.stringify(row)).join("\n");
  await insert("logs", lines(logs));
  await insert("spans", lines(spans));
  const order = defineProcess({ id: "order", title: "Order", subject: "order", keyPrefix: "order:", steps: [step.task("shop.pay", { label: "Paid", expectWithin: "10m" }), step.task("shop.mail", { label: "Receipt", expectWithin: "10m" })] });
  Object.assign(registry, { processes: [{ ...order, file: "processes/order.ts" }] });
  Object.assign(registry.catalog, { tasks: { "shop.pay": {}, "shop.mail": {}, "shop.count": { every: "10m" } } });
}, 60_000);
afterAll(async () => {
  db.query("DELETE FROM definitions").run();
  Object.assign(registry, { processes: before.processes });
  Object.assign(registry.catalog, { tasks: before.tasks });
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("jobs", () => {
  test("a queue with nothing in the period says when it last ran, and only one that did", async () => {
    const minute = (at: number) => Math.floor(at / MINUTE) * MINUTE;
    expect(await queuesLast({ env: "PRD" })).toEqual({ "shop.pay": minute(ago(20)), "shop.mail": minute(ago(18)) });
    expect(await queuesLast({ env: "STG" })).toEqual({});
  });

  test("a run is open until a try settles it, and one that was only written down waits too", async () => {
    const open = await openRuns(scopeOf(input));
    expect(open.map(({ id }) => id).toSorted()).toEqual(["mail-2", "mail-3"]);
    expect(open.find(({ id }) => id === "mail-2")).toMatchObject({ kind: "shop.mail", key: "order:2", tries: 1, next: NOW + 5 * MINUTE, since: ago(39) });
    expect(open.find(({ id }) => id === "mail-3")).toMatchObject({ tries: 0, since: ago(30) });
    expect(await openRuns(scopeOf(input), { kind: "shop.pay" })).toEqual([]);
  });

  test("a queue counts what waits and how long the oldest has", async () => {
    const mail = (await queueBoard(input)).queues.find(({ id }) => id === "shop.mail")!;
    expect(mail).toMatchObject({ waiting: 2, oldest: 39 * MINUTE, noun: "e-mails", gaveUp: 2 });
  });

  test("when a provider refuses all of them nothing waits, and the queue says how many are put off and since when", async () => {
    const mail = (await queueBoard({ ...input, env: "REFUSED" })).queues.find(({ id }) => id === "shop.mail")!;
    expect(mail).toMatchObject({ waiting: 0, later: 6, blocker: { kind: "provider", host: "postwing.example" }, jam: { runs: 6, oldest: 50 * MINUTE, says: "put off" } });
    // Where nobody is in the way, those that wait are the ones that are said.
    expect((await queueBoard(input)).queues.find(({ id }) => id === "shop.mail")!.jam).toEqual({ runs: 2, oldest: 39 * MINUTE, says: "waiting" });
  });

  test("more of them than a list has are counted whole, and one that comes due does not hide the others", async () => {
    const [many, jam] = [{ ...input, env: "MANY" }, { runs: 1500, oldest: 50 * MINUTE, says: "put off" }];
    expect((await queueBoard(many)).queues.find(({ id }) => id === "shop.mail")).toMatchObject({ waiting: 1, later: 1500, jam });
    expect((await queueFile({ ...many, kind: "shop.mail" })).queue).toMatchObject({ jam });
    // Whoever looks at the provider sees the same.
    expect((await providerPage({ ...many, host: "postwing.example" })).waiting).toMatchObject([{ id: "shop.mail", ...jam }]);
  });

  test("runs that gave up are one line for each thing that went wrong", async () => {
    const { causes, rows } = await runList({ ...input, state: "failed" });
    expect(causes).toMatchObject([{ id: "shop.mail MAILBOX_FULL", kind: "shop.mail", message: "The mailbox is full", runs: 2 }]);
    expect(rows.map(({ id }) => id).toSorted()).toEqual(["mail-4", "mail-5"]);
    expect((await runList({ ...input, state: "waiting", q: "order:3" })).rows).toEqual([]);
    expect((await runList({ ...input, state: "waiting", q: "mail-3" })).rows).toMatchObject([{ id: "mail-3", about: "3" }]);
  });

  test("one that was run again or dismissed is no longer among those that failed for good, anywhere", async () => {
    const asked = { ...input, env: "PRESS", kind: "shop.print" };
    const { rows, causes, all } = await runList({ ...asked, state: "failed" });
    expect(rows.map(({ id }) => id)).toEqual(["twice"]);
    expect({ all, runs: causes.map(({ runs }) => runs) }).toEqual({ all: 1, runs: [1] });
    expect(await runsThatMatch({ ...asked, state: "failed" }, 50)).toEqual({ ids: ["twice"], total: 1 });
    expect(await runTotals(asked)).toMatchObject({ gaveUp: 1, running: 1 });
    const { data } = await find({ what: "runs", query: "outcome:failed" }, { environment: "PRESS", project: DEFAULT_PROJECT, from: input.from, to: input.to, now: input.to, limit: 20 });
    expect(Object.fromEntries(data.map(({ id, state }) => [id, state]))).toEqual({ "run:again-done": "done", "run:again-runs": "running", "run:dismissed": "skipped", "run:twice": "failed" });
    // Before anybody pressed, they had all failed.
    expect((await runList({ ...asked, to: ago(15), state: "failed" })).rows).toHaveLength(4);
    expect(await wentThrough(["again-done", "again-runs", "twice"], "PRESS")).toEqual(["again-done"]);
  });

  test("a failed run that was asked for again is in one list, however far its queue went on", async () => {
    const month = { env: "MOVED", from: ago(30 * 1440), to: input.to, kind: "shop.ship" };
    const lists = await Promise.all((["failed", "waiting", "running", "done"] as const).map(async (state) => [state, (await runList({ ...month, state })).rows.map(({ id }) => id).filter((id) => !id.startsWith("parcel-")).toSorted()]));
    expect(Object.fromEntries(lists)).toEqual({ failed: ["ancient", "lost"], waiting: ["written"], running: [], done: [] });
    expect(await runTotals(month)).toMatchObject({ gaveUp: 2, waiting: 1, running: 0, oldest: 5 * MINUTE });
    expect((await queueBoard(month)).queues.find(({ id }) => id === "shop.ship")).toMatchObject({ gaveUp: 2, waiting: 1, running: 0 });
    expect((await runsThatMatch({ ...month, state: "failed" }, 50)).ids.toSorted()).toEqual(["ancient", "lost"]);
    const { data } = await find({ what: "runs", query: "outcome:failed" }, { environment: "MOVED", project: DEFAULT_PROJECT, from: month.from, to: month.to, now: month.to, limit: 20 });
    expect(Object.fromEntries(data.map(({ id, state }) => [id, state]))).toEqual({ "run:ancient": "failed", "run:lost": "failed", "run:written": "waiting" });
    const { found } = await forVigie(() => troubles(month));
    expect([...found.keys()].filter((who) => found.get(who)!.some(({ waits }) => !waits)).toSorted()).toEqual(["acc_ancient", "acc_lost"]);
  });

  test("a process knows where each thing is, and which waits at which step", async () => {
    const actor: Actor = { ...owner, id: "ada", through: "app" };
    const { processes } = await forVigie(() => processBoard(input, actor));
    // 2 and 3 wait for their receipt, 4 never gets one. 5 was not paid here, so its receipt says nothing of a first step.
    expect(processes.find(({ id }) => id === "order")).toMatchObject({ title: "Order", noun: "orders", failed: 2 });
    const { steps } = await forVigie(() => processFile({ ...input, id: "order" }, actor));
    const waits = steps.find(({ label }) => label === "Receipt")!.waits;
    expect(waits.map(({ key, state }) => `${key} ${state}`).toSorted()).toEqual(["order:2 waiting", "order:3 waiting", "order:4 failed", "order:5 failed"]);
  });

  test("a flow that was applied is a process too, with the steps where something can wait", async () => {
    const began = signal("shop.paid", { title: "Paid", fields: { order: field.id("order.id") } });
    const sent = signal("shop.sent", { fields: { order: field.id("order.id") } });
    const arrived = signal("shop.arrived", { fields: { order: field.id("order.id") } });
    const { manifest, problems } = collect([began, sent, arrived, flow("parcel", { by: "order", start: began, steps: { sent: { on: sent, within: "10m" }, arrived: { on: arrived, within: "2d" } } })]);
    expect(problems).toEqual([]);
    keep(DEFAULT_PROJECT, { manifest, places: {}, by: "Ada", note: "" });
    const actor: Actor = { ...owner, id: "ada", through: "app" };
    const steps = [{ kind: "sent", label: "Sent", limit: 10 * MINUTE }, { kind: "arrived", label: "Arrived", limit: 48 * 60 * MINUTE }];
    const { processes } = await forVigie(() => processBoard(input, actor));
    expect(processes.map(({ id }) => id)).toContain("order");
    expect(processes.find(({ id }) => id === "parcel")!.steps).toMatchObject(steps);
    expect((await forVigie(() => processFile({ ...input, id: "parcel" }, actor))).steps).toMatchObject(steps);
  });

  test("a schedule that nobody ever saw run is not late", async () => {
    const day = new Date(NOW).setHours(0, 0, 0, 0);
    const { schedules } = await scheduleBoard({ env: "PRD", to: NOW, day });
    expect(schedules.find(({ id }) => id === "shop.count")).toMatchObject({ state: "", missed: [], last: 0 });
  });

  test("a day of a schedule counts its runs, not the tries they took", async () => {
    const day = new Date(NOW).setHours(0, 0, 0, 0);
    const back = 3 * 24 * 60;
    logs.length = 0;
    for (const [run, end] of ["DONE", "DONE", "FAIL"].entries()) for (const [again, type] of ["RETRY", "RETRY", end].entries()) attempt(`tidy-${run}`, "shop.tidy", "", back + (NOW - day) / MINUTE - 600 - run * 60 - again, type);
    await insert("logs", logs.map((row) => JSON.stringify(row)).join("\n"));
    Object.assign(registry.catalog.tasks, { "shop.tidy": { every: "1h" } });
    const { schedules } = await scheduleBoard({ env: "PRD", to: NOW, day });
    // The day it was first seen is not judged on what came before, and the next ones have none of their 24.
    expect(schedules.find(({ id }) => id === "shop.tidy")!.days.slice(-5)).toEqual([null, { ran: 3, planned: 3, bad: 1 }, { ran: 0, planned: 24, bad: 0 }, { ran: 0, planned: 24, bad: 0 }, expect.objectContaining({ ran: 0, bad: 0 })]);
  });
});

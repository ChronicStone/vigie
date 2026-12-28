import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { forVigie, reading, readingOf } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT, projectNamed } from "../../server/access/store.ts";
import { GOES_ON } from "../../server/answers/tries.ts";
import { bulkDryRun, bulkOne } from "../../server/api/bulk.ts";
import { customerList, troubles } from "../../server/api/customers.ts";
import { type Actor } from "../../server/api/http.ts";
import { APPLICATION } from "../../server/api/place.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { runFile } from "../../server/api/run-file.ts";
import { runList, runsThatMatch, runTotals } from "../../server/api/runs.ts";
import { scheduleBoard, scheduleFile } from "../../server/api/schedules.ts";
import { wentThrough } from "../../server/api/standing.ts";
import { taskHealth, taskKind } from "../../server/api/tasks.ts";
import { config } from "../../server/config.ts";
import { registry } from "../../server/extensions/index.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { findTool } from "../../server/mcp/tools/find.ts";
import { openTool } from "../../server/mcp/tools/open.ts";
import { migrate } from "../../server/schema.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { addProject, owner, startAccounts } from "../support/new-server.ts";

/** Everything that can happen to a run, and every place that says where it is. Each run is in one list, and all of them say the same. */
const NOW = Date.now();
const MINUTE = 60_000;
const [HOUR, DAY] = [60, 1440];
/** BUSY has more events in a week than are read at once. */
const [QUIET, BUSY, OTHER, APP] = ["QUIET", "BUSY", "OTHER", config.mainEnvironment];
const actor: Actor = { ...owner, id: "ada", through: "app" };
type Said = { data: { id: string; state: string }[] };
const find = findTool.run as unknown as (asked: object, call: object) => Promise<Said>;
const open = openTool.run as unknown as (asked: object, call: object) => Promise<object>;
const iso = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();

type Row = { Timestamp: string; [column: string]: unknown };
type Where = { Environment: string; Project?: string };
type Happened = (id: string, where: Where) => { log?: Row; span?: Row; /** When it ended the run. */ over?: number };
const said = (id: string, minutes: number, where: Where, attributes: Record<string, string>): Row => ({ Timestamp: iso(minutes), ServiceName: "worker", SeverityText: "info", TraceId: `t-${id}-${minutes}`, ...where, InstanceId: attributes.workerId, LogAttributes: { "task.id": id, "task.key": `order:${id}`, "workspace.accountId": `acc_${id}`, ...attributes } });
const OUTCOME: Record<string, string> = { DONE: "succeeded", SKIP: "skipped", WAIT: "skipped" };
const ended = (minutes: number, type: string, more: Record<string, string> = {}): Happened => (id, where) => ({ log: said(id, minutes, where, { action: "task.attempt", "task.kind": "ship", workerId: "w1", outcome: OUTCOME[type] ?? "failed", "taskOutcome.type": type, "taskOutcome.code": "X", ...more }), ...(!(GOES_ON as readonly string[]).includes(type) && { over: minutes }) });
/** What a person did to it, as the SDK says it. */
const byHand = (minutes: number, did: string, type: string): Happened => (id, where) => ({ log: said(id, minutes, where, { action: `task.${did}`, operation: "ship", "task.kind": "ship", outcome: "skipped", "taskOutcome.type": type, "taskOutcome.code": type }) });
/** By a worker that said nothing else, unless it is `w1`: that one still answers. */
const taken = (minutes: number, workerId = "gone"): Happened => (id, where) => ({ log: said(id, minutes, where, { action: "task.started", operation: "task.ship", "task.attempt": "2", workerId }) });
const written = (minutes: number, runAt?: number): Happened => (id, where) => ({ span: { Timestamp: iso(minutes), ServiceName: "api", TraceId: `made-${id}-${minutes}`, SpanId: `${id}-${minutes}`, SpanName: "record", ...where, EventsTimestamp: [iso(minutes)], EventsName: ["task.recorded"], EventsAttributes: [{ "task.id": id, "task.kind": "ship", "task.key": `order:${id}`, "workspace.accountId": `acc_${id}`, ...(runAt !== undefined && { "task.runAt": iso(runAt) }) }] } });
/** What happened to another run with the same id. */
const elsewhere = (one: Happened, other: Partial<Where>): Happened => (id, where) => ({ ...one(id, { ...where, ...other }), over: undefined });

type List = "failed" | "waiting" | "running" | "done";
/** Which list each word is in. One that somebody cancelled is in none. */
const LISTS = { failed: "failed", waiting: "waiting", scheduled: "waiting", running: "running", held: "running", done: "done", skipped: "done", cancelled: "none" } as const;
/** The word an agent gets, the one on the page. */
const toldOf = (id: string) => STORIES[id]![0].replace("held", "blocked");
type Word = keyof typeof LISTS;
const STORIES: Record<string, [Word, ...Happened[]]> = {
  "failed": ["failed", ended(3 * HOUR, "FAIL")],
  "failed three times": ["failed", ended(3 * DAY, "FAIL"), ended(2 * DAY, "FAIL"), ended(30, "FAIL")],
  "failed, dismissed": ["skipped", ended(3 * HOUR, "FAIL"), ended(2 * HOUR, "SKIP")],
  "failed, cancelled": ["cancelled", ended(3 * HOUR, "FAIL"), ended(2 * HOUR, "CANCELLED")],
  "failed, went through": ["done", ended(3 * HOUR, "FAIL"), ended(2 * HOUR, "DONE")],
  "failed, went through in the same hour": ["done", ended(50, "FAIL"), ended(40, "DONE")],
  "failed, asked for, went through": ["done", ended(3 * HOUR, "FAIL"), written(50), ended(40, "DONE")],
  "failed twice, a worker died with it": ["failed", ended(4 * DAY, "FAIL"), ended(3 * DAY, "FAIL"), taken(2 * DAY)],
  "failed, a worker died with it": ["failed", ended(3 * DAY, "FAIL"), taken(2 * DAY)],
  "failed, asked for, a worker died with it": ["failed", ended(4 * DAY, "FAIL"), written(3 * DAY), taken(2 * DAY)],
  "failed, put back, a worker died with it": ["failed", ended(4 * DAY, "FAIL"), ended(3 * DAY, "REQUEUED"), taken(2 * DAY)],
  "failed, a worker holds it": ["held", ended(6 * HOUR, "FAIL"), taken(5 * HOUR)],
  "failed, asked for, runs": ["running", written(7 * HOUR), ended(6 * HOUR, "FAIL"), written(6), taken(4, "w1")],
  "failed, asked for, waits": ["waiting", written(7 * HOUR), ended(6 * HOUR, "FAIL"), written(6)],
  "failed, asked for, never taken": ["failed", written(7 * HOUR), ended(6 * HOUR, "FAIL"), written(4 * HOUR)],
  "failed, planned": ["scheduled", written(7 * HOUR), ended(6 * HOUR, "FAIL"), written(5 * HOUR, -60)],
  "failed, planned two days ago for tomorrow": ["scheduled", ended(3 * DAY, "FAIL"), written(2 * DAY, -DAY)],
  "failed, put back, waits": ["waiting", ended(6 * HOUR, "FAIL"), ended(5, "REQUEUED")],
  "failed, put back, never taken": ["failed", ended(6 * HOUR, "FAIL"), ended(4 * HOUR, "REQUEUED")],
  "failed, tried, never taken again": ["failed", written(7 * HOUR), ended(6 * HOUR, "FAIL"), taken(5 * HOUR), ended(5 * HOUR - 1, "RETRY")],
  "failed two days ago, tried, never taken again": ["failed", written(2 * DAY + 1), ended(2 * DAY, "FAIL"), ended(5 * HOUR, "RETRY")],
  "failed ten days ago, asked for, waits": ["waiting", written(10 * DAY + 1), ended(10 * DAY, "FAIL"), written(5)],
  "failed ten days ago, asked for twice, waits": ["waiting", written(10 * DAY + 1), ended(10 * DAY, "FAIL"), written(4 * HOUR), written(5)],
  "failed ten days ago, a worker died with it, asked for, waits": ["waiting", written(10 * DAY + 1), ended(10 * DAY, "FAIL"), written(5 * DAY + 1), taken(5 * DAY), written(5)],
  "failed ten days ago, asked for, runs": ["running", ended(10 * DAY, "FAIL"), written(5 * DAY), taken(4, "w1")],
  "failed ten days ago, asked for, never taken": ["failed", ended(10 * DAY, "FAIL"), written(5 * DAY)],
  "failed ten days ago, asked for eight days ago": ["failed", ended(10 * DAY, "FAIL"), written(8 * DAY)],
  "failed here, went through in another environment": ["failed", ended(5 * HOUR, "FAIL"), elsewhere(ended(4 * HOUR, "DONE"), { Environment: OTHER })],
  "failed here, went through in another project": ["failed", ended(5 * HOUR, "FAIL"), elsewhere(ended(4 * HOUR, "DONE"), { Project: "two" })],
  "went through": ["done", ended(3 * HOUR, "DONE")],
  "went through twice": ["done", ended(5 * HOUR, "DONE"), written(4 * HOUR), ended(3 * HOUR, "DONE")],
  "nothing to do, went through": ["done", ended(5 * HOUR, "SKIP"), ended(3 * HOUR, "DONE")],
  "went through, a worker died with it": ["done", ended(4 * DAY, "FAIL"), ended(3 * DAY, "DONE"), taken(2 * DAY)],
  "went through, put back, never taken": ["done", ended(2 * DAY, "DONE"), ended(5 * HOUR, "REQUEUED")],
  "went through, put back, failed": ["failed", ended(3 * HOUR, "DONE"), ended(150, "REQUEUED"), ended(2 * HOUR, "FAIL")],
  "went through, asked for, waits": ["waiting", ended(3 * HOUR, "DONE"), written(5)],
  "went through, planned two days ago for tomorrow": ["scheduled", ended(3 * DAY, "DONE"), written(2 * DAY, -DAY)],
  "went through, cancelled": ["cancelled", ended(5 * HOUR, "DONE"), written(4 * HOUR), ended(3 * HOUR, "CANCELLED")],
  "went through, cancelled, said to be skipped": ["cancelled", ended(5 * HOUR, "DONE"), ended(3 * HOUR, "CANCELLED", { outcome: "skipped" })],
  "failed, went through, asked for, waits": ["waiting", ended(4 * HOUR, "FAIL"), ended(3 * HOUR, "DONE"), written(5)],
  "cancelled, asked for, waits": ["waiting", ended(5 * HOUR, "CANCELLED"), written(5)],
  "put off, waits": ["waiting", ended(5, "WAIT")],
  "put off until tomorrow": ["scheduled", written(6 * HOUR), ended(5 * HOUR, "WAIT", { "task.retryAt": iso(-DAY) })],
  "put off for a month, until tomorrow": ["scheduled", written(28 * DAY), ended(20 * DAY, "WAIT", { "task.retryAt": iso(10 * DAY) }), ended(10 * DAY, "WAIT", { "task.retryAt": iso(-DAY) })],
  "put off until five minutes ago, waits": ["waiting", written(6 * HOUR), ended(5 * HOUR, "WAIT", { "task.retryAt": iso(5) })],
  "did not work, tried again tomorrow": ["waiting", written(6 * HOUR), ended(5 * HOUR, "RETRY", { "task.retryAt": iso(-DAY) })],
  "waits": ["waiting", written(5)],
  "runs": ["running", written(5), taken(4, "w1")],
  "never ended, a worker holds it": ["held", written(5 * HOUR + 1), taken(5 * HOUR)],
  "never ended, a worker died with it": ["held", written(2 * DAY + 1), taken(2 * DAY)],
  "never ended, tried, never taken again": ["held", written(6 * HOUR), ended(5 * HOUR, "RETRY")],
  "never ended, lost by its worker, never taken again": ["held", written(6 * HOUR), ended(5 * HOUR, "LEASE_LOST")],
  "never ended, put off, never taken again": ["held", written(6 * HOUR), ended(5 * HOUR, "WAIT")],
  "never taken": ["held", written(6 * HOUR)],
  "planned eight days ago for tomorrow": ["scheduled", written(8 * DAY, -DAY)],
  "planned two weeks ahead": ["scheduled", written(13 * DAY, -DAY)],
  "planned two weeks ahead, waits": ["waiting", written(14 * DAY, 2)],
  "planned two weeks ahead, never taken": ["held", written(14 * DAY, 5 * HOUR)],
  "planned two weeks ahead, runs": ["running", written(14 * DAY, 5), taken(4, "w1")],
  "planned two weeks ahead, went through": ["done", written(14 * DAY, 5), ended(4, "DONE")],
  "planned two weeks ahead, cancelled the next day": ["cancelled", written(14 * DAY, -DAY), ended(13 * DAY, "CANCELLED")],
  "failed ten days ago, planned eight days ago for tomorrow": ["scheduled", ended(10 * DAY, "FAIL"), written(8 * DAY, -DAY)],
  "failed, went through in the same millisecond": ["done", ended(30, "FAIL"), ended(30, "DONE")],
  "went through, failed in the same millisecond": ["done", ended(30, "DONE"), ended(30, "FAIL")],
};
const ids = Object.keys(STORIES);
const TURNS = 30;
const lines = (rows: object[]) => rows.map((row) => JSON.stringify(row)).join("\n");
const put = async (happened: ReturnType<Happened>[]) => {
  await insert("logs", lines(happened.flatMap(({ log }) => log ?? [])));
  await insert("spans", lines(happened.flatMap(({ span }) => span ?? [])));
};
const happenedTo = (id: string, where: Where) => STORIES[id]!.slice(1).map((one) => (one as Happened)(id, where));

beforeAll(async () => {
  await startAccounts();
  await migrate();
  addProject("two");
  for (let day = 1; day <= 6; day++)
    await exec(`INSERT INTO run_events (Timestamp, Environment, Run, TaskId, TaskKind, Said, Place, Settled, Outcome) SELECT fromUnixTimestamp64Milli(toInt64(${NOW - day * DAY * MINUTE} - number * 200)) AS Timestamp, '${BUSY}', number + ${day * 1e6} AS Run, toString(Run), 'mail', 'ended', toUnixTimestamp64Micro(toDateTime64(Timestamp, 6)) * 4 + 2, 1, 'succeeded' FROM numbers(350000) SETTINGS max_threads = 1, max_insert_threads = 1, max_block_size = 65536`);
  for (const Environment of [QUIET, BUSY]) {
    // Its queue goes on: what waited for hours has been passed by.
    const turns = Array.from({ length: TURNS }, (_, i) => [written(20 - i / 10), ended(19 - i / 10, "DONE")].map((one) => one(`turn-${i}`, { Environment })));
    await insert("logs", lines([{ Timestamp: iso(0), ServiceName: "worker", SeverityText: "info", Environment, Body: "ready", InstanceId: "w1", LogAttributes: { workerId: "w1" } }]));
    await put([...turns.flat(), ...ids.flatMap((id) => happenedTo(id, { Environment }))]);
  }
}, 120_000);
afterAll(() => exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false }));

const inside = <T>(ask: () => T) => {
  const { id, dataKey } = projectNamed(authDb, "default")!;
  return reading(readingOf(actor.access, { id, dataKey }), ask);
};
const callOf = ({ env, from }: { env: string; from: number }) => ({ environment: env, project: DEFAULT_PROJECT, from, to: NOW, now: NOW, limit: 100, actor });
const SPANS = { "30 days": 30 * DAY, "7 days": 7 * DAY, "a day": DAY, "an hour": HOUR };

describe.each([QUIET, BUSY])("where a run is, in %s", (env) => {
  // What is asked for many runs at once is only for the environment of the application.
  beforeAll(() => void Object.assign(APPLICATION, { environment: env }));
  afterAll(() => void Object.assign(APPLICATION, { environment: APP }));
  test.each(Object.entries(SPANS))("every list and figure says the same, over %s", (_, span) => inside(async () => {
    const period = { env, from: NOW - span * MINUTE, to: NOW };
    const asked = { ...period, kind: "ship" };
    const listed = async (state: List) => {
      const { rows, causes, all } = await runList({ ...asked, state });
      return { ids: rows.map(({ id }) => id).filter((id) => ids.includes(id)).toSorted(), causes: causes.reduce((sum, { runs }) => sum + runs, 0), n: rows.length, all };
    };
    const lists = { failed: await listed("failed"), waiting: await listed("waiting"), running: await listed("running"), done: await listed("done") };
    const placesOf = (id: string) => Object.entries(lists).flatMap(([place, { ids: here }]) => here.filter((one) => one === id).map(() => place));
    // A run that is over is in the lists of the period in which it ended. One that is not over is in all of them.
    const placeOf = (id: string) => {
      const list = LISTS[STORIES[id]![0]];
      const over = Math.min(...happenedTo(id, { Environment: env }).map((one) => one.over ?? Infinity));
      return list === "none" || ((list === "failed" || list === "done") && over > span) ? [] : [list];
    };
    // Past a million events in the period, one that went through twice counts twice, and one that was cancelled after it is only taken out when that was said to be a failure.
    const placed = (id: string) => (env === BUSY ? [...new Set(placesOf(id))].filter(() => id !== "went through, cancelled, said to be skipped") : placesOf(id));
    expect(Object.fromEntries(ids.map((id) => [id, placed(id)]))).toEqual(Object.fromEntries(ids.map((id) => [id, placeOf(id)])));

    const totals = await runTotals(asked);
    const queue = (await queueBoard(period)).queues.find(({ id }) => id === "ship")!;
    const planned = ids.filter((id) => STORIES[id]![0] === "scheduled").length;
    const figures = { failed: lists.failed.n, waiting: lists.waiting.n - planned, running: lists.running.n, done: lists.done.n };
    expect({ failed: totals.gaveUp, waiting: totals.waiting, running: totals.running, done: totals.finished }).toEqual(figures);
    expect({ failed: queue.gaveUp, waiting: queue.waiting, running: queue.running, done: queue.finished }).toEqual(figures);
    expect(totals.held).toBe(ids.filter((id) => STORIES[id]![0] === "held").length);
    expect(lists.failed.causes).toBe(figures.failed);

    const { found } = await troubles(period);
    expect(ids.filter((id) => found.get(`acc_${id}`)?.some(({ waits }) => !waits)).toSorted()).toEqual(lists.failed.ids);
    for (const state of ["failed", "waiting", "running", "done"] as const) expect((await runsThatMatch({ ...asked, state }, 200)).ids.filter((id) => ids.includes(id)).toSorted()).toEqual([...new Set(lists[state].ids)]);
    if (lists.failed.n) {
      const retry = await bulkDryRun({ ...period, action: "requeue", filter: { state: "failed", kind: "ship" } }, actor);
      expect({ ids: bulkOne(retry.id).eligible.toSorted(), left: retry.left }).toEqual({ ids: lists.failed.ids, left: [] });
    }

    const { data } = await find({ what: "runs" }, callOf(period));
    const seen = data.map(({ id, state }) => ({ id: id.slice(4), state })).filter(({ id }) => ids.includes(id));
    expect(Object.fromEntries(seen.map(({ id, state }) => [id, state]))).toEqual(Object.fromEntries(seen.map(({ id }) => [id, toldOf(id)])));
  }), 60_000);

  test("its page and an agent say the same", () => inside(async () => {
    const says: Record<string, { page: string; open: string }> = {};
    for (const id of ids) {
      const opened = JSON.stringify(await open({ id: `run:${id}` }, callOf({ env, from: NOW - DAY * MINUTE })));
      const { state } = await runFile({ env, id, to: NOW }, actor);
      if (/^planned.*(?:for tomorrow|ahead)$/.test(id)) expect(opened).toContain(`Planned for ${iso(-DAY).slice(0, 19)}`);
      says[id] = { page: state.toLowerCase(), open: /"state":"(\w+)"/.exec(opened)?.[1] ?? opened };
      const [word] = STORIES[id]!;
      if (word === "failed") expect(opened).toContain("It will not be tried again");
      else if (word !== "cancelled") expect(opened).not.toContain("It will not be tried again");
    }
    expect(says).toEqual(Object.fromEntries(ids.map((id) => [id, { page: STORIES[id]![0].replace("scheduled", "waiting"), open: toldOf(id) }])));
    expect((await wentThrough(ids, env)).toSorted()).toEqual(ids.filter((id) => STORIES[id]![0] === "done").toSorted());
  }), 120_000);
});

/** A schedule that is one row of the app, for years: each time it wakes is a run, whatever its id is. */
describe("a job whose runs all have the same id", () => {
  const env = "ONE_ID";
  const [EVERY, TIMES] = [15, 40];
  const wakes = Array.from({ length: TIMES }, (_, i) => (TIMES - i) * EVERY - 7);
  // The app says the start of some and not of others; one was tried twice, one gave up, and one runs now.
  const [twice, broke] = [wakes[10]!, wakes[20]!];
  beforeAll(() => put([
    ...wakes.flatMap((at) => [taken(at + 1, "w1"), ...(at === twice ? [ended(at + 0.5, "RETRY")] : []), ended(at, at === broke ? "FAIL" : "DONE")]),
    taken(1, "w1"),
  ].map((one) => one("sweep", { Environment: env }))));

  test("each is counted, and each is in the list with what tells it from the others", () => inside(async () => {
    const period = { env, from: NOW - DAY * MINUTE, to: NOW };
    const { finished, gaveUp, running } = await runTotals({ ...period, kind: "ship" });
    expect({ finished, gaveUp, running }).toEqual({ finished: TIMES - 1, gaveUp: 0, running: 1 });
    const { rows } = await runList({ ...period, state: "done" });
    expect(rows.map(({ id, trace }) => `${id} ${trace}`)).toEqual(wakes.filter((at) => at !== broke).toReversed().map((at) => `sweep t-sweep-${at}`));
    expect((await runList({ ...period, state: "running" })).rows.map(({ id }) => id)).toEqual(["sweep"]);
  }), 60_000);

  test("its schedule missed nothing", () => inside(async () => {
    Object.assign(registry.catalog.tasks, { ship: { every: "15m" } });
    try {
      const { schedules: [one] } = await scheduleBoard({ env, to: NOW, day: NOW - 9 * HOUR * MINUTE });
      expect({ ran: one!.ran.length, missed: one!.missed, state: one!.state }).toEqual({ ran: 36, missed: [], state: "" });
      const { runs } = await scheduleFile({ env, to: NOW, id: "ship" });
      expect(runs.length).toBe(14);
      expect(one!.days.reduce((sum, day) => sum + (day?.ran ?? 0), 0)).toBe(TIMES);
      expect(one!.days.reduce((sum, day) => sum + (day?.bad ?? 0), 0)).toBe(1);
      expect((await taskKind({ env, from: NOW - DAY * MINUTE, to: NOW, kind: "ship" })).stats.runs).toBe(TIMES);
    } finally {
      delete (registry.catalog.tasks as Record<string, unknown>).ship;
    }
  }), 60_000);
});

/** The runs of a job with a new id each time: ten of each, however often each was tried and whatever people did to them. */
describe.each<[string, (at: number) => Happened[], bad: number]>([
  ["an app that never says why a try failed", (at) => [ended(at + 2, "", { outcome: "failed" }), ended(at + 1, "", { outcome: "failed" }), ended(at, "DONE")], 0],
  ["failed, then ignored", (at) => [ended(at + 2, "FAIL"), byHand(at, "ignored", "IGNORED")], 0],
  ["failed, put back, went through", (at) => [ended(at + 2, "FAIL"), byHand(at + 1, "requeued", "REQUEUED"), ended(at, "DONE")], 0],
  ["failed, put back, failed again", (at) => [ended(at + 2, "FAIL"), byHand(at + 1, "requeued", "REQUEUED"), ended(at, "FAIL")], 10],
  ["tried three times", (at) => [ended(at + 2, "RETRY", { "task.attempt": "1" }), ended(at + 1, "RETRY", { "task.attempt": "2" }), ended(at, "DONE", { "task.attempt": "3" })], 0],
  ["cancelled before it ran", (at) => [byHand(at, "cancelled", "CANCELLED")], 0],
])("ten runs: %s", (what, story, bad) => {
  const env = `TEN_${what}`;
  const TEN = Array.from({ length: 10 }, (_, i) => 5 + i * 15);
  beforeAll(() => put(TEN.flatMap((at) => story(at).map((one) => one(`run-${at}`, { Environment: env })))));

  test("they are ten in every figure", () => inside(async () => {
    Object.assign(registry.catalog.tasks, { ship: { every: "15m" } });
    try {
      const period = { env, from: NOW - DAY * MINUTE, to: NOW };
      const { schedules: [one] } = await scheduleBoard({ env, to: NOW, day: NOW - 9 * HOUR * MINUTE });
      const { runs } = await scheduleFile({ env, to: NOW, id: "ship" });
      expect({
        kind: (await taskKind({ ...period, kind: "ship" })).stats.runs, health: (await taskHealth(period)).rows.find(({ kind }) => kind === "ship")!.runs,
        marks: one!.ran.length, missed: one!.missed.length, days: one!.days.reduce((sum, day) => sum + (day?.ran ?? 0), 0), bad: one!.days.reduce((sum, day) => sum + (day?.bad ?? 0), 0), page: runs.length, badThere: runs.filter((run) => run.bad).length,
      }).toEqual({ kind: 10, health: 10, marks: 10, missed: 0, days: 10, bad, page: 10, badThere: bad });
    } finally {
      delete (registry.catalog.tasks as Record<string, unknown>).ship;
    }
  }), 60_000);
});

/** It asks a provider for something that is not there yet, and looks again four times a day, for months. */
test("a run that is put off again and again says how often, since when and why", async () => {
  const [env, TIMES] = ["LATER", 230];
  await put(Array.from({ length: TIMES }, (_, i) => ended((TIMES - i) * 6 * HOUR, "WAIT", { "task.attempt": "1", "taskOutcome.code": "NOT_THERE_YET" })("later", { Environment: env })));
  await inside(async () => {
    const file = await runFile({ id: "later", env, to: NOW }, actor);
    expect([file.state, file.putOff, file.rounds.length]).toEqual(["WAITING", { times: TIMES, pace: 6 * HOUR * MINUTE, why: "NOT_THERE_YET" }, 0]);
    expect(Math.round((NOW - file.began) / MINUTE)).toBe(TIMES * 6 * HOUR);
    // One that failed on the way is a try among them, and what it waits for is still said.
    await put([ended(30, "RETRY", { "task.attempt": "1", "error.message": "Refused" })("later", { Environment: env })]);
    const again = await runFile({ id: "later", env, to: NOW }, actor);
    expect(again.putOff).toMatchObject({ why: "NOT_THERE_YET" });
    expect(new Set(again.logs.map(({ says }) => says))).toEqual(new Set(["Put off: NOT_THERE_YET", "X: Refused"]));
    // The list says the two apart too: what was too early is not one of the tries that it is allowed.
    const { rows } = await runList({ env, from: NOW - 100 * DAY * MINUTE, to: NOW, state: "waiting" });
    expect(rows).toMatchObject([{ id: "later", tries: 1, putOff: TIMES }]);
    // Its page, the list and the queue say the same: since the first of them, long before the last days.
    expect(rows[0]!.at).toBe(file.began);
    expect((await queueBoard({ env, from: NOW - HOUR * MINUTE, to: NOW })).queues.find(({ id }) => id === rows[0]!.kind)?.oldest).toBe(NOW - file.began);
  });
}, 60_000);

const TEN = 10;
/** [how long ago each try ended, in minutes, and how], and whether the lists say what the page says. */
test.each<[string, [ago: number, type: string][], boolean]>([
  ["and nobody asked for an hour at the edge of the week", Array.from({ length: 20 * 24 * 6 }, (_, i): [number, string] => [(i + 1) * TEN, "WAIT"]).filter(([ago]) => ago < 7 * DAY - 40 || ago > 7 * DAY + 20), true],
  ["and only failed since", [...Array.from({ length: 92 }, (_, i): [number, string] => [(i * 6 + 8 * 24) * HOUR, "WAIT"]), [2 * HOUR, "RETRY"], [HOUR, "RETRY"]], true],
  ["and one with its id went through in between", [...Array.from({ length: 100 }, (_, i): [number, string] => [(i * 6 + 80) * HOUR, "WAIT"]), [3 * DAY, "DONE"], ...Array.from({ length: 8 }, (_, i): [number, string] => [(i + 1) * 6 * HOUR, "WAIT"])], false],
])("a run put off for weeks has one story: %s", async (title, tries, same) => {
  const env = `WEEKS ${title}`;
  await put(tries.map(([ago, type]) => ended(ago, type, { "task.attempt": "1" })("weeks", { Environment: env })));
  await inside(async () => {
    const [file, { rows: [row] }] = await Promise.all([runFile({ id: "weeks", env, to: NOW }, actor), runList({ env, from: NOW - DAY * MINUTE, to: NOW, state: "waiting" })]);
    const off = tries.filter(([, type]) => type === "WAIT").length;
    if (same) expect([row!.putOff, row!.at]).toEqual([off, file.began]);
    // It is never older than these days say, for the sake of one that is over.
    else expect(NOW - row!.at).toBeLessThanOrEqual(7 * DAY * MINUTE);
  });
}, 60_000);

/** Only the last lines of a run are read, and how often it was put off is counted over all of them. */
test.each<[string, number, (i: number) => [type: string, attempt: number], number]>([
  ["every other time it failed", 400, (i) => (i % 2 ? ["WAIT", 1] : ["RETRY", 1]), 200],
  ["it was tried again at once 400 times before", 402, (i) => (i < 400 ? ["AGAIN", 1] : ["WAIT", 1]), 2],
  ["others with its id went through before", 302, (i) => (i < 300 ? ["DONE", 1] : ["WAIT", 1]), 2],
  ["others with its id were put off before", 520, (i) => (i === 250 ? ["DONE", 1] : ["WAIT", 1]), 269],
  ["it failed 150 times first", 360, (i) => (i < 150 ? ["RETRY", 1] : ["WAIT", 1]), 210],
])("a run says how many times it was put off: %s", async (title, count, how, times) => {
  const env = `OFTEN ${title}`;
  await put(Array.from({ length: count }, (_, i) => {
    const [type, attempt] = how(i);
    return ended((count - i) * 2, type, { "task.attempt": String(attempt), "task.run": String(i + 1) })("often", { Environment: env });
  }));
  await inside(async () => {
    const file = await runFile({ id: "often", env, to: NOW }, actor);
    expect(file.putOff?.times).toBe(times);
  });
}, 60_000);

test("what a person did by hand is no try, nor a time that it was put off", async () => {
  const env = "PRESSED";
  await put([ended(30, "WAIT")("pressed", { Environment: env }), byHand(5, "run_now", "REQUEUED")("pressed", { Environment: env }), ended(30, "RETRY")("asked", { Environment: env }), byHand(5, "requeued", "REQUEUED")("asked", { Environment: env })]);
  await inside(async () => {
    const { rows } = await runList({ env, from: NOW - DAY * MINUTE, to: NOW, state: "waiting" });
    expect(rows.map(({ id, tries, putOff }) => [id, tries, putOff]).toSorted()).toEqual([["asked", 1, 0], ["pressed", 0, 1]]);
  });
});

/** An app that says nothing when it writes a run down, and lets Vigie read its queue. */
test("what the app has in its queue is never said of another run", async () => {
  const [before, at] = [config.appDatabaseUrl, { env: APP, from: NOW - DAY * MINUTE, to: NOW }];
  await put([ended(30, "DONE")("over", { Environment: APP }), ended(20, "FAIL")("broke", { Environment: APP })]);
  const row = (Id: string, State: string, minutes: number) => ({ Id, Environment: APP, Kind: "mail", Key: `mail:${Id}`, State, RunAt: iso(minutes), CreatedAt: iso(9), UpdatedAt: iso(5) });
  await insert("task_mirror", lines([row("queued", "QUEUED", 5), row("planned", "QUEUED", -60), row("taken", "RUNNING", 5), row("deleted", "GONE", 5), row("over", "QUEUED", 5)]));
  Object.assign(config, { appDatabaseUrl: "postgres://nobody@127.0.0.1:1/none" });
  db.query("INSERT OR REPLACE INTO settings (key, value) VALUES ('mirror.tasks.at', ?)").run(String(Date.now()));
  try {
    await inside(async () => {
      const listed = async (state: List, q?: string) => (await runList({ ...at, state, ...(q && { q }) })).rows.map(({ id }) => id).toSorted();
      expect({ failed: await listed("failed"), waiting: await listed("waiting"), running: await listed("running"), done: await listed("done") }).toEqual({ failed: ["broke"], waiting: ["planned", "queued"], running: ["taken"], done: ["over"] });
      expect(await listed("waiting", "queued")).toEqual(["queued"]);
      for (const [id, word] of [["over", "done"], ["broke", "failed"]] as const) {
        expect((await runFile({ env: APP, id, to: NOW }, actor)).state.toLowerCase()).toBe(word);
        expect(JSON.stringify(await open({ id: `run:${id}` }, callOf(at)))).toContain(`"state":"${word}"`);
      }
      expect((await find({ what: "runs" }, callOf(at))).data.map(({ id, state }) => `${id} ${state}`).toSorted()).toEqual(["run:broke failed", "run:over done"]);
    });
  } finally {
    Object.assign(config, { appDatabaseUrl: before });
  }
}, 60_000);

/** An app that never says why a try failed: each run it retries has failed, and went through. */
test("a month of 10,000 retried runs a day", async () => {
  const month = { env: "MONTH", from: NOW - 30 * DAY * MINUTE, to: NOW };
  const put = (outcome: string, day: number, rows: number, back: number) => exec(`INSERT INTO logs (Timestamp, ServiceName, Environment, SeverityText, TraceId, LogAttributes) SELECT fromUnixTimestamp64Milli(toInt64(${NOW} - ${back + day * DAY * MINUTE} - number)), 'worker', 'MONTH', 'info', toString(number), map('task.id', toString(number + ${day * 1e6}), 'task.kind', concat('k', toString(number % 20)), 'task.key', concat('order:', toString(number)), 'workspace.accountId', concat('acc_', toString(number % 50)), 'action', 'task.attempt', 'workerId', 'w', 'outcome', '${outcome}', 'taskOutcome.type', '', 'taskOutcome.code', 'X') FROM numbers(${rows})`);
  for (let day = 0; day < 29; day++) {
    await put("failed", day, 10_000, 2 * MINUTE);
    await put("succeeded", day, 10_000, MINUTE);
  }
  await exec(`INSERT INTO logs (Timestamp, ServiceName, Environment, SeverityText, TraceId, LogAttributes) SELECT fromUnixTimestamp64Milli(toInt64(${NOW - 1000})), 'worker', 'MONTH', 'info', toString(number), map('task.id', concat('still-', toString(number)), 'task.kind', 'k1', 'workspace.accountId', 'acc_1', 'action', 'task.attempt', 'workerId', 'w', 'outcome', 'failed', 'taskOutcome.code', 'X') FROM numbers(7)`);
  await forVigie(async () => {
    expect((await queueBoard(month)).queues.reduce((sum, { gaveUp }) => sum + gaveUp, 0)).toBe(7);
    expect((await runList({ ...month, state: "failed" })).all).toBe(7);
    expect((await runsThatMatch({ ...month, state: "failed" }, 100)).total).toBe(7);
    expect((await customerList(month)).rows.length).toBeGreaterThan(0);
  });
}, 120_000);

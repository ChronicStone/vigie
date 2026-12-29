/** The line a team gives its runs and its requests, read from a real store. Everything here is invented. */
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { collect } from "../../server/builder/collect.ts";
import { about, entity, field, flow, monitor, named, project, signal, tasks } from "../../server/builder/index.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { processBoard, processFile } from "../../server/api/process-board.ts";
import { runList } from "../../server/api/runs.ts";
import { runFile } from "../../server/api/run-file.ts";
import { thingList } from "../../server/api/definitions.ts";
import { thingFile } from "../../server/api/thing-file.ts";
import { against } from "../../server/definitions/against.ts";
import { linesOf } from "../../server/definitions/known.ts";
import { seenLately } from "../../server/definitions/one.ts";
import { keep } from "../../server/definitions/store.ts";
import { alertsOf, valueNow } from "../../server/definitions/watching.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { owner } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const now = Date.now();
const ada = { ...owner, id: "ada", through: "app" as const };
const kv = (of: Record<string, string>) => Object.entries(of).map(([key, value]) => ({ key, value: { stringValue: value } }));
const run = (n: number, more: Record<string, string> = {}) => ({ timeUnixNano: `${now - 60_000 * (n + 1)}000000`, traceId: `${n}`.padStart(32, "a"), body: { stringValue: "" }, attributes: kv({ "task.id": `tsk_${n}`, "task.kind": "receipts.email", "task.key": `receipt:${n}`, "task.payload.orderId": `${7700 + n}`, "order.total": `${n * 10}`, outcome: "succeeded", durationMs: "6000", ...more }) });

/** Three orders were refused at first. The second try of one worked, one failed for good, one is tried again later. */
const tried = (order: string, n: number, outcome: string, more = {}) => run(n, { ...more, "task.id": `tsk_${order}`, "task.kind": "payments.capture", "task.key": order, "task.payload.orderId": order, outcome });

const receipt = named.job<{ orderId: string; to: string }>("receipts.email");
const packing = (id: string, kind: string) => signal(id, { from: tasks.of(named.job(kind)).where({ outcome: "succeeded" }), fields: { order: field.id("task.payload.orderId") } });
const step = (order: string, kind: string, n: number, outcome = "succeeded") => run(n, { "task.id": `tsk_${kind}_${order}`, "task.kind": kind, "task.key": order, "task.payload.orderId": order, outcome });
const { manifest } = collect([
  flow("packing", { by: "order", start: packing("order.paid", "orders.pay"), steps: { packed: { on: packing("order.packed", "orders.pack"), within: "10m" }, sent: { on: packing("order.sent", "orders.send"), within: "10m" } } }),
  project("shop", {}),
  entity("order", { ids: ["orderId"] }),
  about(receipt, { within: "5s", notify: "shop", says: (run) => `Receipt for order ${run.payload.orderId}`, columns: (run) => ({ Total: field.money(run.attributes["order.total"], "EUR"), Order: run.payload.orderId, To: run.payload.to }) }),
  about(named.route("/orders/:id/pay"), { says: (request) => `Order ${request.params.id}` }),
]);

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  keep(DEFAULT_PROJECT, { manifest, places: {}, by: "Lena", note: "" });
  const records = [step("order_4400", "orders.note", 5), step("order_14400", "orders.note", 5), step("a-55", "orders.note", 5), step("b-55", "orders.note", 5), step("9001", "orders.pay", 20), step("9001", "orders.pack", 18), step("9001", "orders.send", 14), step("9002", "orders.pay", 40), step("9002", "orders.pack", 35), step("9002", "orders.send", 30, "failed"), step("9003", "orders.pay", 45), tried("8001", 31, "failed"), tried("8001", 30, "succeeded"), tried("8002", 31, "failed"), tried("8002", 30, "failed"), tried("8003", 30, "failed", { "task.retryAt": new Date(now + 60_000).toISOString() }), ...Array.from({ length: 6 }, (_, n) => run(n)), run(9, { "task.kind": "receipts.render" }), { ...run(20), traceId: "b".repeat(32), attributes: kv({ method: "POST", "route.pattern": "/orders/:id/pay", status: "200", "route.params.id": "7781", durationMs: "20" }) }];
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "shop-worker" }) }, scopeLogs: [{ logRecords: records }] }] }, { ...HERE, environment: "PRD" });
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "shop-worker" }) }, scopeLogs: [{ logRecords: [{ ...step("1", "orders.pay", 0), timeUnixNano: `${now - 1}000000` }] }] }] }, { ...HERE, environment: "NEW" });
  await flushAll();
}, 60_000);
afterAll(async () => { db.query("DELETE FROM definitions").run(); if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

describe.skipIf(!CH)("in the team's own words", () => {
  const moment = { env: "PRD", from: now - 3_600_000, to: now + 60_000 };
  afterEach(() => void setSystemTime());
  test("each run has its line and its columns; a job nobody spoke of keeps its key", async () => {
    const { rows } = await runList({ ...moment, state: "done" });
    const [first] = rows.filter(({ kind }) => kind === "receipts.email");
    expect(first).toMatchObject({ about: "Receipt for order 7700", said: true, columns: [{ label: "Total", value: "0", kind: "money", currency: "EUR" }, { label: "Order", value: "7700", thing: { entity: "order", id: "7700" } }, { label: "To", value: null }] });
    expect(rows.find(({ kind }) => kind === "receipts.render")).toMatchObject({ about: "9" });
    expect(rows.find(({ kind }) => kind === "receipts.render")).not.toHaveProperty("said");
    expect(await runFile({ id: "tsk_3", env: "PRD", to: now }, owner)).toMatchObject({ about: "Receipt for order 7703", said: true });
  });
  test("so has a request, by the path of its route", async () => {
    const trace = "b".repeat(32);
    expect((await linesOf("request", [{ id: trace, names: ["POST /orders/:id/pay", "/orders/:id/pay"] }], moment)).get(trace)?.says).toBe("Order 7781");
  });
  test("each step of a flow has when it began, when it was over, and the run behind it", async () => {
    const [minute, ada] = [60_000, { ...owner, id: "ada", through: "app" as const }];
    const { road } = await thingFile({ entity: "order", id: "9001", ...moment }, ada);
    expect(road).toMatchObject({ began: now - 21 * minute, ended: now - 15 * minute, steps: [
      { kind: "packed", state: "done", from: now - 21 * minute, to: now - 19 * minute, run: "tsk_orders.pack_9001" },
      { kind: "sent", state: "done", from: now - 19 * minute, to: now - 15 * minute, run: "tsk_orders.send_9001" },
    ] });
    // What stopped it is no step that happened: it is the last try of the job that makes it.
    const stuck = (await thingFile({ entity: "order", id: "9002", ...moment }, ada)).road!;
    expect(stuck.steps[stuck.at]).toMatchObject({ kind: "sent", late: true, run: "tsk_orders.send_9002" });
  });
  test("one that began before the period counts while it waits, and in the period where it ended", async () => {
    const ada = { ...owner, id: "ada", through: "app" as const };
    const last = (minutes: number) => ({ env: "PRD", from: now - minutes * 60_000, to: now });
    const counted = async (minutes: number) => { const { underWay, late, finished } = (await processBoard(last(minutes), ada)).processes.find(({ id }) => id === "packing")!; return { underWay, late, finished }; };
    // 9002 and 9003 were paid 40 minutes ago and are not sent: late, whatever the period. 9001 was paid 21 minutes ago and sent 15 minutes ago.
    expect(await counted(10)).toEqual({ underWay: 2, late: 2, finished: 0 });
    expect(await counted(17)).toEqual({ underWay: 2, late: 2, finished: 1 });
    expect(await counted(60)).toEqual({ underWay: 2, late: 2, finished: 1 });
    const long = (await processBoard(last(60 * 24), ada)).processes.find(({ id }) => id === "packing")!;
    // The columns of a step add up to the figure over them.
    expect(long.steps.map(({ passed }) => passed!.reduce((sum, n) => sum + n, 0))).toEqual(long.steps.map(({ through }) => through));
    expect((await processFile({ ...last(10), id: "packing" }, ada)).steps.map(({ waits }) => waits.map(({ key }) => key))).toEqual([["9003"], ["9002"]]);
  });
  test("a list counts what ended badly, not a try that was made again and worked", async () => {
    const seen = new Map((await seenLately({ ids: ["orderId"] }, moment)).map((one) => [one.id, one]));
    expect(seen.get("8001")).toMatchObject({ events: 2, failed: 0 });
    expect(seen.get("8002")).toMatchObject({ events: 2, failed: 1 });
    expect(seen.get("8003")).toMatchObject({ events: 1, failed: 0 });
  });
  test("only the ones that failed are as many as the figure says, on each page and when one is looked for", async () => {
    const list = (more = {}) => thingList({ entity: "order", ...moment, page: 0, ...more }, ada);
    const [every, failed, found, worked] = await Promise.all([list(), list({ failed: true }), list({ failed: true, page: undefined, q: "Order 8002" }), list({ failed: true, page: undefined, q: "8001" })]);
    expect(failed).toMatchObject({ of: every.failing, failing: every.failing });
    expect(failed.rows.map(({ id }) => id)).toEqual(every.rows.filter((one) => one.failed > 0).map(({ id }) => id));
    expect(failed.rows.map(({ id }) => id).toSorted()).toEqual(["8002", "9002"]);
    expect(found.rows.map(({ id }) => id)).toEqual(["8002"]);
    expect(worked.rows).toEqual([]);
  });
  test("page by page they are the same ones in the same order, and a page after the last one is the first", async () => {
    const all = (await seenLately({ ids: ["orderId"] }, moment)).map(({ id }) => id);
    const paged = await Promise.all([0, 2, 4].map((after) => seenLately({ ids: ["orderId"] }, moment, 2, "", after)));
    expect(paged.flat().map(({ id }) => id)).toEqual(all.slice(0, 6));
    expect(paged.flat().every(({ of }) => of === all.length)).toBe(true);
    const [first, beyond] = await Promise.all([0, 9].map((page) => thingList({ entity: "order", ...moment, page }, ada)));
    expect(first!.rows.length).toBeGreaterThan(0);
    expect(beyond).toEqual(first!);
  });
  test("one that is looked for is found by the number people say, whenever it was", async () => {
    const at = { env: "PRD", from: now - 60_000, to: now };
    const ids = async (q?: string) => (await thingList({ entity: "order", ...at, ...(q && { q }) }, ada)).rows.map(({ id }) => id).toSorted();
    expect(await ids()).not.toContain("9002");
    expect(await ids("Order 9002")).toEqual(["9002"]);
    expect(await ids("800")).toEqual(["8001", "8002", "8003"]);
    expect(await ids("zzz")).toEqual([]);
  });
  test("the number people say opens its page too, when it can be only one", async () => {
    const opened = async (id: string) => (await thingFile({ entity: "order", id, ...moment }, { ...owner, id: "ada", through: "app" })).thing!;
    expect(await opened("4400")).toMatchObject({ id: "order_4400", events: [{ job: "orders.note" }] });
    for (const id of ["400", "55"]) await expect(opened(id)).rejects.toThrow("This order is gone");
    await expect(thingFile({ entity: "parcel", id: "1", ...moment }, ada)).rejects.toThrow("This page is gone");
  });
  test("before it is in use, a flow of jobs says which step would stay empty, and why", async () => {
    const steps = { paid: { on: named.job("orders.pay") }, sent: { on: named.job("orders.send") }, wrapped: { on: named.job("orders.wrap"), optional: true }, left: { on: named.job("orders.leave") } } as const;
    const said = async (order: ReturnType<typeof entity>) => (await against(collect([flow("shipping", { by: order, steps })]).manifest, DEFAULT_PROJECT, "PRD", owner, now)).filter(({ at }) => at.startsWith("flows/shipping.steps"));
    const never = { at: "flows/shipping.steps.left", good: false, says: "orders.leave did not run in the last 7 days." };
    // These runs have "9001" as a key, and "order:9001" is what names an order.
    const silent = (step: string, job: string, runs: number) => ({ at: `flows/shipping.steps.${step}`, good: false, says: `None of the ${runs} runs of ${job} says which order it is for. Give the job orderId, or start your app again if this flow is new.` });
    expect(await said(entity("order"))).toEqual([silent("paid", "orders.pay", 3), silent("sent", "orders.send", 2), never]);
    expect(await said(entity("order", { ids: [{ in: "task.key", as: "9*" }] }))).toEqual([never]);
  });
  test("before it is in use, an alert says what it measures now, and how often it would have spoken", async () => {
    // The hour may end between the start of this file and here, and would be over for one of the two only.
    setSystemTime(now);
    const quiet = async (job: string, within: "5m" | "1h", env: string) => (await against(collect([monitor("quiet", tasks.of(named.job(job)).count(), { below: 1, within })]).manifest, DEFAULT_PROJECT, env, owner, now)).filter(({ at }) => at === "monitors/quiet");
    expect(await quiet("orders.wrap", "5m", "PRD")).toEqual([{ at: "monitors/quiet", good: false, says: "Now 0, past its limit. In the last hour it would have fired 1 time." }]);
    expect(await quiet("orders.wrap", "1h", "NEW")).toEqual([{ at: "monitors/quiet", good: false, says: "Now 0, past its limit. Vigie knows this app for too short a time to say how often it would have fired." }]);
    expect(await quiet("orders.pay", "1h", "NEW")).toMatchObject([{ good: true, says: expect.stringMatching(/^Now 1\. Vigie knows/) }]);
    expect(await quiet("orders.pay", "1h", "NOBODY")).toEqual([{ at: "monitors/quiet", good: false, says: "Nothing measured, now or lately." }]);
  });
  test("an alert that waits for more events than came says so, and never that there is nothing to measure", async () => {
    const waits = async (atLeast: number, within: "5m" | "1h", env = "PRD") => (await against(collect([monitor("slow", tasks.of(receipt).p50("duration"), { above: "10s", within, atLeast })]).manifest, DEFAULT_PROJECT, env, owner, now)).find(({ at }) => at === "monitors/slow");
    expect(await waits(20, "1h")).toEqual({ at: "monitors/slow", good: false, says: "Not enough yet: never more than 6 of the 20 it waits for in one window, and it stays quiet until then." });
    expect(await waits(6, "1h")).toMatchObject({ good: true, says: expect.stringMatching(/^Now 6000 ms\./) });
    expect(await waits(20, "1h", "NOBODY")).toEqual({ at: "monitors/slow", good: false, says: "Nothing measured, now or lately." });
  });
  test("a job that takes too long is measured by its alert", async () => {
    const [slow] = alertsOf(DEFAULT_PROJECT, manifest);
    expect(slow).toMatchObject({ name: "receipts.email is slow" });
    expect(await valueNow(slow!.rule.when as never, 900_000, "PRD", now)).toBe(6000);
  });
});

import { afterAll, beforeAll, expect, test } from "bun:test";
import { defineProcess, step } from "@vigiejs/sdk/v1";
import { entity, flow, named } from "../../server/builder/index.ts";
import { collect } from "../../server/builder/collect.ts";
import { forVigie } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { type Actor } from "../../server/api/http.ts";
import { thingList } from "../../server/api/definitions.ts";
import { processBoard } from "../../server/api/process-board.ts";
import { queueFile } from "../../server/api/queue-file.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { runFile } from "../../server/api/run-file.ts";
import { runTotals } from "../../server/api/runs.ts";
import { thingFile } from "../../server/api/thing-file.ts";
import { config } from "../../server/config.ts";
import { keep } from "../../server/definitions/store.ts";
import { registry } from "../../server/extensions/index.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { openProcess } from "../../server/mcp/open/process.ts";
import { openRun } from "../../server/mcp/open/run.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { owner } from "../support/new-server.ts";

/** A worker took the parcel of order 2 and went silent. Order 1 was there before it, order 3 came after: both wait for its slot. */
const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const before = { tasks: registry.catalog.tasks, processes: registry.processes };
const at = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();
const recorded = (order: number, minutes: number) => JSON.stringify({ Timestamp: at(minutes), ServiceName: "api", Environment: "PRD", TraceId: `made-${order}`, SpanId: `ship-${order}`, SpanName: "record", EventsTimestamp: [at(minutes)], EventsName: ["task.recorded"], EventsAttributes: [{ "task.id": `ship-${order}`, "task.kind": "shop.ship", "task.key": `order:${order}` }] });

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await insert("spans", [recorded(1, 30), recorded(2, 29), recorded(3, 20)].join("\n"));
  await insert("logs", JSON.stringify({ Timestamp: at(28), ServiceName: "worker", Environment: "PRD", SeverityText: "info", TraceId: "ship", InstanceId: "worker-2", LogAttributes: { action: "task.started", operation: "task.shop.ship", "task.id": "ship-2", "task.key": "order:2", "task.attempt": "1", workerId: "worker-2" } }));
  Object.assign(registry, { processes: [{ ...defineProcess({ id: "order", title: "Order", subject: "order", keyPrefix: "order:", steps: [step.task("shop.ship", { label: "Label", expectWithin: "10m" })] }), file: "processes/order.ts" }] });
  Object.assign(registry.catalog, { tasks: { "shop.ship": { concurrency: 1 } } });
  const order = entity("order", { ids: [{ in: "task.key", as: "order:*" }] });
  const { manifest, problems } = collect([order, flow("filled", { title: "Orders of the shop", by: order, steps: { paid: { on: named.job("shop.pay") }, label: { on: named.job("shop.ship"), within: "10m" } } })]);
  expect(problems).toEqual([]);
  keep(DEFAULT_PROJECT, { manifest, places: {}, by: "Lena", note: "" });
}, 60_000);
afterAll(async () => {
  db.query("DELETE FROM definitions").run();
  Object.assign(registry, { processes: before.processes });
  Object.assign(registry.catalog, { tasks: before.tasks });
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

test.skipIf(!CH)("a queue, the run that holds it and its order count the same ones behind it", async () => {
  const actor: Actor = { ...owner, id: "ada", through: "app" };
  const period = { env: "PRD", from: NOW - 60 * MINUTE, to: NOW };
  const [board, totals, run, { road }] = await forVigie(() => Promise.all([queueBoard(period), runTotals(period), runFile({ id: "ship-2", env: "PRD", to: NOW }, actor), thingFile({ ...period, process: "order", key: "order:2" }, actor)]));
  expect(board.queues.find(({ id }) => id === "shop.ship")).toMatchObject({ waiting: 2, running: 1, blocker: { kind: "worker", name: "worker-2", run: "ship-2" }, stopped: null });
  expect(totals).toMatchObject({ waiting: 2, running: 1, held: 1 });
  expect(run).toMatchObject({ state: "HELD", waiting: 2 });
  expect(road).toMatchObject({ behind: 2, blocker: { name: "worker-2" } });
});

test.skipIf(!CH)("a flow made of jobs says it too: who holds the step, and how many wait behind", async () => {
  const actor: Actor = { ...owner, id: "ada", through: "app" };
  const period = { env: "PRD", from: NOW - 60 * MINUTE, to: NOW };
  const [{ processes }, { road }] = await forVigie(() => Promise.all([processBoard(period, actor), thingFile({ ...period, process: "filled", key: "order:2" }, actor)]));
  expect(processes.filter(({ id }) => id === "filled")).toMatchObject([{ title: "Orders of the shop", noun: "orders", underWay: 3, stuck: 3, late: 3, steps: [{ kind: "shop.pay", label: "Paid", waiting: 0 }, { kind: "shop.ship", label: "Label", waiting: 3, limit: 10 * MINUTE, blocker: { name: "worker-2" } }] }]);
  expect(road).toMatchObject({ name: "2", process: { title: "Orders of the shop", noun: "order" }, behind: 2, blocker: { name: "worker-2" } });
  expect(road!.steps[road!.at]).toMatchObject({ kind: "shop.ship", state: "held", late: true, run: "ship-2" });
});

test.skipIf(!CH)("an agent that opens them reads what the pages say", async () => {
  const actor: Actor = { ...owner, id: "ada", through: "mcp" };
  const call = { actor, project: DEFAULT_PROJECT, environment: "PRD", from: NOW - 60 * MINUTE, to: NOW, now: NOW, limit: 20 };
  const [held, waits, order, process, flow] = await forVigie(() => Promise.all([openRun("ship-2", call), openRun("ship-3", call), openProcess("order/order:2", call), openProcess("order", call), openProcess("filled", call)]));
  expect(held).toMatchObject({ state: "blocked", answers: [{ says: "Blocked for 28 min: worker-2 took it and is silent", proof: ["2 other runs of this job wait too."] }] });
  expect(waits).toMatchObject({ state: "waiting", answers: [{ says: "Waiting for 20 min for worker-2: silent" }] });
  expect(waits.connected).toContainEqual({ as: "has the slot", id: "run:ship-2" });
  expect(order).toMatchObject({ title: "order 2 in Order", state: "blocked", answers: [{ says: 'Blocked at "Label" for 29 min: worker-2, silent', proof: ["It should take 10 min at most.", "2 others behind it."] }], facts: { steps: [{ says: "Label", state: "blocked", run: "run:ship-2" }] } });
  for (const whole of [process, flow]) expect(JSON.stringify(whole.answers)).toMatch(/3 orders wait at \\"Label\\" since \d\d:\d\d UTC: worker-2, silent/);
});

test.skipIf(!CH)("the list of orders names the one that is held, and not those that only wait", async () => {
  const { rows } = await forVigie(() => thingList({ entity: "order", env: "PRD", from: NOW - 60 * MINUTE, to: NOW }, { ...owner, id: "ada", through: "app" }));
  expect(rows).toMatchObject([{ id: "2", held: true, at: "Label", failed: 0, of: 1 }]);
});

test.skipIf(!CH)("the worker that holds a queue is drawn however long it has been silent", async () => {
  const later = await forVigie(() => queueFile({ env: "PRD", from: NOW, to: NOW + 60 * MINUTE, kind: "shop.ship" }));
  expect(later.worker!.rows).toMatchObject([{ name: "worker-2", silent: true, last: NOW - 28 * MINUTE }]);
});

test.skipIf(!CH)("a run that began in a process without a name, and never ended, is not said to be under way, nor that nobody took it", async () => {
  // As in Next.js, which was ended in the middle of them.
  for (const [id, ago] of [["mail-1", 26 * 60], ["mail-2", 5]] as const) await insert("logs", JSON.stringify({ Timestamp: at(ago), ServiceName: "web", Environment: "PRD", SeverityText: "info", TraceId: id, LogAttributes: { action: "task.started", operation: "task.shop.mail", "task.id": id, "task.attempt": "1" } }));
  const call = { actor: { ...owner, id: "ada", through: "mcp" } as Actor, project: DEFAULT_PROJECT, environment: "PRD", from: NOW - 60 * MINUTE, to: NOW, now: NOW, limit: 20 };
  const [late, recent] = await forVigie(() => Promise.all([openRun("mail-1", call), openRun("mail-2", call)]));
  expect(late).toMatchObject({ state: "blocked", answers: [{ says: "Blocked for 26 h: whoever works for its queue took it and never said how it ended, and its queue went on without it" }] });
  expect(recent).toMatchObject({ state: "running", answers: [{ says: "Began 5 min ago, and has not said how it ended" }] });
});

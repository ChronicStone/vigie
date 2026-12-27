/** What an outbox sent and took in, and what people did to its tasks by hand. All of it comes from the app by itself. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { acted, delivered, received as cameIn } from "../../sdk/outbox.ts";
import { forVigie } from "../../server/access/reading.ts";
import { asCaller } from "../../server/api/caller.ts";
import { type Actor } from "../../server/api/http.ts";
import { standing } from "../../server/api/standing.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { runFile } from "../../server/api/run-file.ts";
import { runList } from "../../server/api/runs.ts";
import { taskRun } from "../../server/api/tasks.ts";
import { config } from "../../server/config.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { call } from "../../server/mcp/gate.ts";
import { openTool } from "../../server/mcp/tools/open.ts";
import { findTool } from "../../server/mcp/tools/find.ts";
import { migrate } from "../../server/schema.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const period = { env: "PRD", from: NOW - 60 * MINUTE, to: NOW };
const value = (one: unknown): object => (typeof one === "object" && one ? { kvlistValue: { values: attributes(one as Record<string, unknown>) } } : typeof one === "boolean" ? { boolValue: one } : typeof one === "number" ? { intValue: one } : { stringValue: String(one) });
const attributes = (fields: Record<string, unknown>) => Object.entries(fields).flatMap(([key, one]) => (one === undefined ? [] : [{ key, value: value(one) }]));
/** As an app sends it, over OTLP. */
const send = (minutes: number, fields: Record<string, unknown>, trace = "") =>
  accept("logs", { resourceLogs: [{ resource: { attributes: attributes({ "service.name": "shop" }) }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${NOW - minutes * MINUTE}000000`, body: { stringValue: "" }, ...(trace && { traceId: trace }), attributes: attributes(fields) }] }] }] }, { ...HERE, environment: "PRD" });
/** Queued again, a task counts its tries from one, and its runs go on. */
const task = (id: string, run = 1) => ({ operation: "mail.send", workerId: "worker-1", durationMs: 200, task: { id, kind: "mail.send", key: `order:${id}`, attempt: 1, run } });
const done = { outcome: "succeeded", taskOutcome: { type: "DONE" } };
const failed = (code: string, message: string) => ({ outcome: "failed", taskOutcome: { type: "FAILED", code, reason: message }, error: { name: code, message } });
const sent = (id: string, more: object) => delivered({ name: "order-mail", id, sent: 0, unknown: 0, failed: 0, skipped: 0, ...more });
const act = (kind: "cancel" | "ignore" | "requeue" | "now", id: string, why: string) => acted({ act: kind, id, kind: "mail.send", key: `order:${id}`, by: "usr_1", why });
const lost = "The message may have been accepted. Check it before requeueing this delivery.";

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  send(50, { ...task("m1"), ...done, ...sent("d1", { sent: 3, skipped: 1 }) });
  // Asked twice by the app: nothing left the second time.
  send(49, { ...task("m2"), outcome: "skipped", taskOutcome: { type: "SKIP", code: "NOT_PENDING" }, ...sent("d1", { already: 1 }) });
  // The answer was lost. Somebody looked, queued it again, and it went.
  send(45, { ...task("m3"), ...failed("DELIVERY_UNCERTAIN", lost), ...sent("d3", { unknown: 1 }) });
  send(40, act("requeue", "m3", "Not in the provider's list"));
  send(39, { ...task("m3", 2), ...done, ...sent("d3", { sent: 1 }) });
  // This one is still unknown.
  send(30, { ...task("m4"), ...failed("DELIVERY_UNCERTAIN", lost), ...sent("d4", { unknown: 1 }) });
  // The outbox writes what went wrong with a message in a line of its own.
  send(30, { delivery: { kind: "order-mail", id: "d4", uncertain: true }, exception: { type: "Error", message: "socket hang up" } });
  send(27, { ...task("m8"), ...failed("DELIVERY_FAILED", ""), ...sent("d8", { failed: 2 }) });
  send(25, { ...task("m5"), ...failed("NO_ADDRESS", "No address"), ...sent("d5", { failed: 2 }) });
  send(20, act("ignore", "m5", "A test order"));
  // Cancelled before any worker had it, and queued again while no worker is there.
  send(18, act("cancel", "m6", "The customer called"));
  send(15, { ...task("m7"), ...failed("NO_ADDRESS", "No address") });
  send(10, act("requeue", "m7", "The address is there now"));
  send(9, { operation: "delivery.run", action: "delivery.run", ...delivered({ name: "stock-webhook", id: "w1", sent: 1, unknown: 0, failed: 0, skipped: 0 }) });
  // Stripe sent evt_1 three times.
  for (const [minutes, id, duplicate] of [[8, "evt_1", false], [7, "evt_1", true], [6, "evt_1", true], [5, "evt_2", false]] as const) send(minutes, { method: "POST", path: "/hooks/stripe", status: 200, ...cameIn({ consumer: "stripe", messageId: id, duplicate }) }, `${minutes}`.repeat(32).slice(0, 32));
  await flushAll();
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

const file = (id: string) => forVigie(() => runFile({ id, env: "PRD", to: NOW }, owner));
test.skipIf(!CH)("what a person did is no try, and says how the run stands now", async () => {
  expect(await file("m3")).toMatchObject({ state: "DONE", tries: [{ failed: true, delivery: { unknown: 1 } }, { failed: false, delivery: { name: "order-mail", id: "d3", sent: 1 } }], acts: [{ did: "Queued again", who: "usr_1", why: "Not in the provider's list", at: NOW - 40 * MINUTE }] });
  const ignored = await file("m5");
  expect(ignored).toMatchObject({ state: "CANCELLED", tries: [{ code: "NO_ADDRESS" }], acts: [{ did: "Failure ignored" }], same: 0 });
  expect(ignored.logs.map(({ says }) => says)).toContain("Failure ignored by usr_1: A test order");
  expect(await file("m6")).toMatchObject({ state: "CANCELLED", kind: "mail.send", tries: [], clock: null, acts: [{ did: "Cancelled", why: "The customer called" }] });
  expect(await file("m7")).toMatchObject({ state: "WAITING", tries: [{ failed: true }], acts: [{ did: "Queued again" }] });
  // What was sent is not among what the run was asked.
  expect(Object.keys((await file("m1")).asked.facts)).toEqual(["order"]);
});

test.skipIf(!CH)("a failure that somebody ignored or queued again is not open any more", async () => {
  const [mails] = (await forVigie(() => queueBoard(period))).queues.filter(({ id }) => id === "mail.send");
  expect(mails).toMatchObject({ gaveUp: 2 });
  expect((await forVigie(() => runList({ ...period, state: "failed" }))).rows.map(({ id }) => id)).toEqual(["m8", "m4"]);
  const stands = await forVigie(() => standing(period, ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"]));
  expect(Object.fromEntries([...stands].map(([id, { state }]) => [id, state]))).toEqual({ m1: "done", m2: "skipped", m3: "done", m4: "failed", m5: "cancelled", m6: "cancelled", m7: "waiting", m8: "failed" });
  expect(await forVigie(() => taskRun("m3", "PRD"))).toMatchObject({ createdBy: "", attempts: [{ outcome: "failed" }, { outcome: "succeeded" }], acts: [{ did: "Queued again" }] });
});

const agent: Actor = { ...owner, id: "ada", name: "Ada", through: "mcp" } as Actor;
const asAgent = async (tool: Parameters<typeof call>[0], args: object) => JSON.parse((await asCaller(agent, "default", () => call(tool, { environment: "PRD", ...args } as never, agent))).text) as Record<string, any>;
test.skipIf(!CH)("an agent reads the same, and is told not to send an unknown one twice", async () => {
  const { data } = await asAgent(findTool, { what: "runs", query: "delivery.unknown>0" });
  // The first try of m3 was unknown, and it was sent since.
  expect(Object.fromEntries(data.map(({ id, state, sent }: Record<string, string>) => [id, [state, sent]]))).toEqual({ "run:m3": ["done", undefined], "run:m4": ["failed", "unknown: it may have left"] });
  // Somebody ignored m5, so nobody has to look at it.
  const refused = await asAgent(findTool, { what: "runs", query: "delivery.failed>0" });
  expect(Object.fromEntries(refused.data.map(({ id, state, sent }: Record<string, string>) => [id, [state, sent]]))).toEqual({ "run:m5": ["cancelled", "refused"], "run:m8": ["failed", "refused"] });
  expect((await asAgent(findTool, { what: "logs", query: "inbox.duplicate=true" })).data).toHaveLength(2);
  expect(JSON.stringify(await asAgent(openTool, { id: "run:m4" }))).toContain("1 message of order-mail may have left: the answer was lost");
  expect(JSON.stringify(await asAgent(openTool, { id: "run:m5" }))).toContain("Failure ignored by usr_1: A test order");
  expect(await asAgent(openTool, { id: "run:m6" })).toMatchObject({ data: { state: "cancelled", says: "Cancelled by usr_1: The customer called" } });
});

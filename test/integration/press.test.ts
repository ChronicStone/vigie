/** Acting on a job of an outbox from Vigie: what the app allows, what is said before, what it is asked, and what is kept of it. */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { answering, PRESS, SIGNATURE, type Press, type Pressed, type Presses } from "../../sdk/app.ts";
import { defineProject } from "../../sdk/index.ts";
import { delivered, standsLike } from "../../sdk/outbox.ts";
import { agentAccess, personAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { bulkDryRun, bulkOne, bulkRun } from "../../server/api/bulk.ts";
import { asCaller } from "../../server/api/caller.ts";
import { type Actor } from "../../server/api/http.ts";
import { press as pressOne, pressesHere } from "../../server/api/press.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { taskAction, type TaskAction } from "../../server/api/tasks.ts";
import { config } from "../../server/config.ts";
import { keyForApps } from "../../server/definitions/calls.ts";
import { keep } from "../../server/definitions/store.ts";
import { standsIn } from "../../server/state/stands.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { handleIngest } from "../../server/ingest/routes.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { call } from "../../server/mcp/gate.ts";
import { runAction, searchTools } from "../../server/mcp/tools/more.ts";
import { migrate } from "../../server/schema.ts";
import { decide } from "../../server/state/approvals.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { createToken } from "../../server/state/tokens.ts";
import { defined } from "../support/defined.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const NOW = Math.floor(Date.now() / 1000) * 1000;
// Not the environment of the application, which has an API of its own.
const env = "STG";
const value = (one: unknown): object => (Array.isArray(one) ? { arrayValue: { values: one.map(value) } } : typeof one === "object" && one ? { kvlistValue: { values: attributes(one as Record<string, unknown>) } } : typeof one === "boolean" ? { boolValue: one } : typeof one === "number" ? { intValue: String(one) } : { stringValue: String(one) });
const attributes = (fields: Record<string, unknown>) => Object.entries(fields).flatMap(([key, one]) => (one === undefined ? [] : [{ key, value: value(one) }]));
const send = (minutes: number, fields: Record<string, unknown>, trace = "", service = "shop") => accept("logs", { resourceLogs: [{ resource: { attributes: attributes({ "service.name": service }) }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${NOW - minutes * MINUTE}000000`, body: { stringValue: "" }, ...(trace && { traceId: trace }), attributes: attributes(fields) }] }] }] }, { ...HERE, environment: env });
const run = (id: string, kind: string, end: object, nth = 1) => ({ operation: kind, workerId: "worker-1", durationMs: 200, task: { id, kind, key: `order:${id}`, attempt: 1, run: nth }, ...end });
const failed = { outcome: "failed", taskOutcome: { type: "FAILED", code: "UNCERTAIN" }, error: { name: "UNCERTAIN", message: "It may have left" } };
const sent = (unknown: number) => delivered({ name: "order-mail", sent: 0, unknown, failed: 0, skipped: 0 });

const OUTBOX: Presses = { can: { requeue: ["failed", "cancelled", "skipped"], "run-now": ["waiting", "scheduled"], cancel: ["waiting", "scheduled"], ignore: ["failed"] }, kinds: ["mail.send"] };
const LETTERS: Presses = { can: { requeue: ["failed"], purge: ["failed"] }, kinds: ["order.paid"] };
const says = (service: string, presses?: Presses) => send(0, standsLike({ kinds: [], presses: presses ? [presses] : [] }), "", service);

let asked: { input: Press; asker: { id: string } }[] = [];
let answers: (input: Press) => Pressed = () => ({ done: true });
let app: ReturnType<typeof Bun.serve>;
const holding = (...permissions: ProjectPermission[]) => ({ project: "default", environments: null, permissions: new Set(permissions) });
const person = (id: string, ...permissions: ProjectPermission[]): Actor => ({ id, name: id, through: "app", access: personAccess({ userId: id }, [holding("telemetry:read", "personal-data:read", ...permissions)]) });
const [ada, bob] = [person("ada", "tasks:act"), person("bob")];
// Reads everything, and may act in production only.
const elsewhere: Actor = { ...bob, access: personAccess({ userId: "bob" }, [holding("telemetry:read", "personal-data:read"), { ...holding("tasks:act"), environments: new Set(["PRD"]) }]) };
const agent: Actor = (() => { const rights = [holding("telemetry:read", "personal-data:read", "tasks:act")]; return { id: "grant-1", name: "Assistant", through: "mcp", access: agentAccess({ userId: "ada", grantId: "grant-1", clientId: "c" }, rights, rights) }; })();
const press = (id: string, action: TaskAction, more: object = {}, by = ada) => asCaller(by, "default", () => taskAction({ id, env, action, reason: "The customer called", ...more }, by));
const audited = () => db.query<{ action: string; target_name: string; result: string; reason: string; environment: string }, []>("SELECT action, target_name, result, reason, environment FROM audit_event WHERE permission = 'tasks:act' AND target_type != 'approval' ORDER BY id").all();
const addressed = (address?: string) => { const { app, problems } = defined(() => defineProject("shop", address ? { app: { STG: address } } : {})); expect(problems).toEqual([]); keep("default", { app, places: {}, by: "test", note: "" }); };

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  authDb.query("INSERT OR IGNORE INTO environment (project_id, key, label, protected, position) VALUES ('default', 'STG', 'Staging', 0, 9)").run();
  for (const id of ["ada", "bob"]) authDb.query(`INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)`).run(id, id, `${id}@shop.test`);
  authDb.query("INSERT INTO agent_grant (id, user_id, client_id, client_name, client_host, permissions, projects, environments, created_at, expires_at) VALUES ('grant-1', 'ada', 'c', 'Assistant', 'a.test', '[]', '[]', NULL, 0, 9e15)").run();
  const answer = answering({ key: keyForApps(), environment: "staging", own: { [PRESS]: async (input, asker) => { asked.push({ input: input as Press, asker }); return answers(input as Press); } } });
  app = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => { const { status, body } = await answer(await request.text(), request.headers.get(SIGNATURE)); return Response.json(body, { status }); } });
  for (const id of ["f1", "f2", "f3"]) send(20, run(id, "mail.send", { ...failed, ...sent(0) }, 3));
  send(20, run("u1", "mail.send", { ...failed, ...sent(1) }, 2), "a".repeat(32));
  send(20, { delivery: { kind: "order-mail", id: "d1", uncertain: true }, exception: { type: "Error", message: "socket hang up." } }, "a".repeat(32));
  send(20, run("ok", "mail.send", { outcome: "succeeded", taskOutcome: { type: "DONE" } }));
  send(20, run("l1", "order.paid", failed));
  send(20, run("x1", "report.build", failed));
  send(10, run("w1", "mail.send", { outcome: "failed", taskOutcome: { type: "RETRY", code: "BUSY" }, task: { id: "w1", kind: "mail.send", key: "order:w1", attempt: 1, run: 1, retryAt: new Date(NOW + 60 * MINUTE).toISOString() } }));
  await flushAll();
}, 60_000);
beforeEach(async () => {
  if (!CH) return;
  [asked, answers] = [[], () => ({ done: true })];
  for (const table of ["queue_stands", "approval", "audit_event", "bulk_actions"]) db.query(`DELETE FROM ${table}`).run();
  addressed(`http://127.0.0.1:${app.port}`);
  says("shop", OUTBOX);
  says("nest", LETTERS);
  await flushAll();
});
afterAll(async () => {
  if (!CH) return;
  await app.stop(true);
  for (const table of ["queue_stands", "bulk_actions"]) db.exec(`DELETE FROM ${table}`);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

test.skipIf(!CH)("the app is asked once with who and why, in an environment where Vigie knows no other API, and it is in the audit", async () => {
  expect(await press("f1", "requeue")).toEqual({ ok: true });
  expect(asked).toEqual([{ input: { act: "requeue", id: "f1", reason: "The customer called", seen: 3 }, asker: { id: "ada", name: "ada", through: "app" } as never }]);
  expect(await press("w1", "cancel")).toEqual({ ok: true });
  expect(await press("w1", "run-now")).toEqual({ ok: true });
  expect(await press("f1", "ignore")).toEqual({ ok: true });
  expect(asked.map(({ input }) => input.act)).toEqual(["requeue", "cancel", "run-now", "ignore"]);
  expect(audited()[0]).toEqual({ action: "Requeued a job", target_name: "f1", result: "done", reason: "The customer called", environment: env });
  expect(audited()).toHaveLength(4);
});

test.skipIf(!CH)("one whose mail may have left is queued again only after a second yes", async () => {
  expect(await press("u1", "requeue")).toEqual({ ok: false, ask: "1 order-mail may have left already (socket hang up). Queued again, it can arrive twice." });
  expect(asked).toEqual([]);
  // To leave it as it is sends nothing.
  expect(await press("u1", "ignore")).toEqual({ ok: true });
  expect(await press("u1", "requeue", { sure: true })).toEqual({ ok: true });
  expect(asked.map(({ input }) => input)).toMatchObject([{ act: "ignore" }, { act: "requeue", sure: true, seen: 2 }]);
});

test.skipIf(!CH)("an outbox that can only delete says so first, and offers nothing else", async () => {
  expect(await press("l1", "ignore")).toEqual({ ok: false, ask: "The app deletes it for good: it cannot be queued again." });
  expect(asked).toEqual([]);
  expect(await press("l1", "ignore", { sure: true })).toEqual({ ok: true });
  expect(asked[0]!.input.act).toBe("purge");
  expect(await press("l1", "cancel").catch(String)).toContain("409|This run failed for good. Nothing was changed.");
});

test.skipIf(!CH)("without the right, a reason, the app's word or its address, the app is never asked", async () => {
  expect(await press("f1", "requeue", {}, bob).catch(String)).toContain("It needs the right to");
  expect(await press("f1", "requeue", {}, elsewhere).catch(String)).toContain("It needs the right to");
  expect(await asCaller(elsewhere, "default", () => pressOne({ id: "f1", env, action: "requeue", reason: "x" }, elsewhere)).catch(String)).toContain("It needs the right to");
  expect(await press("f1", "requeue", { reason: " " }).catch(String)).toContain("Give one");
  expect(await press("ok", "requeue", { again: true }).catch(String)).toContain("409|This run is done. Nothing was changed.");
  expect(await press("x1", "requeue").catch(String)).toContain("409|");
  expect(asCaller(ada, "default", () => pressesHere(ada, env))).toEqual(expect.arrayContaining([OUTBOX, LETTERS]));
  expect(asCaller(bob, "default", () => pressesHere(bob, env))).toEqual([]);
  addressed();
  expect(asCaller(ada, "default", () => pressesHere(ada, env))).toEqual([]);
  expect(await press("f1", "requeue").catch(String)).toContain("has no address");
  // The app takes its word back.
  addressed(`http://127.0.0.1:${app.port}`);
  says("shop");
  says("nest");
  await flushAll();
  expect(await press("f1", "requeue").catch(String)).toContain("409|");
  expect(asked).toEqual([]);
});

test.skipIf(!CH)("what the app refuses, asks or breaks on is said, and kept when something was tried", async () => {
  answers = () => ({ ask: "It ran again since. It failed for good." });
  expect(await press("f1", "requeue")).toEqual({ ok: false, ask: "It ran again since. It failed for good." });
  expect(audited()).toEqual([]);
  answers = () => ({ refused: "A worker has it." });
  expect(await press("f1", "requeue").catch(String)).toContain("409|A worker has it. Nothing was changed.");
  answers = () => { throw new Error("no database"); };
  expect(await press("f1", "requeue").catch(String)).toContain("If it was done all the same, that shows here within a minute.");
  expect(audited()).toMatchObject([{ result: "failed", reason: "The customer called (A worker has it.)" }, { result: "failed" }]);
});

test.skipIf(!CH)("many at once: those that may arrive twice are left alone and said, and it is one line of the audit", async () => {
  const look = (action: TaskAction, ids: string[]) => asCaller(ada, "default", () => bulkDryRun({ env, from: NOW - 60 * MINUTE, to: NOW, action, ids }, ada));
  const found = await look("requeue", ["f1", "f2", "f3", "u1", "l1", "x1", "ok"]);
  expect(found).toMatchObject({ runs: 4, left: [{ why: "done", runs: 1 }] });
  expect(found.note).toBe("1 belong to an app that does not let Vigie act on them. 1 may have sent something already, and nobody knows. It is left alone: open it to queue it again.");
  expect((await look("ignore", ["l1"])).note).toBe("The app deletes it for good.");
  answers = ({ id }) => (id === "f2" ? { refused: "It is gone.", gone: true } : { done: true });
  asCaller(ada, "default", () => bulkRun({ id: found.id, reason: "The provider is back" }, ada));
  await asCaller(ada, "default", async () => { for (let i = 0; i < 200 && bulkOne(found.id).state !== "done"; i++) await Bun.sleep(20); });
  expect(asCaller(ada, "default", () => bulkOne(found.id))).toMatchObject({ state: "done", done: 3, skipped: 1, failed: 0 });
  await Bun.sleep(50);
  expect(asked.map(({ input }) => input.id).toSorted()).toEqual(["f1", "f2", "f3", "l1"]);
  expect(audited()).toEqual([expect.objectContaining({ action: "Ran many runs again", result: "done", environment: env })]);
  const later = await look("requeue", ["f1"]);
  expect(await asCaller(elsewhere, "default", async () => bulkRun({ id: later.id, reason: "x" }, elsewhere)).catch(String)).toContain("It needs the right to");
  expect(await asCaller(bob, "default", async () => bulkRun({ id: found.id, reason: "x" }, bob)).catch(String)).toContain("right");
});

test.skipIf(!CH)("a process that runs the clocks and one that has the outbox do not erase what the other said", async () => {
  const [clocks, stands] = [[{ kind: "report.build", every: MINUTE }], () => { const { clocks, presses } = standsIn(env); return { clocks, presses: presses.length }; }];
  send(0, standsLike({ kinds: [], clocks }), "", "nest");
  await flushAll();
  expect(stands()).toEqual({ clocks, presses: 2 });
  says("nest", LETTERS);
  await flushAll();
  expect(stands()).toEqual({ clocks, presses: 2 });
  // To say there are none is not the same as to say nothing.
  send(0, standsLike({ kinds: [], clocks: [], presses: [] }), "", "nest");
  await flushAll();
  expect(stands()).toEqual({ clocks: [], presses: 1 });
});

/** With the key that anyone reads in the page, from a terminal. */
const byPage = async (events: object[]) => {
  const { secret } = createToken({ kind: "browser", name: "shop", environment: env, sites: ["https://shop.example"] });
  const was = config.ingest.requireKey;
  config.ingest.requireKey = true;
  const answer = await handleIngest(new Request("http://vigie.test/v1/events", { method: "POST", headers: { origin: "https://shop.example", authorization: `Bearer ${secret}` }, body: JSON.stringify(events) }));
  config.ingest.requireKey = was;
  expect(answer!.status).toBe(200);
  await flushAll();
};

test.skipIf(!CH)("the key of a page turns no switch on, frees no job and takes no permission away", async () => {
  const off = { key: "payments", enabled: false, default: true, kinds: ["order.paid"], changedAt: new Date(NOW - 60 * MINUTE).toISOString(), reason: "The bank is down", by: "usr_1", turns: true as const, revision: "r1" };
  const held = { kind: "order.paid", due: 0, scheduled: 0, running: 0, held: 900, switch: "payments", oldestAt: off.changedAt };
  send(0, standsLike({ switches: [off], kinds: [held], presses: [OUTBOX] }));
  await flushAll();
  const board = async () => {
    const { queues, switches } = await asCaller(ada, "default", () => queueBoard({ env, from: NOW - 90 * MINUTE, to: Date.now() }));
    return { switches: switches.map(({ key, on, reason }) => ({ key, on, reason })), held: queues.find(({ id }) => id === "order.paid")?.held?.runs, presses: standsIn(env).presses.length };
  };
  const before = await board();
  expect(before).toEqual({ switches: [{ key: "payments", on: false, reason: "The bank is down" }], held: 900, presses: 2 });
  const now = new Date(NOW).toISOString();
  await byPage([
    standsLike({ switches: [{ ...off, enabled: true, changedAt: now, reason: "The bank is back", revision: "zz" }], kinds: [{ ...held, held: 0 }], presses: [] }),
    { operation: "switch.changed", action: "switch.changed", switch: { key: "payments", enabled: true, reason: "The bank is back", changedAt: now } },
  ]);
  expect(await board()).toEqual(before);
});

test.skipIf(!CH)("the key of a page does not take away the warning that a mail may have left", async () => {
  await byPage([run("u1", "mail.send", { ...failed, ...sent(0) }, 2), { action: "task.started", task: { id: "u1", kind: "mail.send", run: 9 }, delivery: { name: "order-mail", unknown: 0 } }]);
  expect(await press("u1", "requeue")).toEqual({ ok: false, ask: "1 order-mail may have left already (socket hang up). Queued again, it can arrive twice." });
  expect(asked).toEqual([]);
});

test.skipIf(!CH)("many at once go where they were looked at: never to the API of the application, when the app of staging takes its word back", async () => {
  const atProduction: string[] = [];
  const production = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => (atProduction.push(new URL(request.url).pathname), Response.json({ ok: true })) });
  authDb.exec(`INSERT OR IGNORE INTO "account" (id, accountId, providerId, userId, accessToken, createdAt, updatedAt) VALUES ('ada-app', 'ada', 'app', 'ada', 'token-of-ada', 0, 0)`);
  const was = { appApiUrl: config.appApiUrl, oidcIssuer: config.auth.oidcIssuer };
  config.appApiUrl = `http://127.0.0.1:${production.port}`;
  config.auth.oidcIssuer = "http://sign-in.test";
  try {
    const look = await asCaller(ada, "default", () => bulkDryRun({ env, from: NOW - 60 * MINUTE, to: NOW, action: "requeue", ids: ["l1"] }, ada));
    expect(look.runs).toBe(1);
    // Deployed without it before the person presses. Another app of staging still allows its own.
    says("nest");
    await flushAll();
    asCaller(ada, "default", () => bulkRun({ id: look.id, reason: "The bank is back" }, ada));
    const now = () => asCaller(ada, "default", () => bulkOne(look.id));
    for (let i = 0; i < 200 && now().state === "running"; i++) await Bun.sleep(20);
    expect(now()).toMatchObject({ state: "done", done: 0, failed: 1, note: "Last refusal: The app does not let Vigie act on order.paid. Nothing was changed." });
    expect([atProduction, asked]).toEqual([[], []]);
  } finally {
    config.appApiUrl = was.appApiUrl;
    config.auth.oidcIssuer = was.oidcIssuer;
    await production.stop(true);
  }
});

test.skipIf(!CH)("many at once: an app that now deletes what it used to dismiss is not told that the person knew", async () => {
  says("nest", { can: { ignore: ["failed"] }, kinds: ["order.paid"] });
  await flushAll();
  const look = await asCaller(ada, "default", () => bulkDryRun({ env, from: NOW - 60 * MINUTE, to: NOW, action: "ignore", ids: ["l1"] }, ada));
  expect(look).toMatchObject({ runs: 1, note: null });
  says("nest", LETTERS);
  await flushAll();
  asCaller(ada, "default", () => bulkRun({ id: look.id, reason: "Not needed" }, ada));
  const now = () => asCaller(ada, "default", () => bulkOne(look.id));
  for (let i = 0; i < 200 && now().state === "running"; i++) await Bun.sleep(20);
  expect(now()).toMatchObject({ done: 0, failed: 1, note: expect.stringContaining("deletes it for good") });
  expect(asked).toEqual([]);
});

test.skipIf(!CH)("a call that someone caught is refused when it comes again, changed, late, unsigned or in another environment", async () => {
  let caught = { body: "", signature: "" };
  const spy = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => { caught = { body: await request.text(), signature: request.headers.get(SIGNATURE)! }; return Response.json({ ok: true, value: { done: true } }); } });
  addressed(`http://127.0.0.1:${spy.port}`);
  await press("f1", "requeue");
  await spy.stop(true);
  let ran = 0;
  const app = (environment = "staging", late = 0) => answering({ key: keyForApps(), environment, now: () => Date.now() + late, own: { [PRESS]: async () => (ran++, { done: true }) } });
  const [one, { body, signature }] = [app(), caught];
  const status = async (answer: typeof one, text: string, by: string | null) => (await answer(text, by)).status;
  expect([await status(one, body, signature), await status(one, body, signature), await status(one, body.replace('"f1"', '"f2"'), signature), await status(one, body, null), await status(app("production"), body, signature), await status(app("staging", 61_000), body, signature)]).toEqual([200, 409, 401, 401, 403, 401]);
  expect(ran).toBe(1);
});

const waiting = () => db.query<{ id: string; summary: string }, []>("SELECT id, summary FROM approval WHERE status = 'waiting'").all();
const byAgent = async (name: string, more: object) => JSON.parse((await call(runAction, { name, arguments: { why: "The customer never got it", ...more }, environment: env }, agent)).text) as { data?: any; error?: { says: string; fix?: string; because?: string } };

test.skipIf(!CH)("an agent names those that may arrive twice, and the person reads it in what they approve", async () => {
  expect((await call(searchTools, { query: "requeue" }, agent)).text).toContain("jobs.requeue");
  const { error } = await byAgent("jobs.requeue", { ids: ["f1", "u1"] });
  expect(error).toMatchObject({ says: expect.stringContaining("run:u1: 1 order-mail may have left already (socket hang up). Queued again, it can arrive twice"), fix: expect.stringContaining("twice") });
  expect(waiting()).toEqual([]);

  const yes = { ids: ["f1", "u1"], twice: ["run:u1"] };
  expect((await byAgent("jobs.requeue", yes)).error?.because).toBe("waiting for approval");
  expect(JSON.parse(waiting()[0]!.summary)).toEqual({ says: "Requeue 2 mail.send jobs (1 order-mail may have left already (socket hang up). Queued again, it can arrive twice): The customer never got it", items: ["mail.send order:f1", "mail.send order:u1: 1 order-mail may have left already (socket hang up). Queued again, it can arrive twice"] });
  expect(asked).toEqual([]);
  decide({ id: waiting()[0]!.id, yes: true }, ada);
  expect(await byAgent("jobs.requeue", yes)).toMatchObject({ data: { says: "Requeued 2 jobs" } });
  expect(asked.map(({ input }) => [input.id, input.sure ?? false])).toEqual([["f1", false], ["u1", true]]);
});

test.skipIf(!CH)("an agent that would delete one says so in what the person approves, and one the app keeps for itself is refused", async () => {
  await byAgent("jobs.ignore", { ids: ["l1"] });
  expect(JSON.parse(waiting()[0]!.summary).items).toEqual(["order.paid order:l1: The app deletes it for good: it cannot be queued again"]);
  expect((await byAgent("jobs.requeue", { ids: ["x1"] })).error).toMatchObject({ says: "The app does not let Vigie act on report.build. Nothing was changed." });
  expect(asked).toEqual([]);
});

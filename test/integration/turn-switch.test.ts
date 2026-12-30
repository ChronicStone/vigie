/** Turning a switch of the app from Vigie: who may, what is said before, what the app is asked, and what is kept of it. */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { answering, SIGNATURE, TURN, type Turn, type Turned } from "../../sdk/app.ts";
import { defineProject } from "../../sdk/index.ts";
import { standsLike, type SwitchNow } from "../../sdk/outbox.ts";
import { agentAccess, personAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { asCaller } from "../../server/api/caller.ts";
import { type Actor } from "../../server/api/http.ts";
import { switchHistory } from "../../server/api/switches.ts";
import { switchFile, turnSwitch, type TurnIn } from "../../server/api/turn-switch.ts";
import { config } from "../../server/config.ts";
import { keyForApps } from "../../server/definitions/calls.ts";
import { keep } from "../../server/definitions/store.ts";
import { defined } from "../support/defined.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { call } from "../../server/mcp/gate.ts";
import { runAction, runTool } from "../../server/mcp/tools/more.ts";
import { migrate } from "../../server/schema.ts";
import { decide } from "../../server/state/approvals.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const [MINUTE, HOUR] = [60_000, 3_600_000];
const NOW = Math.floor(Date.now() / 1000) * 1000;
const iso = (at: number) => new Date(at).toISOString();
type Value = string | number | boolean | readonly unknown[] | object;
const value = (one: unknown): object => (Array.isArray(one) ? { arrayValue: { values: one.map(value) } } : typeof one === "object" && one ? { kvlistValue: { values: attributes(one as Record<string, Value>) } } : typeof one === "boolean" ? { boolValue: one } : typeof one === "number" ? { intValue: String(one) } : { stringValue: String(one) });
const attributes = (fields: Record<string, unknown>) => Object.entries(fields).flatMap(([key, one]) => (one === undefined ? [] : [{ key, value: value(one) }]));
const send = (at: number, fields: Record<string, unknown>) => accept("logs", { resourceLogs: [{ resource: { attributes: attributes({ "service.name": "shop" }) }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${at}000000`, body: { stringValue: "" }, attributes: attributes(fields) }] }] }] }, { ...HERE, environment: "PRD" });

/** The app: it holds its switches, and turns one when its Vigie says so. */
let held: Record<string, SwitchNow & { turns?: true }>;
let asked: { input: Turn; asker: { id: string; name: string } }[] = [];
let breaks = "";
let app: ReturnType<typeof Bun.serve>;
const turn = async (given: object, asker: { id: string; name: string }): Promise<Turned> => {
  const input = given as Turn;
  asked.push({ input, asker });
  if (breaks) throw new Error(breaks);
  const now = held[input.key]!;
  if ((now.revision ?? null) !== input.revision) return { refused: "Somebody turned it since." };
  held[input.key] = { ...now, enabled: input.to === "default" ? now.default! : input.to === "on", until: input.until, reason: input.reason, by: `vigie:${asker.id}`, changedAt: iso(Date.now()), revision: `r${asked.length}` };
  return { switch: held[input.key]! };
};
const says = (at = Date.now()) => send(at, standsLike({ kinds: [{ kind: "contact.sync", due: 0, scheduled: 0, running: 0, held: held.crm!.enabled ? 0 : 12, oldestAt: iso(NOW - 2 * HOUR), switch: "crm" }, { kind: "mail.send", due: 0, scheduled: 0, running: 0, held: 0, switch: "mailer" }], switches: Object.values(held) }));

const holding = (...permissions: ProjectPermission[]) => ({ project: "default", environments: null, permissions: new Set(permissions) });
const person = (id: string, ...permissions: ProjectPermission[]): Actor => ({ id, name: id === "ada" ? "Ada" : "Bob", through: "app", access: personAccess({ userId: id }, [holding("telemetry:read", "personal-data:read", ...permissions)]) });
const [ada, bob] = [person("ada", "tasks:act"), person("bob")];
const agent: Actor = (() => { const rights = [holding("telemetry:read", "personal-data:read", "tasks:act")]; return { id: "grant-1", name: "Assistant", through: "mcp", access: agentAccess({ userId: "ada", grantId: "grant-1", clientId: "c" }, rights, rights) }; })();
const press = (more: Partial<TurnIn> = {}, by = ada) => asCaller(by, "default", () => turnSwitch({ env: "PRD", key: "crm", to: "on", reason: "It is back", seen: "r0", ...more }, by));
const file = (key = "crm", by = ada) => asCaller(by, "default", () => switchFile({ env: "PRD", key }, by));
const audited = () => db.query<{ actor_name: string; action: string; target_name: string; changes: string; result: string; reason: string; permission: string }, []>("SELECT actor_name, action, target_name, changes, result, reason, permission FROM audit_event WHERE target_type = 'switch' ORDER BY id").all().map((row) => ({ ...row, changes: JSON.parse(row.changes) as unknown }));
const addressed = (address: string | undefined) => { const { app, problems } = defined(() => void defineProject("shop", address ? { app: { PRD: address } } : {})); expect(problems).toEqual([]); keep("default", { app, places: {}, by: "test", note: "" }); };

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  authDb.query("INSERT OR IGNORE INTO environment (project_id, key, label, protected, position) VALUES ('default', 'PRD', 'Prod', 1, 9)").run();
  for (const [id, name] of [["ada", "Ada"], ["bob", "Bob"]]) authDb.query(`INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)`).run(id!, name!, `${id}@shop.test`);
  authDb.query("INSERT INTO agent_grant (id, user_id, client_id, client_name, client_host, permissions, projects, environments, created_at, expires_at) VALUES ('grant-1', 'ada', 'c', 'Assistant', 'a.test', '[]', '[]', NULL, 0, 9e15)").run();
  const answer = answering({ key: keyForApps(), environment: "production", own: { [TURN]: turn } });
  app = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => { const { status, body } = await answer(await request.text(), request.headers.get(SIGNATURE)); return Response.json(body, { status }); } });
  // Twenty went through in the hour before it was turned off, and none since.
  await insert("logs", Array.from({ length: 20 }, (_, i) => JSON.stringify({ Timestamp: iso(NOW - 2 * HOUR - (i + 1) * MINUTE), ServiceName: "shop", Environment: "PRD", SeverityText: "info", TraceId: `t${i}`, LogAttributes: { "task.id": `t${i}`, "task.kind": "contact.sync", action: "task.attempt", outcome: "succeeded" } })).join("\n"));
}, 60_000);
beforeEach(async () => {
  if (!CH) return;
  held = {
    crm: { key: "crm", enabled: false, default: true, description: "The CRM of the sales team", kinds: ["contact.sync"], changedAt: iso(NOW - 2 * HOUR), reason: "Their API is down.", by: "usr_1", revision: "r0", turns: true },
    mailer: { key: "mailer", enabled: true, default: true, kinds: ["mail.send"], turns: true },
    old: { key: "old", enabled: true, default: true, kinds: [] },
  };
  [asked, breaks] = [[], ""];
  for (const table of ["queue_stands", "approval", "audit_event"]) db.query(`DELETE FROM ${table}`).run();
  await exec("TRUNCATE TABLE switch_changes");
  addressed(`http://127.0.0.1:${app.port}`);
  says(NOW - 30_000);
  await flushAll();
});
afterAll(async () => {
  if (!CH) return;
  await app.stop(true);
  db.exec("DELETE FROM queue_stands");
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

test.skipIf(!CH)("before one turns it, it says what waits, since when, who turned it and why, and how fast work comes", async () => {
  expect(await file()).toMatchObject({
    why: "",
    switch: { key: "crm", on: false, usual: true, who: "usr_1", reason: "Their API is down.", since: NOW - 2 * HOUR, runs: 12, revision: "r0" },
    queues: [{ id: "contact.sync", held: 12, running: 0, waiting: 0, hourly: 20 }],
    history: [{ on: false, who: "usr_1", reason: "Their API is down." }],
  });
  expect((await file("mailer")).queues).toEqual([{ id: "mail.send", held: 0, oldest: 0, running: 0, waiting: 0, hourly: 0 }]);
});

test.skipIf(!CH)("the app is asked once with who and why, every page knows it at once, and it is in the audit", async () => {
  const until = NOW + 4 * HOUR;
  expect(await press({ until })).toMatchObject({ on: true, until, reason: "It is back", who: "Ada", runs: 0, revision: "r1" });
  expect(asked).toEqual([{ input: { key: "crm", to: "on", reason: "It is back", until: iso(until), revision: "r0" }, asker: { id: "ada", name: "Ada", through: "app" } as never }]);
  expect(audited()).toEqual([{ actor_name: "Ada", action: "Turned a switch on", target_name: "crm", permission: "tasks:act", result: "done", reason: "It is back", changes: { on: { before: false, after: true }, until: { before: null, after: iso(until) } } }]);
  // The app says it too, and it stays one change.
  says();
  await flushAll();
  expect(await asCaller(ada, "default", () => switchHistory({ key: "crm", env: "PRD" }))).toMatchObject([{ enabled: true, who: "Ada", reason: "It is back" }, { enabled: false, who: "usr_1" }]);
  expect(await press({ to: "default", reason: "Enough", seen: "r1" })).toMatchObject({ on: true, until: 0, reason: "Enough" });
});

test.skipIf(!CH)("without the right, a reason, or an end that makes sense, the app is never asked", async () => {
  expect((await file("crm", bob)).why).toContain("right");
  for (const [more, says, by] of [
    [{}, "It needs the right to", bob], [{ reason: "  " }, "Say why", ada], [{ until: NOW - HOUR }, "a time to come", ada], [{ until: NOW + 500 * 24 * HOUR }, "a year", ada],
    [{ to: "default", until: NOW + HOUR }, "no end", ada], [{ to: "toString" }, "turned on, off", ada], [{ key: "nothing" }, 'no switch "nothing"', ada],
    [{ to: "off" }, "off already", ada], [{ key: "old", to: "off", seen: null }, "does not let Vigie", ada],
  ] as const) expect(await press(more as never, by).catch(String)).toContain(says);
  addressed(undefined);
  expect(await press().catch(String)).toContain("has no address");
  expect((await file()).why).toContain("has no address");
  expect(asked).toEqual([]);
});

test.skipIf(!CH)("somebody who turned it meanwhile is not undone: neither what Vigie knows, nor what only the app knows", async () => {
  expect(await press({ seen: "r-old" }).catch(String)).toContain("usr_1 turned crm off since: Their API is down. Nothing was changed.");
  expect(asked).toEqual([]);
  held.crm!.revision = "r-new";
  expect(await press().catch(String)).toContain("Somebody turned it since. Nothing was changed.");
  expect(audited()).toMatchObject([{ result: "failed", reason: "It is back (Somebody turned it since.)" }]);
  expect((await file()).switch.on).toBe(false);
});

test.skipIf(!CH)("an app that breaks may have turned it all the same, and that is what is said", async () => {
  breaks = "no database";
  expect(await press().catch(String)).toContain("Your app said: Error: no database. If it was turned all the same, that shows here within a minute.");
  expect(audited()).toMatchObject([{ action: "Turned a switch on", result: "failed" }]);
  expect((await file()).switch.on).toBe(false);
});

const waiting = () => db.query<{ id: string; summary: string }, []>("SELECT id, summary FROM approval WHERE status = 'waiting'").all();
const byAgent = async (more: object = {}) => JSON.parse((await call(runAction, { name: "switches.turn", arguments: { key: "crm", to: "on", why: "Their status page is green", seen: "r0", ...more }, environment: "PRD" }, agent)).text) as { data?: any; error?: { says: string; because?: string } };

test.skipIf(!CH)("an agent reads the switches, and turns one only after the person read what will start and said yes", async () => {
  const { data } = JSON.parse((await call(runTool, { name: "switches.list", environment: "PRD" }, agent)).text) as { data: any[] };
  expect(data[0]).toMatchObject({ says: "crm", is: "off", by: "usr_1", waiting: 12, revision: "r0", turns: "with switches.turn" });
  expect(data.find(({ says }) => says === "old")).not.toHaveProperty("turns");

  expect((await byAgent()).error?.because).toBe("waiting for approval");
  expect(asked).toEqual([]);
  expect(JSON.parse(waiting()[0]!.summary)).toEqual({ says: "Turn crm on: Their status page is green", items: [expect.stringMatching(/^crm is off since .+ \(2 h\), by usr_1: Their API is down$/), "contact.sync: 12 jobs wait, the first since 2 h. They start at once"] });
  decide({ id: waiting()[0]!.id, yes: true }, ada);
  expect(await byAgent()).toMatchObject({ data: { says: "crm is on", revision: "r1" } });
  expect(asked).toHaveLength(1);
  expect((await file()).switch.who).toBe("Assistant for Ada");
});

test.skipIf(!CH)("a yes for a switch that somebody turned since is worth nothing", async () => {
  await byAgent();
  decide({ id: waiting()[0]!.id, yes: true }, ada);
  await press({ until: NOW + HOUR });
  expect((await byAgent()).error?.says).toContain("That is not the change you saw");
  expect(asked).toHaveLength(1);
  // What an agent would stop is said as well.
  await byAgent({ to: "off", seen: "r1" });
  expect(JSON.parse(waiting().at(-1)!.summary).items[1]).toStartWith("contact.sync: nothing runs or waits now.");
});

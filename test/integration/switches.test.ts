import { afterAll, beforeAll, expect, test } from "bun:test";
import { standsLike, switched } from "../../sdk/outbox.ts";
import { forVigie } from "../../server/access/reading.ts";
import { markers } from "../../server/api/markers.ts";
import { openRuns } from "../../server/api/open-runs.ts";
import { queueFile } from "../../server/api/queue-file.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { runFile } from "../../server/api/run-file.ts";
import { runList, runTotals } from "../../server/api/runs.ts";
import { switchesAt, switchHistory } from "../../server/api/switches.ts";
import { config } from "../../server/config.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { owner } from "../support/new-server.ts";

/** The CRM was turned off an hour ago. Two orders wait for it, and the other queues go on. */
const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const at = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();
const period = { env: "PRD", from: NOW - 90 * MINUTE, to: NOW };
const recorded = (id: string, kind: string, minutes: number) => JSON.stringify({ Timestamp: at(minutes), ServiceName: "shop", Environment: "PRD", TraceId: `made-${id}`, SpanId: id, SpanName: "record", EventsTimestamp: [at(minutes)], EventsName: ["task.recorded"], EventsAttributes: [{ "task.id": id, "task.kind": kind, "task.key": `order:${id}` }] });
const started = (id: string, kind: string, minutes: number, worker: string) => JSON.stringify({ Timestamp: at(minutes), ServiceName: "shop", Environment: "PRD", SeverityText: "info", TraceId: id, InstanceId: worker, LogAttributes: { action: "task.started", operation: `task.${kind}`, "task.id": id, "task.key": `order:${id}`, "task.attempt": "1", workerId: worker } });
type Value = string | number | boolean | undefined | readonly unknown[] | { readonly [name: string]: unknown };
const value = (one: unknown): object => (Array.isArray(one) ? { arrayValue: { values: one.map(value) } } : typeof one === "object" && one ? { kvlistValue: { values: attributes(one as Record<string, Value>) } } : typeof one === "boolean" ? { boolValue: one } : typeof one === "number" ? { intValue: String(one) } : { stringValue: String(one) });
const attributes = (fields: Record<string, unknown>) => Object.entries(fields).flatMap(([key, one]) => (one === undefined ? [] : [{ key, value: value(one) }]));
/** As an app sends it, over OTLP. */
const send = (minutes: number, fields: Record<string, unknown>) => accept("logs", { resourceLogs: [{ resource: { attributes: attributes({ "service.name": "shop", "service.instance.id": "box" }) }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${NOW - minutes * MINUTE}000000`, body: { stringValue: String(fields.message) }, attributes: attributes(fields) }] }] }] }, { ...HERE, environment: "PRD" });
const crm = { key: "crm", enabled: false, default: true, description: "The CRM of the sales team", kinds: ["contact.sync"], changedAt: at(60), reason: "Their API is down", by: "usr_1" };
const stands = (contacts: number) => standsLike({
  kinds: [{ kind: "contact.sync", due: 0, scheduled: 0, running: 0, held: contacts, oldestAt: at(75), switch: "crm" }, { kind: "mail.send", due: 0, scheduled: 0, running: 0, held: 0 }, { kind: "label.print", due: 1, scheduled: 0, running: 0, held: 0, oldestAt: at(1) }],
  switches: [crm, { key: "mailer", enabled: true, default: true, kinds: ["mail.send"] }],
});

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  db.exec("DELETE FROM queue_stands");
  await insert("spans", [recorded("c1", "contact.sync", 50), recorded("c2", "contact.sync", 40), recorded("m1", "mail.send", 45), recorded("l1", "label.print", 1)].join("\n"));
  // Its worker was killed in the middle of what it had to say: the mail was sent.
  await insert("logs", started("m1", "mail.send", 44, "gone"));
  // Vigie was not there when it was turned off, nor when the first of three was recorded.
  send(0.5, stands(3));
  await flushAll();
}, 60_000);
afterAll(async () => {
  db.exec("DELETE FROM queue_stands");
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

test.skipIf(!CH)("what a switch holds is not late and does not count as waiting, and says who holds it since when", async () => {
  const { queues, switches } = await forVigie(() => queueBoard(period));
  expect(queues.find(({ id }) => id === "contact.sync")).toMatchObject({ waiting: 0, oldest: 0, late: false, blocker: null, stopped: null, held: { runs: 3, oldest: 75 * MINUTE, by: { key: "crm", on: false, since: NOW - 60 * MINUTE, until: 0, reason: "Their API is down", who: "usr_1" } } });
  expect(queues.find(({ id }) => id === "label.print")).toMatchObject({ waiting: 1, held: null });
  expect(switches).toMatchObject([{ key: "crm", on: false, about: "The CRM of the sales team", queues: ["contact.sync"], runs: 3, oldest: 75 * MINUTE }, { key: "mailer", on: true, runs: 0, since: 0 }]);
  const totals = await forVigie(() => runTotals(period));
  expect(totals).toMatchObject({ waiting: 4, behind: { runs: 3, switches: ["crm"] }, late: false, running: 0, held: 0 });
});

test.skipIf(!CH)("a run behind it is waiting, and says which switch", async () => {
  const { rows, all } = await forVigie(() => runList({ ...period, state: "waiting" }));
  expect(rows.map(({ id, behind, later }) => ({ id, behind, later }))).toEqual([{ id: "c1", behind: "crm", later: false }, { id: "c2", behind: "crm", later: false }, { id: "l1", behind: "", later: false }]);
  expect(all).toBe(3);
  const run = await forVigie(() => runFile({ id: "c1", env: "PRD", to: NOW }, owner));
  expect(run).toMatchObject({ state: "WAITING", switch: { key: "crm", reason: "Their API is down" }, waitsFor: null });
  expect((await forVigie(() => queueFile({ ...period, kind: "contact.sync" }))).switched).toMatchObject([{ on: false, who: "usr_1", reason: "Their API is down", at: NOW - 60 * MINUTE }]);
});

test.skipIf(!CH)("a run whose worker was killed before it could say that it ended is over once the app counts none", async () => {
  const scope = { ...period, services: [], from: period.from, to: NOW } as never;
  expect((await forVigie(() => openRuns(scope))).map(({ id }) => id).toSorted()).toEqual(["c1", "c2", "l1"]);
});

test.skipIf(!CH)("it is turned on: the change is on the charts and in its history, and nothing is held", async () => {
  send(0.2, switched({ ...crm, enabled: true, changedAt: at(0.2), reason: "It is back", by: "usr_2" }));
  await flushAll();
  const { queues } = await forVigie(() => queueBoard(period));
  expect(queues.find(({ id }) => id === "contact.sync")).toMatchObject({ waiting: 2, oldest: 12_000, late: false, stopped: null, held: null });
  expect(await forVigie(() => switchHistory({ key: "crm", env: "PRD" }))).toMatchObject([{ enabled: true, who: "usr_2", reason: "It is back" }, { enabled: false, who: "usr_1", reason: "Their API is down", at: NOW - 60 * MINUTE }]);
  expect(await forVigie(() => markers(period))).toMatchObject([{ kind: "config", title: "crm turned off", detail: "Their API is down", by: "usr_1" }, { kind: "config", title: "crm turned on" }]);
  // Half an hour ago it was off, and before that it was on.
  expect((await forVigie(() => switchesAt("PRD", NOW - 30 * MINUTE)))[0]).toMatchObject({ key: "crm", on: false, who: "usr_1" });
  expect((await forVigie(() => switchesAt("PRD", NOW - 80 * MINUTE)))[0]).toMatchObject({ key: "crm", on: true, since: 0, who: "" });
});

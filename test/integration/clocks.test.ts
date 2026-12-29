/** The clocks that an app says of itself, with no line about them in a file: when each runs next, and which one did not. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { standsLike, type ClockNow } from "../../sdk/outbox.ts";
import { forVigie } from "../../server/access/reading.ts";
import { scheduleBoard, scheduleFile } from "../../server/api/schedules.ts";
import { schedules } from "../../server/api/tasks.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { readStands } from "../../server/ingest/stands.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";

const CH = process.env.CLICKHOUSE_URL;
const [MINUTE, HOUR] = [60_000, 3_600_000];
const NOW = Math.floor(Date.now() / 1000) * 1000;
const iso = (at: number) => new Date(at).toISOString();
const run = (kind: string, at: number) => JSON.stringify({ Timestamp: iso(at), ServiceName: "shop", Environment: "PRD", SeverityText: "info", TraceId: `${kind}${at}`, LogAttributes: { "task.id": `${kind}:${at}`, "task.kind": kind, "task.attempt": "1", outcome: "succeeded", "taskOutcome.type": "DONE", workerId: "worker-1", durationMs: "150" } });
const inHours = (hours: number) => `${String(new Date(NOW + hours * HOUR).getUTCHours()).padStart(2, "0")}:00`;
const clocks: ClockNow[] = [
  { kind: "stock.count", every: 5 * MINUTE, next: iso(NOW + 2 * MINUTE + 17_000) },
  { kind: "takings.close", at: inHours(3), timezone: "UTC", next: iso(NOW + 3 * HOUR) },
  { kind: "carts.sweep", every: 10 * MINUTE, next: iso(NOW - 50 * MINUTE) },
  { kind: "invoices.month", at: "06:00", timezone: "Europe/Paris", monthDay: 31 },
  { kind: "Reports.nightly", cron: "30 7 * * 1-5", timezone: "Europe/Lisbon" },
  { kind: "crm.pull", every: HOUR, switch: "crm", next: iso(NOW - HOUR) },
  // What cannot be read is not on the page, and the page stands.
  { kind: "wrong.cron", cron: "every morning" },
  { kind: "wrong.place", at: "06:00", timezone: "Mars/One" },
];

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  db.exec("DELETE FROM queue_stands");
  const said = standsLike({ kinds: [{ kind: "crm.pull", due: 0, scheduled: 0, running: 0, held: 0, switch: "crm" }], switches: [{ key: "crm", enabled: false, default: true, kinds: ["crm.pull"], changedAt: iso(NOW - 2 * HOUR), reason: "Down", by: "usr_1" }], clocks }) as { operation: string; stands: Record<string, unknown> };
  readStands([{ Timestamp: iso(NOW).slice(0, 23).replace("T", " "), ServiceName: "shop", Project: "", Environment: "PRD", InstanceId: "box", LogAttributes: { operation: said.operation, action: said.operation, ...Object.fromEntries(Object.entries(said.stands).map(([name, value]) => [`stands.${name}`, JSON.stringify(value)])) } }] as never, { id: "default", dataKey: "" });
  await insert("logs", [...Array.from({ length: 12 }, (_, i) => run("stock.count", NOW - 3 * MINUTE + 17_000 - i * 5 * MINUTE)), run("carts.sweep", NOW - HOUR), run("crm.pull", NOW - 2 * HOUR)].join("\n"));
}, 60_000);
afterAll(async () => {
  db.exec("DELETE FROM queue_stands");
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

test.skipIf(!CH)("each clock is on the page with its next run, the one the app has planned", async () => {
  const { schedules: all } = await forVigie(() => scheduleBoard({ env: "PRD", to: NOW, day: NOW - 12 * HOUR }));
  const of = (id: string) => all.find((one) => one.id === id)!;
  expect(all.map(({ id }) => id).toSorted()).toEqual(["Reports.nightly", "carts.sweep", "crm.pull", "invoices.month", "stock.count", "takings.close"]);
  expect(of("stock.count")).toMatchObject({ every: "5m", state: "", next: NOW + 2 * MINUTE + 17_000, missed: [] });
  expect(of("stock.count").ahead.slice(0, 2)).toEqual([NOW + 2 * MINUTE + 17_000, NOW + 7 * MINUTE + 17_000]);
  expect(of("takings.close")).toMatchObject({ at: inHours(3), state: "", last: 0 });
  expect(of("takings.close").next! - NOW).toBeWithin(2 * HOUR, 3 * HOUR + 1);
  // It should have run six times since.
  expect(of("carts.sweep")).toMatchObject({ state: "late", every: "10m" });
  expect(of("invoices.month")).toMatchObject({ words: "Day 31, 06:00", next: expect.any(Number) });
  expect(of("Reports.nightly")).toMatchObject({ words: "Weekdays 07:30" });
  // Somebody turned it off, so nothing is missed.
  expect(of("crm.pull")).toMatchObject({ state: "off", next: null, missed: [] });
});

test.skipIf(!CH)("one of them says who turned it off, and an agent reads the same clocks", async () => {
  expect(await forVigie(() => scheduleFile({ env: "PRD", to: NOW, id: "crm.pull" }))).toMatchObject({ declared: expect.stringMatching(/^"crm\.pull": \{[^]*  switch: "crm",[^]*\}$/) });
  const all = await forVigie(() => schedules({ env: "PRD", from: NOW - HOUR, to: NOW }));
  const of = (kind: string) => all.find((one) => one.kind === kind)!;
  expect(of("takings.close")).toMatchObject({ clock: `${inHours(3)} UTC`, switchOn: true });
  expect(of("Reports.nightly")).toMatchObject({ clock: "Weekdays 07:30 Europe/Lisbon" });
  expect(of("crm.pull")).toMatchObject({ clock: "1h", switchOn: false, next: null });
  expect(of("stock.count")).toMatchObject({ clock: "5m", lastOutcome: "succeeded", inRow: 0 });
});

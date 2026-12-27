import { beforeEach, describe, expect, test } from "bun:test";
import { standsLike, switched } from "../../sdk/outbox.ts";
import { reading } from "../../server/access/reading.ts";
import { readStands } from "../../server/ingest/stands.ts";
import { db } from "../../server/state/db.ts";
import { standsIn } from "../../server/state/stands.ts";

/** An app says how its outbox stands, and what became of its switches is worked out from one time to the next. */
const NOW = Math.floor(Date.now() / 1000) * 1000;
const [MINUTE, project] = [60_000, { id: "default", dataKey: "" }];
const iso = (at: number) => new Date(at).toISOString();
const flat = (fields: Record<string, unknown>, before = ""): Record<string, string> => Object.assign({}, ...Object.entries(fields).map(([name, value]) => (value && typeof value === "object" && !Array.isArray(value) ? flat(value as Record<string, unknown>, `${before}${name}.`) : { [before + name]: typeof value === "object" ? JSON.stringify(value) : String(value) })));
const line = (at: number, fields: Record<string, unknown>) => ({ Timestamp: `${iso(at).slice(0, 23).replace("T", " ")}000000`, ServiceName: "shop", Project: "", Environment: "PRD", InstanceId: "box", LogAttributes: flat(fields) });
const crm = { key: "crm", enabled: true, default: true, kinds: ["contact"] };
const contact = { kind: "contact", due: 0, scheduled: 0, running: 0, held: 0, switch: "crm" };
const stand = (at: number, one: object = {}, kind: object = {}) => readStands([line(at, standsLike({ kinds: [{ ...contact, ...kind }], switches: [{ ...crm, ...one }] }))], project);
const known = (now = Date.now()) => reading("everything", () => standsIn("PRD", now).switches[0]);

beforeEach(() => void db.exec("DELETE FROM queue_stands"));

describe("how a queue stands", () => {
  test("is gauges and not a line, and the other lines stay", () => {
    const told = readStands([line(NOW, { message: "hello" }), line(NOW, standsLike({ kinds: [{ ...contact, due: 3, oldestAt: iso(NOW - 90_000) }] }))], project);
    expect(told.lines).toHaveLength(1);
    expect(told.gauges.map(({ MetricName, Attributes, Value }) => [MetricName, (Attributes as Record<string, string>)["task.state"], Value])).toEqual([["vigie.tasks.backlog", "due", 3], ["vigie.tasks.backlog", "scheduled", 0], ["vigie.tasks.backlog", "running", 0], ["vigie.tasks.backlog", "held", 0], ["vigie.tasks.oldest_due_age", undefined, 90]]);
  });

  test("what an app sends wrong is left out, and one that was sent late changes nothing", () => {
    const wrong = readStands([line(NOW, { operation: "outbox.stands", stands: { kinds: [{ kind: "a", due: "4", running: -1 }, 7, { due: 1 }], switches: "no" } })], project);
    expect(wrong.gauges.slice(0, 3).map(({ Value }) => Value)).toEqual([4, 0, 0]);
    expect(wrong.gauges).toHaveLength(5);
    stand(NOW - MINUTE, { enabled: false });
    expect(known()).toBeUndefined();
  });
});

describe("a switch", () => {
  test("that was turned off before Vigie listened is known, with who and why", () => {
    const { changes } = stand(NOW, { enabled: false, changedAt: iso(NOW - 40 * MINUTE), reason: "Down", by: "usr_1" });
    expect(changes).toMatchObject([{ Key: "crm", Enabled: 0, PreviousEnabled: 1, Reason: "Down", UserId: "usr_1", CreatedAt: iso(NOW - 40 * MINUTE).slice(0, 23).replace("T", " ") }]);
    expect(known()).toMatchObject({ enabled: false, since: NOW - 40 * MINUTE, reason: "Down", by: "usr_1" });
    // Said again every minute, it is one change.
    expect(stand(NOW + MINUTE, { enabled: false, changedAt: iso(NOW - 40 * MINUTE), reason: "Down", by: "usr_1" }).changes).toEqual([]);
  });

  test("as the app has it by default was changed by nobody, whatever was said of it once", () => {
    expect(stand(NOW, { enabled: false, default: false }).changes).toEqual([]);
    expect(known()).toMatchObject({ enabled: false });
    expect(known()!.since).toBeUndefined();
    db.exec("DELETE FROM queue_stands");
    // An override that ended keeps its reason, which is not why it is on.
    expect(stand(NOW, { changedAt: iso(NOW - MINUTE), reason: "Down" }).changes).toEqual([]);
    expect(known()!.reason).toBeUndefined();
  });

  test("somebody presses: one change, whether the line or the count comes first", () => {
    const now = { ...crm, enabled: false, changedAt: iso(NOW + 5_000), reason: "Down", by: "usr_1" };
    stand(NOW);
    const pressed = readStands([line(NOW + 5_000, switched(now))], project);
    expect(pressed.lines).toHaveLength(1);
    expect(pressed.changes).toMatchObject([{ Enabled: 0, PreviousEnabled: 1, UserId: "usr_1", Reason: "Down" }]);
    // This one was counted just before, and sent just after.
    expect(stand(NOW + 5_100).changes).toEqual([]);
    expect(known(NOW + 5_100)).toMatchObject({ enabled: false, by: "usr_1" });
    expect(stand(NOW + MINUTE, now).changes).toEqual([]);

    db.exec("DELETE FROM queue_stands");
    stand(NOW);
    const [counted] = stand(NOW + MINUTE, now).changes;
    expect(counted).toEqual(pressed.changes[0]!);
    expect(readStands([line(NOW + 5_000, switched(now))], project).changes).toEqual([]);
  });

  test("goes back by itself when its time is over, also before the app says so", () => {
    const until = NOW + 10 * MINUTE;
    stand(NOW, { enabled: false, changedAt: iso(NOW), reason: "Down", by: "usr_1", until: iso(until) });
    expect(known(until - 1)).toMatchObject({ enabled: false, reason: "Down" });
    expect(known(until + 1)).toMatchObject({ enabled: true, since: until, reason: "Its time was over" });
    expect(stand(until + 20_000, { enabled: true, changedAt: iso(NOW), reason: "Down", by: "usr_1" }).changes).toMatchObject([{ Enabled: 1, PreviousEnabled: 0, Reason: "Its time was over", UserId: "", CreatedAt: iso(until).slice(0, 23).replace("T", " ") }]);
    expect(known(until + MINUTE)!.by).toBeUndefined();
  });

  test("that the app cannot read was not changed by anybody", () => {
    stand(NOW);
    expect(stand(NOW + MINUTE, { enabled: false, unavailable: true }).changes).toEqual([]);
    expect(known()).toMatchObject({ enabled: true, unavailable: true });
    expect(stand(NOW + 2 * MINUTE).changes).toEqual([]);
    expect(known()!.unavailable).toBeUndefined();
  });

  test("what it held only waits since it lets it go", () => {
    stand(NOW - 40 * MINUTE, { enabled: false, changedAt: iso(NOW - 40 * MINUTE), reason: "Down" });
    const { gauges } = stand(NOW, { changedAt: iso(NOW - 3_000), reason: "Back" }, { due: 2, oldestAt: iso(NOW - 40 * MINUTE) });
    expect(gauges.at(-1)).toMatchObject({ MetricName: "vigie.tasks.oldest_due_age", Value: 3 });
  });

  test("a new reason for one that is off does not start it over", () => {
    stand(NOW, { enabled: false, changedAt: iso(NOW - 40 * MINUTE), reason: "Down" });
    expect(stand(NOW + MINUTE, { enabled: false, changedAt: iso(NOW), reason: "Still down" }).changes).toHaveLength(1);
    expect(known()).toMatchObject({ since: NOW - 40 * MINUTE, reason: "Still down" });
  });
});

import { beforeEach, describe, expect, test } from "bun:test";
import { watchedBy } from "../../web/src/alerts/watched.ts";
import { alertList, caughtSince, firingOn, judgeAlert, quietAlert, workIncident } from "../../server/api/alerts.ts";
import { incidentList } from "../../server/api/incidents.ts";
import { type Actor } from "../../server/api/http.ts";
import { registry } from "../../server/extensions/index.ts";
import { db } from "../../server/state/db.ts";
import { owner } from "../support/new-server.ts";

/** How often an alert was right: someone did something about it, or said so. */
const MIN = 60_000;
const now = Date.now();
const actor: Actor = { ...owner, id: "ada", through: "app" };
const fire = (alert: string, ago: number, lasted: number | null) => db.query<{ id: number }, [string, number, number | null]>("INSERT INTO incidents (alert_id, started, ended, peak) VALUES (?, ?, ?, 9) RETURNING id").get(alert, now - ago * MIN, lasted === null ? null : now - (ago - lasted) * MIN)!.id;
const record = (alert = "slow") => caughtSince(now - 28 * 24 * 60 * MIN).get(alert)!.map(({ right, did, who }) => ({ right, did, who }));

beforeEach(() => {
  registry.alerts = [];
  for (const table of ["alerts", "incidents", "incident_activity", "verdicts", "monitors"]) db.exec(`DELETE FROM ${table}`);
  for (const [id, name] of [["slow", "Search is slow"], ["fails", "Checkout fails"]]) db.query("INSERT INTO alerts (id, name, family, rule) VALUES (?, ?, 'x', ?)").run(id!, name!, JSON.stringify({ when: { source: "sql", sql: "SELECT 1 AS t, 1 AS v" }, above: 5, window: "5m" }));
});

describe("an alert was right", () => {
  test("when someone took it or wrote what they did, and nobody is as wrong", () => {
    fire("slow", 300, 10);
    const second = fire("slow", 200, 10);
    const third = fire("slow", 100, 10);
    workIncident({ id: second, owner: "Ada" }, actor, now);
    workIncident({ id: third, owner: "Ada" }, actor, now);
    workIncident({ id: third, note: "Added an index" }, actor, now + 1);
    expect(record()).toEqual([{ right: false, did: "", who: "" }, { right: true, did: "Took it", who: "Ada" }, { right: true, did: "Added an index", who: "Ada" }]);
  });

  test("not when they said it should not have fired, even after they took it", () => {
    const id = fire("slow", 100, 10);
    workIncident({ id, owner: "Ada" }, actor, now - 80 * MIN);
    judgeAlert({ id: "slow", verdict: "expected" }, actor, now - 70 * MIN);
    expect(record()[0]!.right).toBe(false);
    judgeAlert({ id: "slow", verdict: "undo" }, actor, now - 60 * MIN);
    expect(record()[0]!.right).toBe(true);
  });

  test("a word is about the last time it fired, not about those before", () => {
    fire("slow", 300, 10);
    fire("slow", 100, 10);
    judgeAlert({ id: "slow", verdict: "right" }, actor, now);
    expect(record().map(({ right }) => right)).toEqual([false, true]);
  });
});

test("the list: what fires, the furthest past its limit first, what is close, what could not be looked at, what is quiet by its name, what is paused", async () => {
  const add = (id: string, fields: Record<string, string | number>) => db.query(`INSERT INTO alerts (id, name, family, rule, ${Object.keys(fields).join(", ")}) VALUES (?, ?, 'x', ?, ${Object.keys(fields).map(() => "?").join(", ")})`).run(id, id, JSON.stringify({ when: { source: "sql", sql: "SELECT 1 AS t, 1 AS v" }, above: 5, window: "5m" }), ...Object.values(fields));
  db.exec("DELETE FROM alerts");
  add("paused", { paused: 1, value: 9, last_checked: now });
  add("quiet z", { value: 1, last_checked: now });
  add("quiet a", { value: 0, last_checked: now });
  add("unread", { error: "no such column", unchecked_since: now - MIN });
  add("close", { value: 4.1, last_checked: now });
  add("closer", { value: 4.9, last_checked: now });
  add("fires long", { state: "firing", since: now - 90 * MIN, value: 6, last_checked: now });
  add("fires", { state: "firing", since: now - MIN, value: 99, last_checked: now });
  expect((await alertList(now)).map(({ id }) => id)).toEqual(["fires", "fires long", "closer", "close", "unread", "quiet a", "quiet z", "paused"]);
});

test("the incidents: the ongoing one first, then the last ones", async () => {
  fire("slow", 300, 10);
  const open = fire("fails", 400, null);
  fire("slow", 100, 10);
  const rows = incidentList();
  expect(rows[0]!.id).toBe(open);
  expect(rows.slice(1).map(({ from }) => from)).toEqual([now - 100 * MIN, now - 300 * MIN]);
});

test("quiet for a while, and speaking again", () => {
  quietAlert({ id: "slow", minutes: 30 }, actor, now);
  const until = () => db.query<{ quiet_until: number | null }, []>("SELECT quiet_until FROM alerts WHERE id = 'slow'").get()!.quiet_until;
  expect(until()).toBe(now + 30 * MIN);
  quietAlert({ id: "slow", minutes: 0 }, actor, now);
  expect(until()).toBeNull();
});

test("what stops work is above what is only slow, and a queue knows the alerts that ring because of it", async () => {
  db.exec("DELETE FROM alerts");
  const add = (id: string, when: object, value: number) => db.query("INSERT INTO alerts (id, name, family, rule, state, since, value, last_checked) VALUES (?, ?, 'x', ?, 'firing', ?, ?, ?)").run(id, id, JSON.stringify({ when, above: 300, window: "5m" }), now, value, now);
  add("slow", { source: "route-p95", method: "GET", route: "/v1/cart" }, 30_000);
  add("waits", { source: "oldest-due", kind: "parcelo.ship" }, 400);
  add("fails", { source: "question", ask: { from: "job:parcelo.ship", measure: { share: { outcome: "failed" } } } }, 900);
  add("all", { source: "oldest-due" }, 350);
  for (const id of ["slow", "waits", "all"]) fire(id, 9, null);
  fire("fails", 20, null);
  const rows = await alertList(now);
  expect(rows.map(({ id }) => id)).toEqual(["waits", "all", "slow", "fails"]);
  expect(firingOn("parcelo.ship").map(({ name }) => name)).toEqual(["fails", "waits"]);
  expect(firingOn("parcelo")).toEqual([]);
  expect(rows.map((row) => watchedBy(row)?.of ?? null)).toEqual([{ is: "job", name: "parcelo.ship" }, null, { is: "route", method: "GET", route: "/v1/cart" }, { is: "job", name: "parcelo.ship" }]);
});

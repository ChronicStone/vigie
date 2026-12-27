import { beforeEach, describe, expect, test } from "bun:test";
import { config } from "../../server/config.ts";
import { takePing } from "../../server/ingest/heartbeat.ts";
import { checkIn } from "../../server/ingest/sentry/check-ins.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { heartbeats, heartbeatSchedules } from "../../server/api/heartbeats.ts";
import { db } from "../../server/state/db.ts";
import { checkPlan, createHeartbeat, heardAt, heartbeatNews, lookAtHeartbeats, nextRun, renewAddress, type NewHeartbeat } from "../../server/state/heartbeats.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const start = Date.UTC(2026, 11, 1, 3, 0, 0);
const env = config.alertEnvironment;
const make = (given: Partial<NewHeartbeat> = {}) => createHeartbeat({ project: "default", environment: env, name: "backup", plan: { every: 3_600 }, grace: 300, most: null, ...given }, "Ada", { now: start });
const one = () => heartbeats({ env })[0]!;
const outcomes = () => one().runs.map(({ outcome }) => outcome);
beforeEach(() => void db.exec("DELETE FROM heartbeats; DELETE FROM alerts"));

describe("when a job runs next", () => {
  test("after so many seconds, or by a clock in its own time zone", () => {
    expect(nextRun({ every: 600 }, start)).toBe(start + 10 * MINUTE);
    expect(nextRun({ cron: "0 3 * * *", timezone: "Europe/Lisbon" }, start)).toBe(start + 24 * HOUR);
    expect(nextRun({ cron: "0 3 * * *", timezone: "America/New_York" }, start)).toBe(start + 5 * HOUR);
    expect(nextRun(null, start)).toBeNull();
  });

  test("a schedule that cannot be read is refused, with how to write one", () => {
    for (const cron of ["", "nightly", "61 * * * *", "* * * *"]) expect(() => checkPlan({ cron, timezone: "UTC" })).toThrow("such as 0 3 * * 1-5");
    expect(() => checkPlan({ cron: "0 3 * * *", timezone: "Mars/Olympus" })).toThrow("such as 0 3 * * 1-5");
    expect(() => checkPlan({ every: 5 })).toThrow("once a minute");
  });
});

describe("a heartbeat", () => {
  test("waits for its first run, however long that takes", () => {
    make();
    lookAtHeartbeats(start, start + 30 * 24 * HOUR);
    expect(one()).toMatchObject({ state: "waiting", next: null, runs: [], last: null });
  });

  test("is late once its time and the grace are over, and well again at the next run", () => {
    const { secret } = make();
    heardAt(secret!, { what: "ok" }, start);
    lookAtHeartbeats(start, start + HOUR + 5 * MINUTE);
    expect(one()).toMatchObject({ state: "up", next: start + HOUR });
    lookAtHeartbeats(start, start + HOUR + 5 * MINUTE + 1);
    expect(one()).toMatchObject({ state: "late", next: start + 2 * HOUR, bad: 1 });
    lookAtHeartbeats(start, start + 3 * HOUR + 6 * MINUTE);
    expect(outcomes()).toEqual(["ok", "missed", "missed", "missed"]);
    heardAt(secret!, { what: "ok" }, start + 3.5 * HOUR);
    expect(one()).toMatchObject({ state: "up", next: start + 4.5 * HOUR, bad: 0 });
  });

  test("by a clock, a run that comes a little early is that run", () => {
    const { secret } = make({ plan: { cron: "0 3 * * *", timezone: "UTC" } });
    heardAt(secret!, { what: "ok" }, start - 5_000);
    expect(one().next).toBe(start + 24 * HOUR);
  });

  test("is not blamed for what was due while Vigie was stopped", () => {
    const { secret } = make();
    heardAt(secret!, { what: "ok" }, start);
    const back = start + 5 * HOUR + 30 * MINUTE;
    lookAtHeartbeats(back, back);
    expect(one()).toMatchObject({ state: "up", next: start + 6 * HOUR });
    expect(outcomes()).toEqual(["ok"]);
    lookAtHeartbeats(back, start + 6 * HOUR + 6 * MINUTE);
    expect(one().state).toBe("late");
  });

  test("says how long a run took, and that one never ended", () => {
    const { secret } = make({ most: 600 });
    heardAt(secret!, { what: "start" }, start);
    expect(outcomes()).toEqual(["running"]);
    heardAt(secret!, { what: "ok" }, start + 4 * MINUTE);
    expect(one().runs).toEqual([{ at: start, took: 4 * MINUTE, outcome: "ok" }]);
    heardAt(secret!, { what: "start" }, start + HOUR);
    lookAtHeartbeats(start, start + HOUR + 11 * MINUTE);
    expect([one().state, outcomes()]).toEqual(["failed", ["ok", "stuck"]]);
    // It did end, only much later.
    heardAt(secret!, { what: "ok" }, start + HOUR + 20 * MINUTE);
    expect([one().state, outcomes()]).toEqual(["up", ["ok", "stuck", "ok"]]);
  });

  test("keeps its last runs, and the last good one through a long silence", () => {
    const { secret } = make({ plan: { every: 60 }, grace: 0 });
    for (let i = 0; i < 520; i++) heardAt(secret!, { what: "ok" }, start + i * MINUTE);
    const last = start + 519 * MINUTE;
    for (let i = 1; i < 300; i++) lookAtHeartbeats(start, last + i * MINUTE + 1);
    const kept = db.query<{ outcome: string; n: number }, []>("SELECT outcome, count(*) AS n FROM heartbeat_runs GROUP BY outcome ORDER BY outcome").all();
    expect(kept).toEqual([{ outcome: "missed", n: 100 }, { outcome: "ok", n: 500 }]);
    expect(heartbeatNews("default", env, JSON.parse(db.query<{ rule: string }, []>("SELECT rule FROM alerts").get()!.rule).when)).toMatchObject({ title: "backup did not run", times: [{ label: "Due" }, { label: "Last good run", at: last }] });
  });

  test("has an alert only where alerts watch, and one name in each place", () => {
    make();
    expect(() => make()).toThrow("already a heartbeat named backup");
    make({ environment: "STG" });
    expect(db.query("SELECT name, family FROM alerts").all()).toEqual([{ name: "backup", family: "Schedule" }]);
  });
});

describe("the address", () => {
  const status = (path: string) => takePing(path)?.status;

  test("says done, started, failed, or the exit code of a command", () => {
    const { secret } = make();
    for (const end of ["/start", "", "/fail", "/0", "/137", "/"]) expect(status(`/hb/${secret}${end}`)).toBe(200);
    expect(outcomes()).toEqual(["ok", "failed", "ok", "failed", "ok"]);
  });

  test("gives the same answer when it is unknown, paused or replaced", async () => {
    const { id, secret } = make();
    const unknown = takePing(`/hb/${"x".repeat(24)}`)!;
    db.query("UPDATE heartbeats SET paused = 1 WHERE id = ?").run(id);
    const paused = takePing(`/hb/${secret}`)!;
    expect([paused.status, await paused.text()]).toEqual([unknown.status, await unknown.text()]);
    db.exec("UPDATE heartbeats SET paused = 0");
    const next = renewAddress(id);
    expect([status(`/hb/${secret}`), status(`/hb/${next}`)]).toEqual([404, 200]);
    expect(JSON.stringify(heartbeats({ env }))).not.toContain(next);
  });
});

describe("check-ins of a Sentry SDK", () => {
  const send = (payload: object) => checkIn({ check_in_id: "c1", monitor_slug: "nightly", environment: "production", ...payload }, HERE);
  const setup = { monitor_config: { schedule: { type: "crontab", value: "0 3 * * *" }, checkin_margin: 5, max_runtime: 30, timezone: "Europe/Lisbon" } };

  test("make their heartbeat, with the schedule the code gives", () => {
    send({ status: "in_progress", ...setup });
    send({ status: "ok", duration: 2 });
    expect(one()).toMatchObject({ name: "nightly", state: "up", clock: "0 3 * * *, Europe/Lisbon", grace: 300, most: 1_800, fromSdk: true });
    expect(outcomes()).toEqual(["ok"]);
    send({ status: "error", check_in_id: "c2", monitor_config: { schedule: { type: "interval", value: 2, unit: "hour" } } });
    expect(one()).toMatchObject({ state: "failed", clock: "every 2h" });
  });

  test("without a schedule, or with one that cannot be read, still count", () => {
    send({ status: "error" });
    send({ status: "ok", check_in_id: "c2", monitor_slug: "other", monitor_config: { schedule: { type: "crontab", value: "often" } } });
    expect(heartbeats({ env }).map(({ name, state, clock }) => [name, state, clock])).toEqual([["nightly", "failed", ""], ["other", "up", ""]]);
    for (const bad of [{ status: "odd" }, { status: "ok", monitor_slug: 7 }]) send(bad);
    expect(heartbeats({ env })).toHaveLength(2);
  });
});

test("Schedules lists them beside the jobs that report themselves", () => {
  const { id, secret } = make();
  heardAt(secret!, { what: "failed" }, start);
  expect(heartbeatSchedules(env)).toEqual([expect.objectContaining({ kind: "backup", clock: "every 1h", strip: ["bad"], inRow: 1, last: start, lastOutcome: "failed", heartbeat: id })]);
});

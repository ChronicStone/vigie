import { describe, expect, test } from "bun:test";
import { abandoned, heldBy, heldSlots, refusalOf, refusing, SILENT, stopped, streak } from "../../server/answers/blocked.ts";
import { blamed, gapOf, missedOf, periodOf, plannedOf } from "../../server/answers/on-time.ts";
import { Levels, limitOf, stagesOf, walk, type StepSeen } from "../../server/answers/road.ts";
import { verdictOf } from "../../server/answers/try-again.ts";
import type { OpenRun } from "../../server/api/open-runs.ts";
import { shortKey } from "../../server/api/process-board.ts";
import { nounOf } from "../../server/api/queues.ts";
import { clockOfRun } from "../../server/api/run-file.ts";
import { appliedPlans, cronWords } from "../../server/api/schedules.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOON = Date.UTC(2026, 11, 24, 12);

describe("what holds a queue", () => {
  const run = (id: string, state: string, more: object = {}) => ({ id, state, tries: 0, worker: "", started: 0, ...more });
  const life = new Map([["worker-2", { last: NOON - 40 * MINUTE }], ["worker-1", { last: NOON - 1_000 }]]);

  test("a worker is silent after two minutes, and one nobody heard of is not", () => {
    expect(heldBy({ last: NOON - SILENT - 1 }, NOON)).toBe(true);
    expect(heldBy({ last: NOON - SILENT }, NOON)).toBe(false);
    expect(heldBy(undefined, NOON)).toBe(false);
  });

  test("a silent worker is named when nothing moved since", () => {
    const runs = [run("a", "held", { worker: "worker-2", started: NOON - 41 * MINUTE }), run("b", "waiting")];
    expect(heldSlots({ runs, lastFinished: NOON - 50 * MINUTE, life })).toEqual({ kind: "worker", name: "worker-2", why: "silent", since: NOON - 40 * MINUTE, run: "a" });
  });

  test("it is not when the queue goes on without it, unless it has every slot", () => {
    const runs = [run("a", "held", { worker: "worker-2", started: NOON - 41 * MINUTE }), run("b", "waiting")];
    expect(heldSlots({ runs, lastFinished: NOON - MINUTE, life })).toBeNull();
    expect(heldSlots({ runs, slots: 1, lastFinished: NOON - MINUTE, life })?.name).toBe("worker-2");
    expect(heldSlots({ runs, slots: 2, lastFinished: NOON - MINUTE, life })).toBeNull();
  });

  test("nothing is held when nobody waits", () => {
    expect(heldSlots({ runs: [run("a", "held", { worker: "worker-2" })], slots: 1, lastFinished: 0, life })).toBeNull();
  });

  describe("runs that nobody takes", () => {
    const waits = (minutes: number, next = 0) => ({ ...run("a", "waiting"), since: NOON - minutes * MINUTE, next });
    const last = { run: "z", worker: "worker-2", at: NOON - 45 * MINUTE };
    const of = { runs: [waits(38)], last, life, now: NOON, lateAfter: 5 * MINUTE };

    test("the last worker is named when it went away", () => {
      expect(abandoned(of)).toEqual({ kind: "worker", name: "worker-2", why: "silent", since: NOON - 40 * MINUTE });
    });
    test("when it still answers nobody is blamed, and the last run is what is known", () => {
      const there = { ...of, last: { ...last, worker: "worker-1" } };
      expect(abandoned(there)).toBeNull();
      expect(stopped(there)).toEqual({ run: "z", worker: "worker-1", at: NOON - 45 * MINUTE, since: NOON - 45 * MINUTE });
      expect(stopped({ ...of, last: undefined })).toMatchObject({ run: "", since: NOON - 38 * MINUTE });
    });
    test("a queue is not stopped while one runs, was just done, just came, or is tried again later", () => {
      const calm = [{ runs: [waits(38), { ...run("b", "running"), since: 0, next: 0 }] }, { last: { ...last, at: NOON - MINUTE } }, { runs: [waits(4)] }, { runs: [waits(38, NOON + MINUTE)] }, { runs: [] }];
      expect(calm.flatMap((more) => [abandoned({ ...of, ...more }), stopped({ ...of, ...more })])).toEqual(calm.flatMap(() => [null, null]));
    });
  });

  test("a provider is named when it refused at least five, and half of what waits", () => {
    const minutes = [{ at: NOON, refused: 3 }, { at: NOON - MINUTE, refused: 2 }];
    const refusals = [{ host: "api.postwing.test", name: "Postwing", status: 429, runs: 5 }];
    const waiting = (many: number) => Array.from({ length: many }, (_, i) => run(`w${i}`, "waiting"));
    expect(refusing({ runs: waiting(10), refusals, minutes })).toEqual({ kind: "provider", name: "Postwing", host: "api.postwing.test", why: "429, too fast", since: NOON - MINUTE });
    expect(refusing({ runs: waiting(11), refusals, minutes })).toBeNull();
    expect(refusing({ runs: waiting(4), refusals: [{ ...refusals[0]!, runs: 4 }], minutes })).toBeNull();
  });

  test("refusals began after the last three minutes without one", () => {
    const at = (minute: number, refused = 1) => ({ at: NOON - minute * MINUTE, refused });
    expect(streak([at(0), at(2), at(5), at(9), at(10)])).toBe(NOON - 5 * MINUTE);
    expect(streak([at(0, 0)])).toBe(0);
  });

  test("an answer is said in two words", () => {
    expect([0, 429, 403, 503, 422].map((status) => refusalOf(status))).toEqual(["silent", "429, too fast", "403, not allowed", "503, down", "422"]);
  });
});

describe("whether it would work now", () => {
  const base = { now: NOON, failed: 12, last: NOON - 30 * MINUTE, version: "a1", since: { finished: 40, first: NOON - 25 * MINUTE, version: "a1" }, finishedDuring: 0, clock: () => "11:35" };

  test("an outage that ended says since when it works", () => {
    expect(verdictOf(base)).toEqual({ says: "Works since 11:35" });
  });
  test("one that has just failed again is not over", () => {
    expect(verdictOf({ ...base, last: NOON - MINUTE, since: { ...base.since, finished: 3 } })).toEqual({ says: "Still failing", still: true });
  });
  test("a new release is named when others went well at the same moment", () => {
    expect(verdictOf({ ...base, finishedDuring: 100, since: { ...base.since, version: "287f5d61aa04c1b2e93f7d5a6081c4e2b7f90d13" } }).says).toBe("Not since 287f5d6");
  });
  test("the reason is in the runs when others went well all along", () => {
    expect(verdictOf({ ...base, finishedDuring: 100 }).says).toBe("Only these runs");
  });
  test("one failure and nothing after it says nothing", () => {
    const nothing = { finished: 0, first: 0, version: "" };
    expect(verdictOf({ ...base, failed: 1, since: nothing }).says).toBe("");
    expect(verdictOf({ ...base, failed: 3, since: nothing })).toEqual({ says: "Still failing", still: true });
  });
});

describe("schedules", () => {
  test("a job that applied definitions give a clock is on the board, with its days and how late it may be", () => {
    const runs = (kind: string) => ({ from: "tasks", where: [{ kind }] });
    const [night, often, ...none] = appliedPlans({
      signals: {},
      schedules: {
        night: { runs: runs("stock.count"), clock: { at: "07:05", timezone: "Europe/Paris", on: ["fri", "mon"] }, late: "20m" },
        often: { runs: runs("carts.sweep"), clock: { every: "1d" }, late: "2h" },
        other: { runs: { from: "logs", where: [{ text: "done" }] }, clock: { every: "1h" }, late: "1h" },
      },
    });
    expect(night).toEqual({ kind: "stock.count", grace: 20 * MINUTE, every: "", at: "", words: "Mon, Fri 07:05", plan: { every: 0, at: "07:05", timezone: "Europe/Paris", on: "1,5" } });
    expect(often).toMatchObject({ kind: "carts.sweep", grace: 2 * HOUR, every: "1d", plan: { every: 24 * HOUR } });
    expect(none).toEqual([]);
    // Thursday 24 December 2026: Friday is next, then Monday.
    expect(plannedOf(night!.plan, Date.UTC(2026, 11, 24), Date.UTC(2026, 11, 31), 5)).toEqual([Date.UTC(2026, 11, 25, 6, 5), Date.UTC(2026, 11, 28, 6, 5)]);
  });
  const daily = { every: 0, at: "02:00", timezone: "UTC" };
  const grace = 10 * MINUTE;

  test("a period is read, and anything else is none", () => {
    expect([periodOf("30s"), periodOf("5m"), periodOf("1h"), periodOf("daily"), periodOf(undefined)]).toEqual([30_000, 5 * MINUTE, HOUR, 0, 0]);
  });
  test("a daily one is planned once a day, at its own hour", () => {
    expect(plannedOf(daily, NOON - 48 * HOUR, NOON, 10)).toEqual([Date.UTC(2026, 11, 23, 2), Date.UTC(2026, 11, 24, 2)]);
  });
  test("the hour is that of its place, when the clocks change too", () => {
    expect(plannedOf({ ...daily, timezone: "Europe/Paris" }, Date.UTC(2026, 9, 24) - 1, Date.UTC(2026, 9, 27), 5)).toEqual([Date.UTC(2026, 9, 24, 0), Date.UTC(2026, 9, 25, 0), Date.UTC(2026, 9, 26, 1)]);
  });
  test("a monthly one runs on its day, and on the last day of a shorter month", () => {
    const month = (day: number) => plannedOf({ ...daily, day }, Date.UTC(2026, 11, 31, 12), Date.UTC(2027, 4, 1), 9).map((at) => new Date(at).toISOString().slice(5, 10));
    expect(month(31)).toEqual(["01-31", "02-28", "03-31", "04-30"]);
    expect(month(29)).toEqual(["01-29", "02-28", "03-29", "04-29"]);
    expect(month(1)).toEqual(["01-01", "02-01", "03-01", "04-01"]);
  });
  test("the five fields of a cron say it instead of an hour", () => {
    expect(plannedOf({ every: 0, at: "", timezone: "Europe/Lisbon", cron: "30 7 * * 1-5" }, NOON, NOON + 96 * HOUR, 5)).toEqual([Date.UTC(2026, 11, 25, 7, 30), Date.UTC(2026, 11, 28, 7, 30)]);
  });
  test("a night without a run is missed, a late run is not", () => {
    const night = Date.UTC(2026, 11, 24, 2);
    const asked = { plan: daily, last: 0, from: NOON - 24 * HOUR, now: NOON, grace };
    expect(missedOf({ ...asked, runs: [] })).toEqual([night]);
    expect(missedOf({ ...asked, runs: [night + 3 * HOUR] })).toEqual([]);
  });
  test("one that is due is given its grace", () => {
    const now = Date.UTC(2026, 11, 24, 2, 5);
    expect(missedOf({ plan: daily, runs: [], last: 0, from: now - HOUR, now, grace })).toEqual([]);
  });
  test("a clock that ticks missed what came after its last run", () => {
    const every = 10 * MINUTE;
    const ticking = { plan: { every, at: "", timezone: "UTC" }, runs: [NOON - 35 * MINUTE], from: NOON - HOUR, now: NOON, grace };
    expect(missedOf({ ...ticking, last: NOON - 35 * MINUTE })).toEqual([NOON - 30 * MINUTE, NOON - 20 * MINUTE, NOON - 10 * MINUTE]);
    expect(missedOf({ ...ticking, last: NOON - 15 * MINUTE })).toEqual([]);
  });
  test("a worker is only blamed when it ran the last five", () => {
    expect(blamed(Array(5).fill("worker-2"))).toBe("worker-2");
    expect(blamed(Array(4).fill("worker-2"))).toBe("");
    expect(blamed(["worker-2", "worker-1", "worker-2", "worker-2", "worker-2"])).toBe("");
  });
  test("a cron is said in words, or left as it was written", () => {
    expect(["30 2 * * *", "0 7 * * 1-5", "15 9 * * 1", "*/5 * * * *", "0 0 1 * *"].map(cronWords)).toEqual(["02:30", "Weekdays 07:00", "Monday 09:15", "*/5 * * * *", "0 0 1 * *"]);
  });
});

describe("a run", () => {
  test("its clock holds every try, and the next one when it is planned", () => {
    const tries = [{ start: 0, ended: 10_000, retryAt: 60_000 }, { start: 60_000, ended: 70_000, retryAt: 170_000 }];
    const { from, to } = clockOfRun(tries, 100_000);
    expect(from).toBeLessThan(0);
    expect(to).toBeGreaterThan(170_000);
  });
  test("one that runs ends now", () => {
    expect(clockOfRun([{ start: 0, ended: 0, retryAt: 0 }], 90_000).to).toBe(90_000);
  });
  test("what waits is called by its name, when all of it is the same thing", () => {
    const keys = (...all: string[]) => all.map((key) => ({ key }));
    expect(nounOf(keys("order:1", "order:2"))).toBe("orders");
    expect(nounOf(keys("company:1", "company:2"))).toBe("companies");
    expect(nounOf(keys("order:1"))).toBe("order");
    expect(nounOf(keys("order:1", "invoice:2"))).toBe("");
    expect(nounOf(keys("8f1a:1", "8f1a:2"))).toBe("");
    expect(nounOf(keys("order:1", "parcel:2"), "receipts.email")).toBe("e-mails");
    expect(nounOf(keys("order:1", "order:2"), "mailbox.sweep")).toBe("orders");
    expect(nounOf([], "receipts.email")).toBe("");
  });
});

describe("the road of one thing", () => {
  const stages = stagesOf({ steps: [{ kind: "pay", label: "Paid", expectWithin: "5m" }, { kind: "", label: "", parallel: [{ kind: "mail", label: "E-mail" }, { kind: "label", label: "Label", expectWithin: "15m", optional: true }] }, { kind: "ship", label: "Pickup", expectWithin: "1h" }] });
  const did = (first: number, last: number, more: Partial<StepSeen> = {}): StepSeen => ({ first, last, done: true, skipped: false, failed: false, run: "r", code: "", ...more });
  const open = (kind: string, since: number, state: OpenRun["state"] = "waiting") => [kind, { id: `open ${kind}`, kind, since, started: 0, state, code: "" } as OpenRun] as const;
  const road = (seen: [string, StepSeen][], runs: (readonly [string, OpenRun])[] = [], joins = true) => walk({ stages, seen: new Map(seen), open: new Map(runs), now: NOON, joins });
  const began = NOON - HOUR;

  test("a limit is read, and none is none", () => {
    expect([limitOf({ expectWithin: "15m" }), limitOf({ expectWithin: "2d" }), limitOf({}), limitOf({ expectWithin: "soon" })]).toEqual([15 * MINUTE, 48 * HOUR, 0, 0]);
  });
  test("it is through when every step it needs is done, without the one it may skip", () => {
    const one = road([["pay", did(began, began + 1_000)], ["mail", did(began + 1_000, began + 2_000)], ["ship", did(began + 2_000, began + 9_000)]]);
    expect(one).toMatchObject({ began, ended: began + 9_000, at: [] });
    expect(one.passed.map(({ kind }) => kind)).toEqual(["pay", "mail", "ship"]);
  });
  test("it is where a run is in hand, and late past the limit", () => {
    const one = road([["pay", did(began, began + 1_000)], ["mail", did(began + 1_000, began + 2_000)]], [open("label", began + 1_000)]);
    expect(one.ended).toBe(0);
    expect(one.at).toMatchObject([{ kind: "label", state: "waiting", late: true, since: began + 1_000 }]);
  });
  test("one that is planned for later is not late", () => {
    expect(road([["pay", did(began, began + 1_000)]], [open("label", began, "scheduled")]).at[0]).toMatchObject({ late: false, state: "scheduled" });
  });
  test("when nothing came after a step, it waits for the next", () => {
    const one = road([["pay", did(began, began + 1_000)], ["mail", did(began + 1_000, began + 2_000)]]);
    expect(one.at).toEqual([{ kind: "ship", since: began + 2_000, late: false, failed: false, run: "", state: "missing", code: "" }]);
  });
  test("nothing is called missing when two ids of one thing cannot be joined", () => {
    expect(road([["pay", did(began, began + 1_000)]], [], false)).toMatchObject({ at: [], ended: began + 1_000 });
  });
  test("a step that gave up holds it there", () => {
    expect(road([["pay", did(began, began + 1_000, { done: false, failed: true, code: "CARD_DECLINED" })]]).at).toMatchObject([{ kind: "pay", failed: true, state: "failed", code: "CARD_DECLINED" }]);
  });
  test("a step that found nothing to do ends it", () => {
    expect(road([["pay", did(began, began + 1_000, { done: false, skipped: true })]])).toMatchObject({ at: [], ended: began + 1_000 });
  });
  test("what was done before it started over is another round", () => {
    const one = road([["pay", did(began, began + 1_000)], ["mail", did(began - 24 * HOUR, began - 23 * HOUR)]]);
    expect(one.began).toBe(began);
    expect(one.at).toMatchObject([{ kind: "mail", state: "missing" }]);
  });
  test("how many there were at each moment", () => {
    const levels = new Levels({ start: 0, step: 10, count: 5 });
    for (const [from, to] of [[0, 25], [11, Infinity], [-50, -10]] as const) levels.add({ from, to });
    expect(levels.values).toEqual([1, 1, 2, 1, 1]);
  });
  test("its number is not said twice", () => {
    const process = { keyPrefix: "order:", subject: "order" };
    expect([shortKey(process, "order:order_7781"), shortKey(process, "order:7781"), shortKey({ subject: "order" }, "ship_7781")]).toEqual(["7781", "7781", "ship_7781"]);
  });
});

test("how often a job runs: the shortest of its next gaps, over a weekend and over a month", () => {
  const friday = Date.UTC(2026, 11, 25, 12);
  const on = (cron: string) => gapOf({ every: 0, at: "", timezone: "UTC", cron }, friday) / HOUR;
  expect([gapOf({ every: 5 * 60_000, at: "", timezone: "UTC" }, friday) / HOUR, on("0 7 * * 1-5"), on("0 5 * * 0"), on("0 */6 * * *")]).toEqual([1 / 12, 24, 168, 6]);
  // The night that has 25 hours, in October.
  expect(gapOf({ every: 0, at: "03:00", timezone: "Europe/Paris" }, Date.UTC(2026, 9, 24)) / HOUR).toBe(24);
});

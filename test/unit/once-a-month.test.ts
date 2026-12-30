import { expect, test } from "bun:test";
import { defineJob } from "../../sdk/index.ts";
import { check } from "../../server/contract/check.ts";
import { appliedPlans } from "../../server/api/schedules.ts";
import { plannedOf } from "../../server/answers/on-time.ts";
import { clockOf, lastTimeAt, minutesLate, nextAfter } from "../../server/definitions/watching.ts";
import { app } from "../support/app.ts";
import { defined } from "../support/defined.ts";

const at = (month: number, day: number, hour = 0, minute = 0) => Date.UTC(2026, month - 1, day, hour, minute);
const fifth = { at: "08:00", monthDay: 5 };
const last = { at: "23:00", monthDay: 31 };

test("the last time it struck, and the next one", () => {
  expect(lastTimeAt(fifth, at(6, 5, 7, 59))).toBe(at(5, 5, 8));
  expect(lastTimeAt(fifth, at(6, 5, 8))).toBe(at(6, 5, 8));
  expect(lastTimeAt(fifth, at(7, 4))).toBe(at(6, 5, 8));
  expect(nextAfter(fifth, at(6, 5, 8))).toBe(at(7, 5, 8));
  expect(nextAfter(fifth, at(6, 5, 7, 59) + 30_000)).toBe(at(7, 5, 8));
});

test("the 31st is the last day of a shorter month", () => {
  expect(lastTimeAt(last, at(3, 15))).toBe(at(2, 28, 23));
  expect(nextAfter(last, at(2, 28, 23))).toBe(at(3, 31, 23));
  expect(nextAfter(last, at(3, 31, 23))).toBe(at(4, 30, 23));
  expect(nextAfter({ ...last, monthDay: 30 }, at(1, 30, 23))).toBe(at(2, 28, 23));
});

test("the day is that of its own timezone", () => {
  // In Auckland the 1st begins while it is still the 31st in UTC.
  expect(lastTimeAt({ at: "03:00", timezone: "Pacific/Auckland", monthDay: 1 }, at(6, 10))).toBe(at(5, 31, 15));
});

test("it is late from the hour it did not come, and not in the weeks between", () => {
  expect(minutesLate(fifth, at(5, 5, 8, 1), at(6, 4))).toBe(0);
  expect(minutesLate(fifth, at(5, 5, 8, 1), at(6, 5, 8, 30))).toBe(30);
  expect(minutesLate(fifth, at(6, 5, 8, 2), at(6, 5, 8, 30))).toBe(0);
});

test("what an alert expects and what the schedules draw are the same times", () => {
  const [plan] = appliedPlans({ signals: {}, schedules: { bills: { runs: { from: "tasks", where: [{ kind: "bills.send" }] }, clock: last, late: "10m" } } });
  expect(plan).toMatchObject({ kind: "bills.send", words: "Day 31, 23:00", at: "" });
  const drawn = plannedOf(plan!.plan, at(1, 1), at(12, 1), 20);
  const expected = [at(1, 31, 23)];
  while (expected.length < drawn.length) expected.push(nextAfter(last, expected.at(-1)!));
  expect(drawn).toHaveLength(11);
  expect(drawn).toEqual(expected);
  expect(clockOf(last)).toBe("at 23:00 on day 31 of the month");
});

test("a job says it in code, and days of the week beside it are refused", () => {
  const { app: said } = defined(() => void defineJob("bills.send", { at: "08:00", timezone: "Europe/Lisbon", monthDay: 5 }));
  expect(said.jobs["bills.send"]!.clock).toEqual({ at: "08:00", timezone: "Europe/Lisbon", monthDay: 5 });
  const refused = (clock: object) => { const checked = check.app(app({ jobs: { "bills.send": { clock } } as never })); return checked.ok ? "" : checked.problems.map(({ at: place, says }) => `${place}: ${says}`).join("\n"); };
  expect(refused(fifth)).toBe("");
  expect(refused({ ...fifth, on: ["mon"] })).toContain("not both");
  expect(refused({ ...fifth, monthDay: 32 })).toContain("monthDay");
});

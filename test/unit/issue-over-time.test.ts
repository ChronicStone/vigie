import { expect, test } from "bun:test";
import { barOf, barsOf } from "../../web/src/issues/over-time.tsx";

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
const midnight = new Date(2026, 11, 20).getTime();

test("what a bar covers follows the period", () => {
  expect([15 * MINUTE, HOUR, 6 * HOUR, DAY, 7 * DAY, 30 * DAY].map((period) => barOf(period).per)).toEqual(["minute", "5 min", "10 min", "hour", "day", "day"]);
});

test("a day is a day of who reads it, and no error is lost", () => {
  const hours = [{ t: midnight - HOUR, n: 1 }, { t: midnight, n: 2 }, { t: midnight + 23 * HOUR, n: 4 }, { t: midnight + DAY, n: 8 }];
  const { start, values } = barsOf({ start: 0, step: 1, series: { errors: [] }, hours }, midnight - 5 * HOUR, midnight + 2 * DAY + HOUR, DAY);
  expect(new Date(start).getHours()).toBe(0);
  expect(values).toEqual([1, 6, 8, 0]);
});

test("under an hour the steps of the period are put together", () => {
  const { start, values } = barsOf({ start: midnight, step: MINUTE, series: { errors: Array<number>(12).fill(1) }, hours: [] }, midnight, midnight + 11 * MINUTE, 5 * MINUTE);
  expect([start, ...values]).toEqual([midnight, 5, 5, 2]);
});

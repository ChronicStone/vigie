import { expect, test } from "bun:test";
import { pace, paceOf, rate, ratesOf } from "../../web/src/lib/rate.ts";

const DAY = [0, 24 * 3_600_000] as const;

test("a rate is never 0 for something that happened", () => {
  expect([120.4, 4.52, 0.3, 0.07, 0.003, 0].map(rate)).toEqual(["120", "4.5", "0.3", "0.07", "<0.01", "0"]);
});

test("what happens less than once in ten minutes is counted over the period", () => {
  expect(pace("Queries", 4 / 1440, DAY, 10 / 1440)).toEqual({ label: "Queries", value: "4", note: "was 10" });
  expect(pace("Calls", 12, DAY, 8)).toEqual({ label: "Calls a minute", value: "12", note: "was 8" });
  expect(pace("Calls", 0, DAY).note).toBeUndefined();
});

test("the unit stands after the figure where it has room, and not after a count of the period", () => {
  expect(paceOf("Calls", 6.2, DAY, 0.4)).toEqual({ label: "Calls", value: "6.2", unit: "/min", note: "was 0.4" });
  expect(paceOf("Calls", 4 / 1440, DAY)).toEqual({ label: "Calls", value: "4", unit: undefined, note: undefined });
});

test("a step that is partly in the period is a rate of that part only", () => {
  const HALF_HOUR = 1_800_000;
  // It opens ten minutes before its second step, and ends six minutes into its last one.
  const period = [HALF_HOUR - 600_000, 3 * HALF_HOUR + 360_000] as const;
  expect(ratesOf({ start: 0, step: HALF_HOUR, values: [20, 60, 90, 12] }, period)).toEqual([2, 2, 3, 2]);
});

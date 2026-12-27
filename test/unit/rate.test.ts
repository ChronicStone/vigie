import { expect, test } from "bun:test";
import { pace, rate } from "../../web/src/lib/rate.ts";

const DAY = [0, 24 * 3_600_000] as const;

test("a rate is never 0 for something that happened", () => {
  expect([120.4, 4.52, 0.3, 0.07, 0.003, 0].map(rate)).toEqual(["120", "4.5", "0.3", "0.07", "<0.01", "0"]);
});

test("what happens less than once in ten minutes is counted over the period", () => {
  expect(pace("Queries", 4 / 1440, DAY, 10 / 1440)).toEqual({ label: "Queries", value: "4", note: "was 10" });
  expect(pace("Calls", 12, DAY, 8)).toEqual({ label: "Calls a minute", value: "12", note: "was 8" });
  expect(pace("Calls", 0, DAY).note).toBeUndefined();
});

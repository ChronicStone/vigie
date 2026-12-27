import { expect, test } from "bun:test";
import { measuresAfter } from "../../server/seed.ts";

test("no minute goes without a measure between the history of the demo and its live traffic", () => {
  // What the store held: the last minute of the history, and the first live measure 97 s after it.
  const [last, now] = [Date.UTC(2026, 11, 25, 4, 57, 40), Date.UTC(2026, 11, 25, 4, 59, 17)];
  const times = [last, ...measuresAfter(last, now)];
  expect(new Set(times.map((t) => Math.floor(t / 60_000))).size).toBe(3);
  expect(now - times.at(-1)!).toBeLessThan(15_000);
  expect(measuresAfter(times.at(-1)!, now)).toEqual([]);
});

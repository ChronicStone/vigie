import { expect, test } from "bun:test";
import { visitsOf, worstFirst } from "../../server/answers/visits.ts";

const MINUTE = 60_000;
const clock = { start: 0, step: 2 * MINUTE };

test("someone who asks again within ten minutes is still there", () => {
  expect(visitsOf([10, 3, 4, 8], clock, 21 * MINUTE)).toEqual([[6 * MINUTE, 21 * MINUTE]]);
  expect(visitsOf([3, 9], clock, 20 * MINUTE)).toEqual([[6 * MINUTE, 8 * MINUTE], [18 * MINUTE, 20 * MINUTE]]);
});

test("a visit ends at the last thing they asked, and never before it began", () => {
  expect(visitsOf([5], clock, 10.5 * MINUTE)).toEqual([[10 * MINUTE, 10.5 * MINUTE]]);
  expect(visitsOf([5], clock, 0)).toEqual([[10 * MINUTE, 10 * MINUTE + 1]]);
  expect(visitsOf([], clock, 0)).toEqual([]);
});

test("the longest wait comes first, then the last thing that went wrong", () => {
  const [failed, failedLater, waits, waitsLonger] = [{ at: 5, waits: false }, { at: 9, waits: false }, { at: 7, waits: true }, { at: 2, waits: true }];
  expect([failed, waits, failedLater, waitsLonger].toSorted(worstFirst)).toEqual([waitsLonger, waits, failedLater, failed]);
});

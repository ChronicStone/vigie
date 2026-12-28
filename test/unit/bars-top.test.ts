import { expect, test } from "bun:test";
import { averaged, roundTimes, topOf } from "../../web/src/lib/bars.ts";

test("a scale ends where the rest can be read when one moment stands far over it", () => {
  const most = Array.from({ length: 20 }, (_, i) => 200 + i);
  expect(topOf([...most, 5000])).toBe(800);
  expect(topOf([...most, null, null, 5000])).toBe(800);
  expect(topOf([...most, 600])).toBeUndefined();
  // Half of them that high is what it does, not a moment.
  expect(topOf([...most, ...most.map((n) => n * 20)])).toBeUndefined();
  expect(topOf([])).toBeUndefined();
  expect(topOf([null, 0, 0])).toBeUndefined();
});

test("short steps go in round lengths of time that begin on the round hour, and a busy step counts more", () => {
  const at = Date.UTC(2026, 11, 28, 16, 2);
  const one = averaged({ start: at, step: 60_000, values: Array.from({ length: 60 }, (_, i) => (i === 3 ? 10 : i > 7 && i < 18 ? null : 2)), many: Array.from({ length: 60 }, (_, i) => (i === 3 ? 6 : 1)) });
  expect([one.start, one.step, one.values.length]).toEqual([Date.UTC(2026, 11, 28, 16, 0), 5 * 60_000, 13]);
  // 16:05 has the ten that counts six times and four twos.
  expect(one.values.slice(0, 5)).toEqual([2, 6.8, null, null, 2]);
  // Few enough as they are.
  expect(averaged({ start: at, step: 420_000, values: [1, null], many: [1, 0] })).toEqual({ start: at, step: 420_000, values: [1, null] });
});

test("a scale of time says its unit once, and cuts hours on the clock", () => {
  const says = (whole: number) => roundTimes(whole).map(({ says }) => says);
  expect(says(485)).toEqual(["0", "100 ms", "200", "300", "400"]);
  expect(says(1_180)).toEqual(["0", "0.5 s", "1"]);
  expect(says(83 * 60_000)).toEqual(["0", "30 min", "1 h"]);
  expect(says(9 * 86_400_000).length).toBeLessThanOrEqual(6);
  expect(says(0)).toEqual(["0"]);
});

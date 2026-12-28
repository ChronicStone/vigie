import { expect, test } from "bun:test";
import { tensOf, ticksUnder } from "@web/kit/chart/scale.ts";

test("an axis by tens holds everything between its ends, on numbers a person reads", () => {
  expect(tensOf(19, 11_398)).toEqual({ low: 10, top: 30_000, ticks: [10, 100, 1000, 10_000] });
  expect(tensOf(40, 240)).toEqual({ low: 30, top: 300, ticks: [30, 100, 300] });
  expect(tensOf(0.02, 3)).toMatchObject({ low: 0.01, top: 3, ticks: [0.01, 0.03, 0.1, 0.3, 1, 3].filter((each) => String(each).endsWith("1")) });
  for (const [low, high] of [[1, 1], [5, 5], [0.0001, 9e9], [100, 100]] as const) {
    const axis = tensOf(low, high);
    expect(axis.top).toBeGreaterThanOrEqual(high);
    expect(axis.low).toBeLessThanOrEqual(Math.max(low, high / 1e6));
    expect(axis.top).toBeGreaterThan(axis.low);
  }
});

test("a low chart has two marks to read under its highest, and none over it", () => {
  expect(ticksUnder(25, true)).toEqual([0, 10, 20]);
  expect(ticksUnder(82, true)).toEqual([0, 40, 80]);
  expect(ticksUnder(5, true)).toEqual([0, 2, 4]);
  expect(ticksUnder(1, true)).toEqual([0, 1]);
  expect(ticksUnder(0.5)).toEqual([0, 0.25, 0.5]);
  for (const top of [2, 3, 7, 9, 11, 99, 100, 1234, 98_765]) {
    const [, step, last] = ticksUnder(top, true);
    expect(last!).toBeLessThanOrEqual(top);
    expect(last!).toBeGreaterThan(top / 2);
    expect(Number.isInteger(step)).toBe(true);
  }
});

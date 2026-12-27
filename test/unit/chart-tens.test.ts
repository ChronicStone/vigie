import { expect, test } from "bun:test";
import { tensOf } from "@web/kit/chart/scale.ts";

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

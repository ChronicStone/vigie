import { describe, expect, test } from "bun:test";
import { scaleOf } from "../../web/src/kit/chart/target.tsx";

describe("the scale of a value against its goal", () => {
  test("both are inside of it, and no line stands on the goal", () => {
    const { low, high, ticks } = scaleOf([0, 14, 50, 5], false, 100);
    expect(low).toBe(0);
    expect(high).toBeGreaterThan(50);
    expect(ticks).toEqual([20, 40, 60].filter((one) => one <= high));
    expect(scaleOf([99, 99.9, 99.5], false, 100).ticks).not.toContain(99.5);
  });
  test("a share never goes over all of it, and a count never under none", () => {
    expect(scaleOf([99.2, 100, 99.9], false, 100).high).toBe(100);
    expect(scaleOf([1, 400, 20], false).low).toBe(0);
  });
  test("lengths go by minutes and hours", () => expect(scaleOf([0, 2400, 300], true).ticks).toEqual([900, 1800, 2700]));
  test("one value on its goal has a scale too", () => expect(scaleOf([5, 5], false).high).toBeGreaterThan(5));
});

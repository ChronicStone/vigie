import { expect, test } from "bun:test";
import { usual } from "../../web/src/kit/chart/buckets.ts";

const all = (values: readonly (number | null)[]) => usual(values, [0, values.length - 1]);
test("one peak of another day is no scale for this one", () => {
  expect(all([...Array(30).fill(12), 410, ...Array(29).fill(14)])).toBe(14);
});
test("a day that was higher all along is still seen whole", () => {
  expect(all(Array.from({ length: 60 }, (_, i) => 300 + (i % 2)))).toBe(301);
});
test("steps that were not heard count for nothing, and only those on screen do", () => {
  expect(all([null, null])).toBe(0);
  expect(all([null, 8, null])).toBe(8);
  expect(usual([900, 5, 5, 900], [1, 2])).toBe(5);
});

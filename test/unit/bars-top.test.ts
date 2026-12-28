import { expect, test } from "bun:test";
import { topOf } from "../../web/src/lib/bars.ts";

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

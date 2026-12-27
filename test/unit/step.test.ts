import { expect, test } from "bun:test";
import { thin } from "@web/kit/step.ts";

test("a curve with more steps than can be told apart keeps its shape and its holes", () => {
  expect(thin([1, 3, null, null, 5, null], 3)).toEqual([2, null, 5]);
  const few = [1, null, 2];
  expect(thin(few, 3)).toBe(few);
});

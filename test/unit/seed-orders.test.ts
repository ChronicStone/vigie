import { expect, test } from "bun:test";
import { firstOrder } from "../../server/seed.ts";

test("the orders of a demo have numbers, however short it is", () => {
  expect(firstOrder(400)).toBe(7301);
  // Shorter than the trouble it tells: nothing came before.
  expect(firstOrder(-12)).toBe(7781);
  expect(firstOrder(1e6)).toBe(1000);
});

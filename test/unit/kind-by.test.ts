import { expect, test } from "bun:test";
import { kindBy } from "../../server/lib/kind-by.ts";

test("a fact the project says nothing of is what all its values are", () => {
  expect(kindBy([3, 1])).toBe("number");
  expect(kindBy([true, false])).toBe("flag");
  expect(kindBy(["2026-12-28T18:22:20.000Z"])).toBe("time");
});
test("words, a mix and none have no kind", () => {
  expect([kindBy(["Paid"]), kindBy([3, "3"]), kindBy([])]).toEqual([undefined, undefined, undefined]);
});

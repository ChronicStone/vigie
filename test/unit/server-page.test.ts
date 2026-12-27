import { expect, test } from "bun:test";
import { fullIn } from "../../server/api/server-page.ts";

const NOW = Date.now();
const MINUTE = 60_000;
const waits = (bytes: number, minutes: number) => ({ table: "logs" as const, rows: 1, bytes, most: 1_000, since: NOW - minutes * MINUTE });

test("the place on disk is full when the first kind has none left, at the pace it took", () => {
  expect(fullIn([waits(100, 10), waits(500, 10)], NOW)).toBe(10 * MINUTE);
  expect(fullIn([waits(1_000, 10)], NOW)).toBe(0);
});
test("less than a minute says nothing of a pace", () => {
  expect(fullIn([waits(900, 0.5)], NOW)).toBeNull();
  expect(fullIn([], NOW)).toBeNull();
});

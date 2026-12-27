import { expect, test } from "bun:test";
import { beginning, RANGES } from "@web/lib/scope.ts";

const [MINUTE, HOUR] = [60_000, 3_600_000];
const NOW = 500_000 * HOUR;

test("a page of a new application opens on the time since its first event, and on five minutes at least", () => {
  expect(beginning(NOW, HOUR, NOW - 20 * MINUTE - 10_000)).toBe(NOW - 21 * MINUTE);
  expect(beginning(NOW, HOUR, NOW - 30_000)).toBe(NOW - 5 * MINUTE);
  expect(beginning(NOW, RANGES["24h"], NOW - 2 * HOUR)).toBe(NOW - 2 * HOUR);
});

test("once it has lived the period, or when nothing came, the period is whole", () => {
  expect(beginning(NOW, HOUR, NOW - 2 * HOUR)).toBe(NOW - HOUR);
  expect(beginning(NOW, HOUR, null)).toBe(NOW - HOUR);
  expect(beginning(NOW, HOUR, undefined)).toBe(NOW - HOUR);
});

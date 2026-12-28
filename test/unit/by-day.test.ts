import { expect, test } from "bun:test";
import { byDay, dayStart } from "../../server/lib/by-day.ts";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 28, 20);

test("a week is counted in seven times 24 hours, and nothing older", () => {
  expect(byDay([NOW, NOW - 23 * HOUR, NOW - 25 * HOUR, NOW - 167 * HOUR, NOW - 169 * HOUR], NOW)).toEqual([1, 0, 0, 0, 0, 1, 2]);
});

test.each([
  ["a plain day", Date.UTC(2026, 11, 28, 20, 5, 6, 789), Date.UTC(2026, 11, 27, 23)],
  ["just after midnight", Date.UTC(2026, 11, 27, 23, 0, 0, 1), Date.UTC(2026, 11, 27, 23)],
  ["after the clocks went forward", Date.UTC(2026, 2, 29, 12), Date.UTC(2026, 2, 28, 23)],
  ["after the clocks went back", Date.UTC(2026, 9, 25, 12), Date.UTC(2026, 9, 24, 22)],
])("the day of someone in Paris starts at their midnight: %s", (_, at, start) => {
  expect(new Date(dayStart(at, "Europe/Paris"))).toEqual(new Date(start));
});

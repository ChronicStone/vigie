import { expect, test } from "bun:test";
import { byDay, fullAt } from "../../server/api/data-page.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-26T12:00:00Z");
const kept = { traces: 30, logs: 30, metrics: 30, summaries: 90 } as Parameters<typeof fullAt>[3];
const days = (n: number, bytes: number) => Array.from({ length: n }, (_, i) => ({ table: "logs" as const, day: new Date(NOW - (i + 1) * DAY).toISOString().slice(0, 10), bytes }));
const inDays = (at: number | null) => at && (at - NOW) / DAY;

test("a disk is full once the days ahead have brought what is left of it", () => {
  expect(inDays(fullAt(days(10, 100), 900, NOW, kept))).toBeCloseTo(9);
  expect(inDays(fullAt(days(10, 100), 950, NOW, kept))).toBeCloseTo(9.5);
});

test("a day that goes makes room for the one that comes", () => {
  // Thirty days are held already: each new day takes the place of the oldest.
  expect(fullAt(days(30, 100), 250, NOW, kept)).toBeNull();
  // Ten are, so twenty more come before one goes.
  expect(fullAt(days(10, 100), 2_100, NOW, kept)).toBeNull();
});

test("today says nothing of the pace, and nothing at all says never", () => {
  const today = { table: "logs" as const, day: "2026-12-26", bytes: 5 };
  expect(inDays(fullAt([...days(10, 100), today], 900, NOW, kept))).toBeCloseTo(9);
  expect(fullAt([], 900, NOW, kept)).toBeNull();
  expect(fullAt([], 0, NOW, kept)).toBe(NOW);
});

test("what each day brought is drawn from the first day there is, a kind at a time", () => {
  const { start, step, kinds } = byDay([...days(2, 100), { table: "flow_days", day: "2026-12-25", bytes: 7 }, { table: "spans", day: "2026-12-26", bytes: 5 }], NOW);
  expect([new Date(start).toISOString().slice(0, 10), step]).toEqual(["2026-12-24", DAY]);
  expect(kinds).toEqual({ traces: [0, 0, 5], logs: [100, 107, 0], metrics: [0, 0, 0], summaries: [0, 0, 0] });
  // A day of a year ago would make the others a hair.
  expect(byDay([...days(2, 100), { table: "req_1m", day: "2025-12-26", bytes: 9 }], NOW).kinds.logs).toHaveLength(60);
  expect(byDay([], NOW).kinds.logs).toEqual([0]);
});

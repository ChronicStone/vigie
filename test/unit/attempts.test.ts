import { expect, test } from "bun:test";
import { placed } from "../../web/src/lib/attempts.ts";

const HOUR = 3_600_000;
const noon = new Date(2026, 10, 26, 12, 1).getTime();
const every = (hours: number, many: number, shaken = 0) => Array.from({ length: many }, (_, i) => ({ at: noon + i * hours * HOUR + ((i * 7) % 5) * shaken * 60_000 }));

test("a run tried again every six hours has a row for each hour and a column for each day", () => {
  const tries = every(6, 126, 2);
  const { rows, heads } = placed(tries);
  expect(rows.map(({ label }) => label)).toEqual(["00:00", "06:00", "12:00", "18:00"]);
  // It began at noon: the first morning is a hole.
  expect([rows[0]!.cells[0], rows[2]!.cells[0]]).toEqual([null, tries[0]!]);
  expect(rows.flatMap(({ cells }) => cells).filter(Boolean)).toHaveLength(126);
  expect(heads.map(({ at }) => at)).toEqual([0, 7, 14, 21, 28]);
});

test("one that was missed leaves its hole", () => {
  const tries = every(6, 40).filter((_, i) => i !== 9);
  expect(placed(tries).rows.map(({ cells }) => cells.filter(Boolean).length).toSorted((a, b) => a - b)).toEqual([9, 10, 10, 10]);
});

test("those that come later and later follow one another", () => {
  let at = noon;
  const tries = Array.from({ length: 12 }, (_, i) => ({ at: (at += 2 ** i * 1000) }));
  const { rows } = placed(tries);
  expect(rows).toEqual([{ label: "", cells: tries }]);
});

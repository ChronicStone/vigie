import { expect, test } from "bun:test";
import { linedOn } from "../../server/api/routes.ts";

const TIMES = [0, 60, 120];
const on = linedOn(TIMES, 150);
const took = (row: { took: number | null }) => row.took;

test("the step that still fills has no time of its own, as it would read as a fall", () => {
  expect(on([{ t: 60, took: 5 }, { t: 120, took: 1 }], took, null)).toEqual([null, 5, null]);
});

test("what began in the step that still fills is said: nothing before it could fall", () => {
  expect(on([{ t: 120, took: 1 }], took, null)).toEqual([null, null, 1]);
  // The store tells of the steps where it did not run too.
  expect(on([{ t: 0, took: null }, { t: 60, took: null }, { t: 120, took: 1 }], took, null)).toEqual([null, null, 1]);
});

test("a count is said of every step", () => {
  expect(on([{ t: 60, took: 5 }, { t: 120, took: 1 }], ({ took: n }) => n ?? 0, 0)).toEqual([0, 5, 1]);
  expect(on([], took, null)).toEqual([null, null, null]);
});

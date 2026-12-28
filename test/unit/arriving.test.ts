import { expect, test } from "bun:test";
import { arrive, type Arrived, LIT } from "../../web/src/kit/arriving.ts";

const id = (row: string) => row;
const HERE = { id, of: "q", isBefore: false, live: true, isReading: false };
type Said = Partial<Parameters<typeof arrive<string>>[1]>;
/** One answer after the other, a second apart. */
const after = (...answers: Said[]) => answers.reduce<Arrived<string> | null>((last, said, i) => arrive(last, { ...HERE, rows: undefined, ...said }, i * 1000), null)!;
const lit = ({ fresh }: Arrived<string>) => [...fresh.keys()];

test("what arrives lights, and those that come together light together", () => {
  const last = after({ rows: ["b", "a"] }, { rows: ["d", "c", "b", "a"] });
  expect(lit(last)).toEqual(["d", "c"]);
  expect(new Set(last.fresh.values())).toEqual(new Set([1000]));
});

test("a line that is late lights where its time puts it", () => {
  expect(lit(after({ rows: ["c", "a"] }, { rows: ["c", "b", "a"] }))).toEqual(["b"]);
});

test("the first into an empty list lights too", () => {
  expect(lit(after({ rows: [] }, { rows: ["a"] }))).toEqual(["a"]);
});

test("nothing lights on the first answer, on another question, on older rows, or where nothing follows", () => {
  expect(lit(after({ rows: ["a"] }))).toEqual([]);
  // The rows of before stand until those of the new question come.
  expect(lit(after({ rows: ["b", "a"] }, { of: "other", rows: ["b", "a"], isBefore: true }, { of: "other", rows: ["d", "a"] }))).toEqual([]);
  expect(lit(after({ rows: ["c", "b"] }, { rows: ["c", "b", "a"] }))).toEqual([]);
  expect(lit(after({ rows: ["a"] }, { rows: ["b", "a"], live: false }))).toEqual([]);
});

test("a row that was seen, left and is back does not light again", () => {
  expect(lit(after({ rows: ["b", "a"] }, { rows: ["a"] }, { rows: ["b", "a"] }))).toEqual([]);
});

test("while somebody reads they wait and nothing moves, then all of them light at once", () => {
  const reading = after({ rows: ["b", "a"] }, { rows: ["c", "b", "a"], isReading: true }, { rows: ["d", "c", "b", "a", "0"], isReading: true });
  expect([reading.rows, reading.waits.size, lit(reading)]).toEqual([["b", "a", "0"], 2, []]);
  const back = arrive(reading, { ...HERE, rows: ["d", "c", "b", "a", "0"] }, 9000);
  expect([back.rows, back.waits.size, lit(back)]).toEqual([["d", "c", "b", "a", "0"], 0, ["c", "d"]]);
  expect(back.fresh.get("c")).toBe(9000);
});

test("what waits still waits once Live is off", () => {
  const off = after({ rows: ["a"] }, { rows: ["b", "a"], isReading: true }, { rows: ["b", "a"], isReading: true, live: false });
  expect([off.rows, off.waits.size]).toEqual([["a"], 1]);
});

test("a light that is out is forgotten", () => {
  const lights = after({ rows: ["a"] }, { rows: ["b", "a"] });
  expect(lit(arrive(lights, { ...HERE, rows: ["c", "b", "a"] }, 1000 + LIT))).toEqual(["c"]);
  expect(lit(arrive(lights, { ...HERE, rows: ["c", "b", "a"] }, 1400))).toEqual(["b", "c"]);
});

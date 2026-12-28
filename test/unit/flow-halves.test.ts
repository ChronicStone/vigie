import { expect, test } from "bun:test";
import { halvesOf } from "../../web/src/routes/_app.flows.index.tsx";

const flows = (...steps: number[]) => steps.map((n) => ({ steps: Array.from({ length: n }, String) }));
test.each([
  ["a long one has the page, and its names", flows(5, 2, 1, 1), [false, true, true, false]],
  ["short ones stand two by two", flows(3, 2, 1, 3), [true, true, true, true]],
  ["one between two long ones is alone", flows(4, 2, 6), [false, false, false]],
  ["none", [], []],
])("%s", (_, places, halves) => void expect(halvesOf(places)).toEqual(halves));

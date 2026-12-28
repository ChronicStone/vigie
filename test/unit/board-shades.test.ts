import { expect, test } from "bun:test";
import type { Tone } from "../../web/src/kit/chart/chart.tsx";
import { wholeOf } from "../../web/src/question/figures.ts";
import { shadesOf } from "../../web/src/question/inks.tsx";

test("a name keeps its shade from chart to chart, whatever its rank", () => {
  const kept = new Map<string, Tone>();
  const [api, first, second] = shadesOf(["api", "worker-1", "worker-2"], kept);
  expect(shadesOf(["worker-2", "api", "worker-1"], kept)).toEqual([second!, api!, first!]);
});

test("two lines of one chart never share a shade, while there are shades", () => {
  const kept = new Map<string, Tone>();
  shadesOf(["a", "b"], kept);
  shadesOf(["c", "d"], kept);
  expect(new Set(shadesOf(["a", "b", "c", "d"], kept)).size).toBe(4);
  expect(new Set(shadesOf(Array.from({ length: 8 }, (_, i) => `line ${i}`), new Map())).size).toBe(8);
  expect(shadesOf(Array.from({ length: 12 }, (_, i) => `line ${i}`), new Map())).toHaveLength(12);
});

test("a shade the chart uses for its total is not given to a part", () => {
  const kept = new Map<string, Tone>([["shop", 1]]);
  expect(shadesOf(["shop", "back office"], kept, 1)).not.toContain(1);
});

test("a share is drawn against the whole, and what passes the whole is not cut at it", () => {
  const top = (highest: number, unit = "%") => wholeOf({ kind: "number", unit }, highest);
  expect([top(99.5), top(100), top(8), top(1500), top(99.5, "ms")]).toEqual([100, 100, undefined, undefined, undefined]);
});

test("a line comes back in the shade it had last time, also when the ranks changed since", () => {
  const last = [{ label: "gpt", tone: 1 }, { label: "claude", tone: 2 }] as const;
  expect(shadesOf(["claude", "gpt", "bge"], new Map(), undefined, last)).toEqual([2, 1, 3]);
  expect(shadesOf(["gpt", "claude"], new Map(), 1, last)).toEqual([3, 2]);
});

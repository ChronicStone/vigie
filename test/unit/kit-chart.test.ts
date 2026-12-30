import { describe, expect, test } from "bun:test";
import { bucketAt, bucketize, highest, touching, untilOver } from "@web/kit/chart/buckets.ts";
import { compact, moment } from "@web/kit/chart/format.ts";
import { placeLabels } from "@web/kit/chart/labels.ts";
import { inOneUnit, layOut, peakOf, stacked } from "@web/kit/chart/marks.tsx";
import { runs, stepped, under } from "@web/kit/chart/path.ts";
import { bucketSize, cleanTop, DAY, timeTicks } from "@web/kit/chart/scale.ts";
import { length } from "@web/lib/say.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOON = Date.UTC(2026, 11, 24, 12);

test("what is drawn begins after the numbers of the scale and runs to the edge of the block, and most charts begin at one place", () => {
  const drawn = (room: number, axes = true) => layOut({ size: { width: 400, height: 200, font: "14px sans-serif", edge: 20 }, frame: { view: [0, HOUR], from: [0, HOUR], to: [0, HOUR], done: 1 }, axes, names: false, room, whole: false, events: [], formatTick: String, highest: [12, 12] });
  expect([drawn(28).x(0), drawn(28).x(HOUR)]).toEqual([20 + 32 + 8, 400]);
  expect([drawn(51).x(0), drawn(51).x(HOUR)]).toEqual([20 + 51 + 8, 400]);
  expect([drawn(51, false).x(0), drawn(51, false).x(HOUR)]).toEqual([0, 400]);
});

test("two marks of an axis never say the same", () => {
  const said = (highest: number, formatTick: (value: number) => string) => layOut({ size: { width: 400, height: 200, font: "14px sans-serif", edge: 20 }, frame: { view: [0, HOUR], from: [0, HOUR], to: [0, HOUR], done: 1 }, axes: true, names: false, room: 28, whole: false, events: [], formatTick, highest: [highest, highest] }).ticks.map(({ label }) => label);
  expect(said(0.9, (value) => `${Math.round(value)} s`)).toEqual(["0", null, "0.5", null, "1 s"]);
  // Half of so little is said as nothing too: it is not written twice.
  expect(said(0.7, (value) => `${Math.floor(value)} s`)).toEqual(["0", null, null, null, "0"]);
  expect(said(12, String)).toEqual(["0", null, "7.5", null, "15"]);
});

test("the numbers of a scale are of one unit, that its top alone says", () => {
  const said = (top: number, format: (value: number) => string) => [top, top / 2].map(inOneUnit(top, format));
  expect(said(6_000, length)).toEqual(["6 s", "3"]);
  expect(said(1_600, length)).toEqual(["1.6 s", "0.8"]);
  expect(said(400, length)).toEqual(["400 ms", "200"]);
  expect(said(120_000, length)).toEqual(["2 min", "1"]);
  // Two units, none that stands apart, and a top that was rounded are said as they are.
  expect(said(90_000, length)).toEqual(["1 min 30 s", length(45_000)]);
  expect(said(40, (value) => `${value}%`)).toEqual(["40%", "20%"]);
  expect(said(1.2, length)).toEqual(["1 ms", length(0.6)]);
});

test("a chart is as high as all it draws", () => {
  const top = (highest: number) => layOut({ size: { width: 400, height: 200, font: "14px sans-serif", edge: 20 }, frame: { view: [0, HOUR], from: [0, HOUR], to: [0, HOUR], done: 1 }, axes: true, names: false, room: 28, whole: false, events: [], formatTick: length, highest: [highest, highest] });
  // One request of five seconds over a day of 300 ms.
  expect(top(5_050).y(5_050)).toBeGreaterThanOrEqual(top(5_050).plotTop);
  expect(top(5_050).ticks.map(({ label }) => label)).toEqual(["0", null, "3", null, "6 s"]);
});

test("the parts of a bar make its height together, what waits is a line over them, and one that is hidden leaves the scale", () => {
  const series = [{ level: true }, {}, {}];
  expect(stacked([[null, 13], [2, null], [3, 4]], series)).toEqual([[null, 13], [5, 4]]);
  expect(stacked([[], [], [3, 4]], series)).toEqual([[], [3, 4]]);
});

describe("the top of the axis", () => {
  test("is a clean number that leaves room above the peak", () => {
    expect(cleanTop(1240)).toBe(1500);
    expect(cleanTop(810)).toBe(1000);
    expect(cleanTop(0.0042)).toBe(0.006);
    for (const peak of [0.3, 1, 7, 14, 99, 100, 101, 5230, 987_654]) {
      const top = cleanTop(peak);
      expect(top).toBeGreaterThan(peak);
      expect(top).toBeLessThan(peak * 1.7);
    }
  });

  test("halves into whole numbers for what cannot be cut", () => {
    expect(cleanTop(14)).toBe(15);
    expect(cleanTop(14, true)).toBe(16);
    expect(cleanTop(1, true)).toBe(2);
    for (let orders = 0; orders < 3000; orders++) {
      const top = cleanTop(orders, true);
      expect(top % 2).toBe(0);
      expect(top).toBeGreaterThan(orders);
    }
  });

  test("exists when nothing happened", () => {
    expect(cleanTop(0)).toBe(1);
    expect(cleanTop(0, true)).toBe(2);
  });
});

describe("hours under the chart", () => {
  test("are round, inside the period, and never more than asked", () => {
    const { step, ticks } = timeTicks([NOON - 6 * HOUR - 17 * MINUTE, NOON - 17 * MINUTE], 6, 0);
    expect(step).toBe(HOUR);
    expect(ticks).toEqual([6, 7, 8, 9, 10, 11].map((hour) => Date.UTC(2026, 11, 24, hour)));
  });

  test("are round on the reader's clock, even 5 h 30 away", () => {
    const offset = 5.5 * HOUR;
    const { step, ticks } = timeTicks([NOON - DAY, NOON], 8, offset);
    expect(step).toBe(3 * HOUR);
    expect(ticks.every((at) => (at + offset) % step === 0)).toBe(true);
  });

  test("become whole days on a long period", () => {
    const { step, ticks } = timeTicks([NOON - 400 * DAY, NOON], 5, 0);
    expect(step % DAY).toBe(0);
    expect(ticks.length).toBeLessThanOrEqual(5);
    // From the first day that is seen, so that the axis says where it begins.
    expect(ticks[0]).toBe(Date.UTC(2026, 11, 25) - 400 * DAY);
  });
});

describe("the time one mark covers", () => {
  test("is the data's own step when there is room for it", () => expect(bucketSize(MINUTE, 40_000)).toBe(MINUTE));

  test("is a round length that holds whole points", () => {
    expect(bucketSize(MINUTE, 1.8 * MINUTE)).toBe(2 * MINUTE);
    expect(bucketSize(5 * MINUTE, 12 * MINUTE)).toBe(15 * MINUTE);
  });

  test("never cuts a point, nor jumps to a week, when the data comes at an odd step", () => {
    expect(bucketSize(90_000, 100_000)).toBe(3 * MINUTE);
    expect(bucketSize(7 * MINUTE, 20 * MINUTE)).toBe(21 * MINUTE);
  });
});

describe("points into marks", () => {
  test("start at round times, and a mark that misses points says so", () => {
    const start = NOON + 3 * MINUTE;
    const got = bucketize([Array.from({ length: 10 }, () => 1)], start, MINUTE, 5 * MINUTE, "sum", 0);
    expect(got.origin).toBe(NOON);
    expect(got.values).toEqual([[2, 5, 3]]);
    expect(got.partial).toEqual([true, false, true]);
  });

  test("keep a hole a hole, never a zero", () => {
    const got = bucketize([[1, 2, null, null, 0, 0]], NOON, MINUTE, 2 * MINUTE, "sum", 0);
    expect(got.values).toEqual([[3, null, 0]]);
  });

  test("add up counts, and never average the worst away", () => {
    const points = [[10, 50, 30, 20]];
    const as = (combine: "sum" | "mean" | "max" | "last") => bucketize(points, NOON, MINUTE, 4 * MINUTE, combine, 0).values[0]![0];
    expect([as("sum"), as("mean"), as("max"), as("last")]).toEqual([110, 27.5, 50, 20]);
  });

  test("a bucket of one point starts where the point does: four hours of UTC are not four hours here", () => {
    expect(bucketize([[1, 2]], NOON, 240 * MINUTE, 240 * MINUTE, "mean", 60 * MINUTE)).toMatchObject({ origin: NOON, values: [[1, 2]] });
  });

  test("survive an empty chart", () => {
    const got = bucketize([[]], NOON, MINUTE, MINUTE, "sum", 0);
    expect(got.count).toBe(0);
    expect(bucketAt(got, NOON, [NOON, NOON + HOUR])).toBe(-1);
    expect(highest(got.values, touching(got, [NOON, NOON + HOUR]))).toBe(0);
  });
});

describe("the mark under the cursor", () => {
  const buckets = bucketize([[1, 9, 3, 4, 5, 6]], NOON, MINUTE, MINUTE, "sum", 0);
  const zoom = [NOON + 2 * MINUTE, NOON + 5 * MINUTE] as const;

  test("stays inside the zoom, at both edges", () => {
    expect(touching(buckets, zoom)).toEqual([2, 4]);
    expect(bucketAt(buckets, NOON, zoom)).toBe(2);
    expect(bucketAt(buckets, zoom[1], zoom)).toBe(4);
    expect(bucketAt(buckets, NOON + 3.9 * MINUTE, zoom)).toBe(3);
  });

  test("the axis only follows what the zoom shows", () => expect(highest(buckets.values, touching(buckets, zoom))).toBe(5));
});

describe("lines", () => {
  test("break at missing data", () => {
    expect(runs([null, [0, 1], [1, 1], null, null, [4, 1]])).toEqual([[[0, 1], [1, 1]], [[4, 1]]]);
    expect(runs([null, null])).toEqual([]);
  });

  test("hold a value for its whole step, then stand on the baseline", () => {
    const line = stepped([[0, 8], [10, 4]], 10);
    expect(line).toBe("M0 8H10V4H20");
    expect(under(line, 0, 20, 50)).toBe("M0 8H10V4H20L20 50L0 50Z");
    expect(stepped([], 10)).toBe("");
  });
});

describe("the highest step", () => {
  test("is said when it stands out, alone, among those that are seen", () => {
    expect(peakOf([1, 2, 9, 2, 1], [0, 4])).toEqual({ index: 2, value: 9 });
    expect(peakOf([20, 2, 9, 2, null], [1, 4])).toEqual({ index: 2, value: 9 });
  });

  test("is always said of a line that is read, unless it is flat", () => {
    expect(peakOf([5, 5, 6, 5], [0, 3], true)).toEqual({ index: 2, value: 6 });
    for (const values of [[5, 5, 5], [null, 3, null], []]) expect(peakOf(values, [0, values.length - 1], true)).toBeNull();
  });

  test("is not when all are alike, when two are as high, or when there is nothing", () => {
    for (const values of [[5, 5, 6, 5], [1, 9, 1, 9, 1], [0, 0, 0], [null, null], []]) expect(peakOf(values, [0, values.length - 1])).toBeNull();
  });
});

describe("the name of an event", () => {
  test("sits beside its line, after it when there is room", () => {
    expect(placeLabels([{ x: 500, width: 100 }], 0, 900)).toEqual([{ side: "after", row: 0 }]);
    expect(placeLabels([{ x: 860, width: 100 }], 0, 900)).toEqual([{ side: "before", row: 0 }]);
  });

  test("goes one row down rather than cover a neighbour's marker", () => {
    expect(placeLabels([{ x: 880, width: 170 }, { x: 850, width: 170 }], 0, 900)).toEqual([{ side: "before", row: 1 }, { side: "before", row: 0 }]);
  });

  test("goes before its line first when what waits is drawn after it, and under the words that are there", () => {
    expect(placeLabels([{ x: 500, width: 100 }], 0, 900, { first: "before" })).toEqual([{ side: "before", row: 0 }]);
    expect(placeLabels([{ x: 500, width: 100 }], 0, 900, { said: [{ from: 520, to: 600 }] })).toEqual([{ side: "before", row: 0 }]);
    expect(placeLabels([{ x: 860, width: 100 }], 0, 900, { said: [{ from: 700, to: 880 }] })).toEqual([{ side: "before", row: 1 }]);
  });

  test("is left out when nothing fits", () => expect(placeLabels([{ x: 50, width: 200 }], 0, 100)).toEqual([null]));
});

describe("figures", () => {
  test("shorten only what is long", () => {
    expect([0, 0.42, 7, 1073, 29_400, 1_250_000].map(compact)).toEqual(["0", "0.4", "7", "1,073", "29.4K", "1.3M"]);
  });

  test("a count says from when to when, a level says when", () => {
    const at = new Date(2026, 11, 24, 14, 5).getTime();
    const hour = [at - HOUR, at] as const;
    expect(moment(at, 5 * MINUTE, hour, true)).toBe("14:05 to 14:10");
    expect(moment(at, MINUTE, hour, false)).toBe("14:05");
    expect(moment(at, HOUR, [at - 3 * DAY, at], false)).toBe("24 Dec 14:05");
  });
});

describe("a step cut by the period", () => {
  const start = 0, line = [200, 210, 205, 3];
  test("is not drawn as a fall: a mean and a worst end with the last step that is over", () => {
    expect(untilOver([line], start, MINUTE, "mean", 3.4 * MINUTE)).toEqual([[200, 210, 205]]);
    expect(untilOver([line], start, MINUTE, "max", 3.4 * MINUTE)).toEqual([[200, 210, 205]]);
    // Of a period that is past, nothing would say that it is incomplete.
    expect(untilOver([line], start, MINUTE, "most", 3.4 * MINUTE)).toEqual([[200, 210, 205]]);
  });
  test("is not drawn as a climb: the first one goes, unless it is all there is", () => {
    for (const combine of ["mean", "most"] as const) expect(untilOver([line], start, MINUTE, combine, undefined, true)).toEqual([[null, 210, 205, 3]]);
    expect(untilOver([[7, null, null]], start, MINUTE, "max", undefined, true)).toEqual([[7, null, null]]);
    expect(untilOver([line], start, MINUTE, "last", undefined, true)).toEqual([line]);
  });
  test("stays where it says something: the level of now, a sum said to be incomplete, a period that is past, an app of one minute", () => {
    expect(untilOver([line], start, MINUTE, "last", 3.4 * MINUTE)).toEqual([line]);
    expect(untilOver([line], start, MINUTE, "sum", 3.4 * MINUTE)).toEqual([line]);
    expect(untilOver([line], start, MINUTE, "mean")).toEqual([line]);
    expect(untilOver([[3]], start, MINUTE, "mean", 0.4 * MINUTE)).toEqual([[3]]);
  });
});

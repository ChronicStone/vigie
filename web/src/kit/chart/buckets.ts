import { localOffset, type Span } from "./scale.ts";

/** null: nothing was received. It is a hole in the chart, never a zero. */
export type Values = readonly (number | null)[];

/** How several points become one. A count adds up, a level does not, and the average of a p95 is not a p95: take its worst, which is the lowest for what must not fall. */
export type Combine = "sum" | "mean" | "max" | "min" | "last";

export interface Buckets {
  size: number;
  /** Start of the first bucket. Bucket i covers [origin + i × size, origin + (i + 1) × size). */
  origin: number;
  count: number;
  /** One list per series. */
  values: (number | null)[][];
  /** Some of its points are missing, so its sum is smaller than the truth. */
  partial: boolean[];
}

const COMBINE: Record<Combine, (points: number[]) => number> = {
  sum: (points) => points.reduce((total, point) => total + point, 0),
  mean: (points) => points.reduce((total, point) => total + point, 0) / points.length,
  max: (points) => Math.max(...points),
  min: (points) => Math.min(...points),
  last: (points) => points.at(-1)!,
};

/** Groups points into buckets that start at round local times. Those that are one bucket each keep their own start: four hours of UTC are not four hours here. */
export function bucketize(series: readonly Values[], start: number, step: number, size: number, combine: Combine, offset = localOffset(start)): Buckets {
  const origin = size === step ? start : Math.floor((start + offset) / size) * size - offset;
  const length = Math.max(0, ...series.map((values) => values.length));
  const count = length === 0 ? 0 : Math.floor((start + (length - 1) * step - origin) / size) + 1;
  const partial = Array.from({ length: count }, () => false);
  const values = series.map((points) => {
    const groups = Array.from({ length: count }, (): number[] => []);
    for (let i = 0; i < length; i++) {
      const point = points[i];
      if (point != null) groups[Math.floor((start + i * step - origin) / size)]!.push(point);
    }
    return groups.map((group, i) => {
      if (group.length > 0 && group.length < Math.round(size / step)) partial[i] = true;
      return group.length === 0 ? null : COMBINE[combine](group);
    });
  });
  return { size, origin, count, values, partial };
}

/**
 * What may be drawn of steps when the period begins or ends inside one: read as it is, the first (`isCut`) would look like a climb and the last like a fall.
 * A sum says that it is incomplete, a level is one at any moment, and a mean or a worst is drawn from the first whole step to the last. When there is no whole one, what is known is drawn.
 */
export function untilOver(series: readonly Values[], start: number, step: number, combine: Combine, now = Infinity, isCut = false): readonly Values[] {
  if (combine === "sum" || combine === "last") return series;
  const over = Math.floor((now - start) / step);
  const ended = over < 1 ? series : series.map((values) => values.slice(0, over));
  const isKnown = ended.some((values) => values.some((value, i) => i > 0 && value !== null));
  return isCut && isKnown ? ended.map((values) => values.map((value, i) => (i === 0 ? null : value))) : ended;
}

/** First and last bucket that touch the span. Last is under first when none does. */
export function touching({ origin, size, count }: Buckets, [from, to]: Span) {
  return [Math.max(0, Math.floor((from - origin) / size)), Math.min(count - 1, Math.ceil((to - origin) / size) - 1)] as const;
}

/** The bucket under a time, kept inside the span. -1 when there is no data. */
export function bucketAt(buckets: Buckets, at: number, span: Span) {
  const [first, last] = touching(buckets, span);
  if (last < first) return -1;
  return Math.min(last, Math.max(first, Math.floor((at - buckets.origin) / buckets.size)));
}

/** Where another day mostly was: one step in ten may be over it. A peak of that day is no scale for this one, so what it had over the top is cut there, open. */
export function usual(values: readonly (number | null)[], [first, last]: readonly [number, number]) {
  const seen = values.slice(first, last + 1).filter((value) => value !== null).toSorted((a, b) => a - b);
  return seen[Math.ceil(seen.length * 0.9) - 1] ?? 0;
}

/** The highest mark inside the span. */
export function highest(values: readonly (readonly (number | null)[])[], [first, last]: readonly [number, number]) {
  let most = 0;
  for (const series of values) for (let i = first; i <= last; i++) most = Math.max(most, series[i] ?? 0);
  return most;
}

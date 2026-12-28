/** Everything a chart computes before it draws: clean tops, ticks at round hours, bucket sizes. No DOM here. */

export type Span = readonly [from: number, to: number];

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** The only sizes a person reads without thinking: 5 min, never 7. */
const ROUND = [1, 5, 10, 15, 30].map((n) => n * SECOND).concat([1, 2, 5, 10, 15, 30].map((n) => n * MINUTE), [1, 2, 3, 6, 12].map((n) => n * HOUR), [1, 2, 7, 14, 28].map((n) => n * DAY));

/** Tops whose half can be read too. */
const TOPS = [1, 1.2, 1.5, 1.6, 2, 3, 4, 6, 8, 10];

/**
 * The top of the value axis: a clean number a little above the data, so a peak never touches the edge.
 * `whole` is for what cannot be cut, like orders: its half is a whole number as well.
 */
export function cleanTop(highest: number, whole = false) {
  const reach = highest > 0 ? highest * 1.06 : 1;
  const power = 10 ** Math.floor(Math.log10(reach));
  const top = [...TOPS, 12, 16, 20].map((share) => Number((share * power).toPrecision(6))).find((value) => value >= reach * (1 - 1e-9) && (!whole || value % 2 === 0));
  return top ?? 20 * power;
}

/** Two values to read under a top that is the highest itself: 10 and 20 under 25, 40 and 80 under 82. One when it is of ones and there is only one. */
export function ticksUnder(top: number, whole = false) {
  const most = top / 2;
  const power = 10 ** Math.floor(Math.log10(most));
  const step = [5, 4, 3, 2.5, 2, 1.5, 1].map((share) => Number((share * power).toPrecision(6))).find((value) => value <= most * (1 + 1e-9) && (!whole || Number.isInteger(value)));
  return step ? [0, step, step * 2] : [0, top];
}

/** An axis where each line is ten times the one under it, or about three times when there are few: 10, 100, 1000. */
export function tensOf(lowest: number, highest: number) {
  const least = Math.max(lowest, highest / 1e6, Number.MIN_VALUE);
  const steps = Array.from({ length: 2 * (Math.ceil(Math.log10(highest)) - Math.floor(Math.log10(least))) + 2 }, (_, i) => Number(((i % 2 ? 3 : 1) * 10 ** (Math.floor(Math.log10(least)) + Math.floor(i / 2))).toPrecision(3)));
  const from = Math.max(0, steps.findLastIndex((step) => step <= least));
  const to = steps.findIndex((step) => step >= highest);
  const kept = steps.slice(Math.min(from, steps.length - 2), to < 0 ? undefined : Math.max(to, from + 1) + 1);
  return { low: kept[0]!, top: kept.at(-1)!, ticks: kept.length > 5 ? kept.filter((step) => /^0*\.?0*1/.test(String(step))) : kept };
}

/** Milliseconds to add to a UTC time to read it on the local clock. */
export const localOffset = (at: number) => -new Date(at).getTimezoneOffset() * MINUTE;

/** Times at round local hours inside the span, at most `count` of them. */
export function timeTicks([from, to]: Span, count: number, offset = localOffset(from)) {
  const step = ROUND.find((size) => (to - from) / size <= count) ?? Math.ceil((to - from) / count / DAY) * DAY;
  const ticks: number[] = [];
  // Several days apart, they are counted from the first one that is seen.
  const round = Math.min(step, DAY);
  for (let at = Math.ceil((from + offset) / round) * round - offset; at <= to; at += step) ticks.push(at);
  return { step, ticks };
}

/**
 * How much time one mark covers: a round length, a whole number of data steps, and wide enough to be seen.
 * Data that comes at an odd step, every 7 minutes, keeps whole points and gives up the round length.
 */
export function bucketSize(dataStep: number, least: number) {
  if (least <= dataStep) return dataStep;
  return ROUND.find((size) => size >= least && size <= least * 3 && size % dataStep === 0) ?? Math.ceil(least / dataStep) * dataStep;
}

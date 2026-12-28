/** SVG paths. Positions are in pixels, y grows downwards. */

export type Point = readonly [x: number, y: number];

/** Whole pixels: a step is as sharp as the dots under it. */
const px = Math.round;

/** Cuts a line where data is missing, so a gap stays a gap. */
export function runs(points: readonly (Point | null)[]) {
  const all: Point[][] = [];
  let run: Point[] = [];
  for (const point of points) {
    if (point) run.push(point);
    else if (run.length > 0) {
      all.push(run);
      run = [];
    }
  }
  if (run.length > 0) all.push(run);
  return all;
}

/** Each value holds for `width` pixels, then jumps: what was measured, and nothing drawn between two measures. `aside`: how far its jumps stand from those of the lines beside it, which are at the same moments. */
export function stepped(run: readonly Point[], width: number, aside = 0) {
  return run.reduce((path, [x, y], i) => `${path}${i === 0 ? `M${px(x)} ${px(y)}` : `H${px(x + aside)}V${px(y)}`}`, "") + (run.length > 0 ? `H${px(run.at(-1)![0] + width)}` : "");
}

/** Closes a line down to the baseline. */
export function under(path: string, from: number, to: number, base: number) {
  return `${path}L${px(to)} ${px(base)}L${px(from)} ${px(base)}Z`;
}

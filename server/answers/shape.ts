/** What a line did over a period: where it is, its highest, and how far from its usual. Null is a moment with nothing measured. */
export type Shape = { now: number | null; high: { value: number; at: number } | null; /** 1.05: it doubled, and a little more. "new": there was nothing before. Null: too little to say. */ change: number | "new" | null };

const mean = (values: readonly (number | null)[]) => {
  const known = values.filter((value) => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
};
/** How much of the end counts as now. One point alone jumps too much. */
const NOW = 0.05;

/** The values of a line, without what still fills: read now, it would look like a fall. All of them when none is over yet. */
export function overOf(points: readonly { value: number | null; open?: true }[]): (number | null)[] {
  const settled = points.some(({ open }) => !open);
  return points.map(({ value, open }) => (open && settled ? null : value));
}

/**
 * `values`: every `step` from `start`. `closed`: how many of them are over, so that a moment being filled is not a fall.
 * `before`: the same moments of another day. Without it, now is against the first half of the period.
 */
export function shapeOf(values: readonly (number | null)[], { start, step, closed = values.length, before, enough = () => true }: { start: number; step: number; closed?: number; before?: readonly (number | null)[]; /** Whether an average over this long says something: two failures instead of one is not twice as many. */ enough?: (average: number, ms: number) => boolean }): Shape {
  const over = values.slice(0, closed);
  const last = Math.max(1, Math.round(over.length * NOW));
  const now = mean(over.slice(-last));
  const high = over.reduce<Shape["high"]>((best, value, i) => (value !== null && (!best || value > best.value) ? { value, at: start + i * step } : best), null);
  const was = before ? mean(before.slice(closed - last, closed)) : mean(over.slice(0, Math.floor(over.length / 2)));
  const told = now !== null && was !== null && (enough(now, last * step) || enough(was, last * step));
  return { now, high, change: !told ? null : was === 0 ? (now > 0 ? "new" : 0) : now / was - 1 };
}

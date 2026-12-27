import { config } from "../config.ts";
import { scopeOf, scopeParams, type Scope, type ScopeInput } from "./http.ts";

export const MINUTE = 60_000;
export const DAY = 1440 * MINUTE;
/** The steps of a page of figures, at most. One number for all of them: two pages that say "Finished" count from the same moment. */
export const FIGURES = 180;
const STEPS = [1, 2, 5, 10, 20, 30, 60, 180, 360, 720, 1440].map((minutes) => minutes * MINUTE);

/**
 * Every chart of the page has the same steps, each on a round one, so one moment under the cursor is the same moment in all of them.
 * The first may begin before the period, and then counts only what is inside it: whatever its steps, a page counts from the same moment as the next one.
 * Counts are drawn over whole steps: the one that is still filling would look like a fall. A figure beside them goes on to now.
 */
export function clockOf(input: ScopeInput, points: number) {
  const step = STEPS.find((each) => each * points >= input.to - input.from) ?? DAY;
  const start = Math.floor(input.from / step) * step;
  const full = Math.max(1, Math.floor((input.to - start) / step));
  const scope: Scope = { ...scopeOf(input), bucket: step / 1000 };
  return { scope, counted: { ...scope, to: Math.max(input.from, start + full * step) }, start, step, full, count: Math.max(1, Math.ceil((input.to - start) / step)) };
}
export type Clock = ReturnType<typeof clockOf>;
export const SLOT = (column: string) => `intDiv(toUnixTimestamp(${column}) * 1000 - {start:Int64}, {step:Int64})`;
export const paramsOf = ({ scope, start, step }: Clock) => ({ ...scopeParams(scope), start, step });

/** One value per step. What adds up is 0 where nothing came, and a hole in a first step that is not whole: it would look like a rise. A level is a hole where nothing came. */
export function line<Row extends { slot: number }>({ count, full, scope, start }: Clock, rows: readonly Row[], read: (row: Row) => number | null, empty: 0 | null): (number | null)[] {
  const at = new Map(rows.map((row) => [Number(row.slot), row]));
  return Array.from({ length: empty === 0 ? full : count }, (_, slot) => {
    if (empty === 0 && slot === 0 && scope.from > start && full > 1) return null;
    const row = at.get(slot);
    return row ? read(row) : empty;
  });
}

export const lastOf = (values: readonly (number | null)[]) => values.findLast((value) => value !== null) ?? null;

/** What waits now since noon waited an hour at one o'clock: a gauge that began again since, or that never knew of it, says less, and the curve would tell another story than the figure beside it. */
export function agedSince(values: readonly (number | null)[], { start, step }: Pick<Clock, "start" | "step">, to: number, oldest: number) {
  if (oldest <= 0) return [...values];
  const told = [...values];
  const ages = values.map((_, slot) => Math.min(to, start + (slot + 1) * step) - (to - oldest));
  // A gauge counts the same wait from a little earlier or later than the runs do. It is the same one as far back as the gauge only rose, and a wait never falls while it goes on.
  let next = values.findLastIndex((value) => value !== null);
  let isSame = next >= 0 && values[next]! - Math.max(0, ages[next]!) < Math.max(step, oldest / 10);
  for (let slot = values.length - 1; slot >= 0; slot--) {
    const value = values[slot] ?? null;
    if (value !== null && slot < next) { isSame &&= value <= values[next]!; next = slot; }
    if (ages[slot]! <= 0) {
      if (!isSame) break;
      if (value !== null) told[slot] = Math.min(value, told[slot + 1] ?? value);
      continue;
    }
    // The last one ends now, wherever its edge is: it says what the page says beside it.
    told[slot] = slot === values.length - 1 ? oldest : isSame || value === null ? ages[slot]! : Math.max(value, ages[slot]!);
  }
  return told;
}

/** A figure the queues report about themselves. */
export const GAUGE = (name: string) => `MetricName = '${config.taskMetrics}.${name}'`;

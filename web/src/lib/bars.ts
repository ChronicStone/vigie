import { length } from "./say.ts";

/** As many bars as a narrow column has room for. */
const BARS = 40;
/** How many lengths of time one bar stands for, when there are at most so many. */
export const lengthsIn = (many: number, most = BARS) => Math.max(1, Math.ceil(many / most));
/** The same strip with fewer bars: each is the sum of those it stands for. */
export function narrowed(values: readonly (number | null)[], most = BARS) {
  const size = lengthsIn(values.length, most);
  return Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size).reduce<number>((sum, value) => sum + (value ?? 0), 0));
}

const TOPS = [1, 1.6, 2, 3, 4, 6, 8, 10];
/** Where a scale ends when a moment or two stand far over the others: at three times what most of them reach, and those few go out at the top. Undefined: all of them fit. */
export function topOf(values: readonly (number | null)[]): number | undefined {
  const all = values.filter((value) => value !== null).toSorted((a, b) => a - b);
  const most = all[Math.floor((all.length - 1) * 0.9)] ?? 0;
  if (!most || all.at(-1)! <= most * 4) return undefined;
  const power = 10 ** Math.floor(Math.log10(most * 3));
  return TOPS.map((top) => top * power).find((top) => top >= most * 3);
}

const UNITS = [[1, 999.5, "ms"], [1_000, 59_950, "s"], [60_000, Infinity, "min"]] as const;
/** The round figures of a scale of time: 0, 100 ms, 200 for 485 ms, and 0, 10 s, 20 for 33.6 s. The first one says the unit. Hours are cut on the clock: 0, 30 min, 1 h. Six at most. */
export function roundTimes(whole: number): { at: number; says: string }[] {
  if (!(whole > 0)) return [{ at: 0, says: "0" }];
  if (whole >= HOUR) {
    const step = LENGTHS.find((one) => one >= whole / 5) ?? Math.ceil(whole / 5 / (24 * HOUR)) * 24 * HOUR;
    return Array.from({ length: Math.floor(whole / step) + 1 }, (_, i) => ({ at: i * step, says: i ? length(i * step) : "0" }));
  }
  const [unit, , name] = UNITS.find(([, under]) => whole < under)!;
  const least = whole / unit / 5;
  const ten = 10 ** Math.floor(Math.log10(least));
  const step = [1, 2, 5, 10].map((one) => one * ten).find((one) => one >= least * 0.999)!;
  return Array.from({ length: Math.floor(whole / unit / step + 1e-9) + 1 }, (_, i) => ({ at: i * step * unit, says: `${Number((i * step).toPrecision(6))}${i === 1 ? ` ${name}` : ""}` }));
}

const [MINUTE, HOUR] = [60_000, 3_600_000];
const LENGTHS = [1, 2, 5, 10, 15, 30].map((n) => n * MINUTE).concat([1, 2, 3, 6, 12, 24, 48, 168].map((n) => n * HOUR));
/** The average of many short steps, in at most so many of a round length that begin on the round hour: every 5 minutes of an hour. `many`: how much each value counts. */
export function averaged({ start, step, values, many }: { start: number; step: number; values: readonly (number | null)[]; many: readonly (number | null)[] }, most = 14) {
  if (values.length <= most) return { start, step, values };
  const long = LENGTHS.find((one) => one >= step && one % step === 0 && (values.length * step) / one <= most) ?? step;
  const from = Math.floor(start / long) * long;
  const slots = Array.from({ length: Math.ceil((start + values.length * step - from) / long) }, () => ({ sum: 0, n: 0 }));
  values.forEach((value, i) => {
    const slot = slots[Math.floor((start + i * step - from) / long)]!;
    if (value !== null && many[i]) { slot.sum += value * many[i]; slot.n += many[i]; }
  });
  return { start: from, step: long, values: slots.map(({ sum, n }) => (n ? sum / n : null)) };
}

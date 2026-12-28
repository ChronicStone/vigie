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

const UNITS = [[1, 999.5], [1_000, 59_950], [60_000, 3_600_000], [3_600_000, Infinity]] as const;
/** The round figures of a scale of time, in the unit the whole is said in: 0, 100, 200 for 485 ms, and 0, 10, 20 for 33.6 s. Six at most. */
export function roundTimes(whole: number): { at: number; says: string }[] {
  if (!(whole > 0)) return [{ at: 0, says: "0" }];
  const [unit] = UNITS.find(([, under]) => whole < under)!;
  const least = whole / unit / 5;
  const ten = 10 ** Math.floor(Math.log10(least));
  const step = [1, 2, 5, 10].map((one) => one * ten).find((one) => one >= least * 0.999)!;
  return Array.from({ length: Math.floor(whole / unit / step + 1e-9) + 1 }, (_, i) => ({ at: i * step * unit, says: `${Number((i * step).toPrecision(6))}` }));
}

/** As many bars as a narrow column has room for. */
const BARS = 40;
/** The same strip with fewer bars: each is the sum of those it stands for. */
/** How many lengths of time one bar stands for, when there are at most so many. */
export const lengthsIn = (many: number, most = BARS) => Math.max(1, Math.ceil(many / most));
export function narrowed(values: readonly (number | null)[], most = BARS) {
  const size = lengthsIn(values.length, most);
  return Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size).reduce<number>((sum, value) => sum + (value ?? 0), 0));
}

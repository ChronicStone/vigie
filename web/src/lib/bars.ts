/** As many bars as a narrow column has room for. */
const BARS = 40;
/** The same strip with fewer bars: each is the sum of those it stands for. */
export function narrowed(values: readonly (number | null)[]) {
  const size = Math.max(1, Math.ceil(values.length / BARS));
  return Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size).reduce<number>((sum, value) => sum + (value ?? 0), 0));
}

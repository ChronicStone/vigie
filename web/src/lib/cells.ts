/** Enough to be compared at a glance, and few enough for the narrowest column. */
const CELLS = 24;
/** How many squares each one gets: one for one, or its part of the largest when that one has more than there is room for. */
export function cellsOf(counts: readonly number[]) {
  const most = Math.max(CELLS, ...counts);
  return (n: number) => Math.ceil((n / most) * CELLS);
}

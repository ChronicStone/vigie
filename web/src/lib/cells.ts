/** Enough to be compared at a glance, and few enough for the narrowest column. */
const CELLS = 24;
/** How many squares each one gets: one for one, or its part of the largest when that one has more than there is room for. */
export function cellsOf(counts: readonly number[], /** As many as there is room for. */ cells = CELLS) {
  const most = Math.max(cells, ...counts);
  return (n: number) => Math.ceil((n / most) * cells);
}

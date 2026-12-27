/** One value of one field: how much of what failed has it, and how much of the same work that went well. */
export type Held = { field: string; value: string; failed: number; well: number };
export type Common = { field: string; value: string; /** From 0 to 1. */ share: number; usual: number };

const FEWEST = 5;
const MOST = 5;

/**
 * "worker worker-2: 92% of the errors, 41% of the rest". A value is worth a look when at least half of what failed has it
 * and it is 20 points more common there. A field that successful work never carries is a consequence, not a cause.
 */
export function inCommon(held: readonly Held[], failed: number, well: number): Common[] {
  if (failed < FEWEST || well < FEWEST) return [];
  const carried = Map.groupBy(held, ({ field }) => field);
  return held
    .filter(({ field }) => carried.get(field)!.reduce((sum, one) => sum + one.well, 0) >= well / 2)
    .map((one) => ({ field: one.field, value: one.value, share: Math.min(1, one.failed / failed), usual: Math.min(1, one.well / well) }))
    .filter(({ share, usual }) => share >= 0.5 && share - usual >= 0.2)
    .toSorted((a, b) => b.share - b.usual - (a.share - a.usual))
    .slice(0, MOST);
}

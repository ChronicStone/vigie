export interface Placed { side: "before" | "after"; row: number }

const AWAY = 9;
const APART = 14;

/**
 * Finds a place for the names of the events that have one. First beside the marker, where no other marker stands;
 * then one row lower, over the thin line of a neighbour. Names come in order of importance.
 * null: no name, or no room for it. The marker stays alone and the cursor says what it is.
 */
export function placeLabels(events: readonly { x: number; width: number | null }[], left: number, right: number): (Placed | null)[] {
  const taken: { from: number; to: number; row: number }[] = [];
  return events.map(({ x, width }, i) => {
    if (width === null) return null;
    for (const row of [0, 1]) {
      for (const side of ["before", "after"] as const) {
        const from = side === "before" ? x - AWAY - width : x + AWAY;
        const to = from + width;
        if (from < left || to > right) continue;
        if (row === 0 && events.some((other, k) => k !== i && other.x > from - AWAY && other.x < to + AWAY)) continue;
        if (taken.some((other) => other.row === row && to + APART > other.from && from < other.to + APART)) continue;
        taken.push({ from, to, row });
        return { side, row };
      }
    }
    return null;
  });
}

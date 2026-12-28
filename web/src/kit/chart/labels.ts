export interface Placed { side: "before" | "after"; row: number }

const AWAY = 9;
const APART = 14;

/**
 * Finds a place for the names of the events, in rows over the plot. First beside the line, where no other line stands;
 * then one row lower, over the thin line of a neighbour. Names come in order of importance.
 * `said`: what stands in the first row already. `first`: the side it takes when both are free. null: there is no room for it. Its line is not drawn either, and the cursor says what it is.
 */
export function placeLabels(events: readonly { x: number; width: number }[], left: number, right: number, { said = [], first = "after" }: { said?: readonly { from: number; to: number }[]; first?: Placed["side"] } = {}): (Placed | null)[] {
  const taken = said.map((words) => ({ ...words, row: 0 }));
  return events.map(({ x, width }, i) => {
    for (const row of [0, 1]) {
      for (const side of first === "after" ? (["after", "before"] as const) : (["before", "after"] as const)) {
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

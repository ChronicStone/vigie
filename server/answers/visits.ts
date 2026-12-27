export type Visit = [from: number, to: number];

/** Someone who says nothing for this long has left. */
export const AWAY = 10 * 60_000;

/**
 * When someone was there, from the steps in which they asked for something. A pause shorter than `AWAY` is them reading,
 * and a step that is still filling ends at the last thing they asked.
 */
export function visitsOf(slots: readonly number[], { start, step }: { start: number; step: number }, last: number): Visit[] {
  const visits: Visit[] = [];
  for (const slot of slots.map(Number).toSorted((a, b) => a - b)) {
    const [from, to] = [start + slot * step, start + (slot + 1) * step];
    const open = visits.at(-1);
    if (open && from - open[1] < AWAY) open[1] = to;
    else visits.push([from, to]);
  }
  const latest = visits.at(-1);
  if (latest) latest[1] = Math.max(latest[0] + 1, Math.min(latest[1], last));
  return visits;
}

type Timed = { at: number; waits: boolean };
/** What still waits comes first, the longest wait on top. Then what went wrong, the last one on top. */
export const worstFirst = (a: Timed, b: Timed) => Number(b.waits) - Number(a.waits) || (a.waits ? a.at - b.at : b.at - a.at);

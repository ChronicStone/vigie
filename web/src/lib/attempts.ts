import { clock, day } from "./say.ts";

const [QUARTER, DAY] = [15 * 60_000, 86_400_000];
/** So many can each be read. More of them are a drawing. */
export const FEW = 8;
/** As many columns as are wide enough to be pressed. */
const MOST = 32;
const middle = (values: readonly number[]) => values.toSorted((a, b) => a - b)[values.length >> 1]!;
/** Midnight where the reader is. A day of 23 or 25 hours is one day. */
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
/** Thirty days, today with them: the month an issue is read over. One of last week is no less open today. */
export const monthTo = (now: number) => ({ from: midnight(now) - 29 * 86_400_000, to: now });
const dayOf = (at: number) => { const date = new Date(at); return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY); };

export type Placed<T> = { rows: { label: string; cells: (T | null)[] }[]; /** Under the columns: at which one, and its word. */ heads: { at: number; label: string }[] };
/** Where each try stands. One that comes back at the same hours has a row for each hour and a column for each day, so that a day it missed is a hole. The others follow one another in one row. */
export function placed<T extends { at: number }>(tries: readonly T[]): Placed<T> {
  const gaps = tries.slice(1).map(({ at }, i) => at - tries[i]!.at);
  const often = gaps.length ? Math.round(DAY / middle(gaps)) : 0;
  const pace = DAY / often;
  const isSteady = often >= 2 && often <= 8 && gaps.filter((gap) => { const steps = gap / pace; return steps > 0.6 && Math.abs(steps - Math.round(steps)) < 0.25; }).length >= gaps.length * 0.7;
  if (!isSteady) {
    const cells = tries.slice(-MOST);
    const heads = [0, cells.length >> 1].map((at) => ({ at, label: `${day(cells[at]!.at)} ${clock(cells[at]!.at)}` }));
    return { rows: [{ label: "", cells }], heads };
  }
  const phase = middle(tries.map(({ at }) => (at - midnight(at)) % pace));
  const spots = tries.map((one) => {
    const slot = Math.round((one.at - midnight(one.at) - phase) / pace);
    return { one, row: (slot + often) % often, day: dayOf(one.at) + Math.floor(slot / often) };
  });
  const last = Math.max(...spots.map((spot) => spot.day));
  const first = Math.max(last - MOST + 1, Math.min(...spots.map((spot) => spot.day)));
  const rows = Array.from({ length: often }, (_, row) => ({ label: clock(midnight(tries[0]!.at) + Math.round((phase + row * pace) / QUARTER) * QUARTER), cells: Array.from({ length: last - first + 1 }, (): T | null => null) }));
  for (const { one, row, day: on } of spots) if (on >= first) rows[row]!.cells[on - first] = one;
  const heads = Array.from({ length: Math.ceil((last - first + 1) / 7) }, (_, week) => ({ at: week * 7, label: day((first + week * 7) * DAY + DAY / 2) }));
  return { rows, heads };
}

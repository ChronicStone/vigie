import type { IncidentRow } from "@server/api/incidents.ts";

/** An alert that fired: how many times, when, how long in all, and what was done about it. */
export interface Fired {
  alert: string;
  name: string;
  kind: IncidentRow["kind"];
  /** What it watches. */
  watches: string;
  mono: boolean;
  /** Every time, the latest first. */
  all: IncidentRow[];
  /** The one that is not over. */
  open: IncidentRow | null;
  /** How many of them somebody acted on. */
  acted: number;
  /** How long in all, in ms. */
  lasted: number;
  last: number;
}

/** One line for each alert, those that fire now first, then the last to fire. */
export function firedOf(rows: readonly IncidentRow[], now: number): Fired[] {
  return [...Map.groupBy(rows, ({ alert }) => alert)]
    .map(([alert, times]): Fired => {
      const all = times.toSorted((a, b) => b.from - a.from);
      const { name, kind, watches, mono, from } = all[0]!;
      return { alert, name, kind, watches, mono: mono === true, all, open: all.find(({ to }) => to === null) ?? null, acted: all.filter(({ right }) => right).length, lasted: all.reduce((sum, one) => sum + (one.to ?? now) - one.from, 0), last: from };
    })
    .toSorted((a, b) => Number(b.open !== null) - Number(a.open !== null) || b.last - a.last);
}

/** The first hour of each of the last days, the oldest first, and of tomorrow. A day has 23 or 25 hours twice a year: each is asked for by its date. */
function daysTo(now: number, many: number): number[] {
  const today = new Date(now);
  return Array.from({ length: many + 1 }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - many + 1 + i).getTime());
}
type Time = Pick<IncidentRow, "from" | "to">;
/** How many fired on each of the last days. One that lasts fires on every day until it is over. */
export function daysOf(all: readonly Time[], now: number, many: number): number[] {
  const starts = daysTo(now, many);
  return starts.slice(0, -1).map((start, i) => all.filter(({ from, to }) => from < starts[i + 1]! && (to ?? now) >= start).length);
}
/** For each of the last days, the hours in which it fired: one that lasts from 07:55 to 08:20 fired at 7 and at 8. */
export function hoursOf(all: readonly Time[], now: number, many: number): { start: number; hours: boolean[] }[] {
  const starts = daysTo(now, many);
  return starts.slice(0, -1).map((start, i) => {
    const hours = Array<boolean>(24).fill(false);
    for (const { from, to } of all) {
      const [first, last] = [Math.max(from, start), Math.min(to ?? now, starts[i + 1]! - 1)];
      if (first <= last) for (let hour = new Date(first).getHours(), end = new Date(last).getHours(); hour <= end; hour++) hours[hour] = true;
    }
    return { start, hours };
  });
}

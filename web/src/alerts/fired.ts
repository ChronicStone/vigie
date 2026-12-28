import type { AlertRow } from "@server/api/alerts.ts";
import type { IncidentRow } from "@server/api/incidents.ts";
import { limitSaid } from "@web/lib/limit.ts";

/** An alert, and what it did in thirty days: how many times it fired, when, how long in all, and what was done about it. */
export interface Fired {
  alert: string;
  name: string;
  kind: IncidentRow["kind"];
  /** What it watches. */
  watches: string;
  mono: boolean;
  /** Every time, the latest first. None: it held. */
  all: IncidentRow[];
  /** The one that is not over. */
  open: IncidentRow | null;
  /** How many of them somebody acted on. */
  acted: number;
  /** How long in all, in ms. */
  lasted: number;
  last: number;
  /** What it may not pass, of one that held. */
  limit?: string;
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

/** Those that are watched and never fired, by name. What only the code says is no alert yet. */
export const heldOf = (alerts: readonly AlertRow[], fired: readonly Fired[]): Fired[] => {
  const known = new Set(fired.map(({ alert }) => alert));
  return alerts.filter(({ id, stands, untold }) => !untold && !known.has(id) && (stands === "quiet" || stands === "close")).map(({ id, name, kind, only, mono, against }): Fired => ({ alert: id, name, kind, watches: only, mono: mono === true, all: [], open: null, acted: 0, lasted: 0, last: 0, limit: limitSaid(against) })).toSorted((a, b) => a.name.localeCompare(b.name));
};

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

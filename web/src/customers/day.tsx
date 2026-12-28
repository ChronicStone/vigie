import type { Hour, Visit } from "@server/api/customer.ts";
import * as say from "@web/lib/say.ts";
import { Cells, type CellOf, type DayOf } from "../kit/index.ts";

export type Period = readonly [from: number, to: number];
const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
/** The days that a customer's hours are drawn on, whatever the period. */
export const WEEK = 7;

/** The day of the reader that is so many days before this moment: a day of 23 or 25 hours is one day. */
const dayBefore = (time: number, days: number) => { const at = new Date(time); return new Date(at.getFullYear(), at.getMonth(), at.getDate() - days).getTime(); };
/** Each hour of the last days, the first one on top. */
export function daysOf(hours: readonly Hour[], now: number): DayOf[] {
  const at = new Map(hours.map((hour) => [hour.at, hour]));
  return Array.from({ length: WEEK }, (_, i) => {
    const day = dayBefore(now, WEEK - 1 - i);
    return { name: say.day(day, now), hours: Array.from({ length: 24 }, (_each, hour) => at.get(new Date(day).setHours(hour)) ?? { n: 0, refused: 0, bad: 0 }) };
  });
}

/** What one cell of the list stands for: a few minutes, an hour, a day. */
function edgesOf([from, to]: Period): number[] {
  const span = to - from;
  const isLong = span > 2 * DAY;
  const step = isLong ? Math.ceil(span / DAY / 24) * DAY : span > 12 * HOUR ? HOUR : span > 2 * HOUR ? HOUR / 2 : 5 * MINUTE;
  const many = Math.round(span / step);
  return Array.from({ length: many + 1 }, (_, i) => (isLong ? dayBefore(to, ((many - i) * step) / DAY - 1) : to - (many - i) * step));
}
/** More than twelve cells: they are drawn narrower, and still take more room. */
export const isFine = (period: Period) => edgesOf(period).length > 13;
/** In a row of the list: when they were there, and when something went wrong. */
export function Presence({ visits, marks, period }: { visits: readonly Visit[]; marks: readonly number[]; period: Period }) {
  const edges = edgesOf(period);
  const cells = edges.slice(0, -1).map((at, i): CellOf => { const end = edges[i + 1]!; return { at, is: marks.some((mark) => mark >= at && mark < end) ? "bad" : visits.some(([from, to]) => from < end && to > at) ? "on" : "off" }; });
  return <Cells cells={cells} says={`${say.times(visits.length, "visit")}${marks.length ? `, trouble ${say.often(marks.length)}` : ""}`} />;
}
/** Over a column of them: the days they go through, or the hour the first one starts at. */
export const periodOf = (period: Period) => { const [first] = edgesOf(period); return period[1] - period[0] > 2 * DAY ? say.days(first!, period[1]) : `Since ${say.at(first!)}`; };

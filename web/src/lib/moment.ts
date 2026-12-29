import { dayMonth, hm } from "./format.ts";

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const SAID = /^(?:(?<word>today|yesterday)|(?<day>\d{1,2}) (?<month>[a-z]{3,9})(?: (?<year>\d{4}))?)?(?:(?:^| )(?<hour>\d{1,2}):(?<minute>\d{2}))?$/;

/** The year that nobody writes: the one that puts the day closest to now. */
const nearest = (month: number, day: number, now: number) => {
  const year = new Date(now).getFullYear();
  const away = (at: number) => Math.abs(new Date(at, month, day).getTime() - now);
  return [year - 1, year, year + 1].reduce((best, next) => (away(next) < away(best) ? next : best));
};

/** A moment as a person types it: "now", "14:02", "yesterday 14:02", "25 Dec 14:02", "25 Dec 2025 14:02". null when it is none. */
export function momentOf(text: string, now = Date.now()): number | null {
  const said = text.trim().toLowerCase().replace(/[\s,]+/g, " ");
  if (said === "now") return now;
  const part = said && SAID.exec(said)?.groups;
  if (!part) return null;
  const [hour, minute] = [Number(part.hour ?? 0), Number(part.minute ?? 0)];
  if (hour > 23 || minute > 59) return null;
  const today = new Date(now);
  if (!part.day || !part.month) return new Date(today.getFullYear(), today.getMonth(), today.getDate() - (part.word === "yesterday" ? 1 : 0), hour, minute).getTime();
  const [day, month] = [Number(part.day), MONTHS.indexOf(part.month.slice(0, 3))];
  if (month < 0) return null;
  const at = new Date(part.year ? Number(part.year) : nearest(month, day, now), month, day, hour, minute);
  return at.getDate() === day ? at.getTime() : null;
}

/** The same, as it is written: "25 Dec 14:02", with its year when it is not the nearest one. */
export function written(at: number, now = Date.now()) {
  const day = new Date(at);
  const year = day.getFullYear();
  return `${dayMonth(at)}${year === nearest(day.getMonth(), day.getDate(), now) ? "" : ` ${year}`} ${hm(at)}`;
}

/** What is left before an end: "8 min", "5 h", "78 days". */
export function left(until: number, now = Date.now()) {
  const ms = until - now;
  if (ms <= 0) return "Ended";
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))} min`;
  if (ms < 2 * DAY) return `${Math.round(ms / HOUR)} h`;
  return `${Math.round(ms / DAY)} days`;
}

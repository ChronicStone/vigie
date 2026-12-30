/** How a figure, a length, a share and a moment are written. One way each, wherever they stand: a page formats nothing by itself. */
import { count, cut, length } from "../../../server/lib/amounts.ts";

export { count, figure, length, money, share, size } from "../../../server/lib/amounts.ts";

/** What Figures and Measure draw: the figure, and its unit smaller beside it. */
export type Reading = { value: string; unit?: string };

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number, by = 2) => String(n).padStart(by, "0");
const pluralOf = (one: string) => (/[^aeiou]y$/.test(one) ? `${one.slice(0, -1)}ies` : /(s|x|ch|sh)$/.test(one) ? `${one}es` : `${one}s`);
/** The word alone, where its figure stands apart: "time", "times". */
export const noun = (n: number, one: string, many = pluralOf(one)) => (n === 1 ? one : many);
/** 1 run, 3 runs, 12,345 queries. */
export const times = (n: number, one: string, many = pluralOf(one)) => `${count(n)} ${noun(n, one, many)}`;
/** What was asked of a store, a provider or a queue: 31 queries, 4 calls, 1 job. */
export const asked = (n: number, kind: string) => times(n, kind === "database" ? "query" : kind === "queue" ? "job" : "call");
/** once, 3 times. */
export const often = (n: number) => (n === 1 ? "once" : `${count(n)} times`);

/** How long it took, or that nobody said it: what is not known is never 0. */
export const took = (ms: number | null | undefined) => (ms === null || ms === undefined ? "\u2013" : length(ms));
/** How long something has been so: whole seconds, since it still counts. 12 s, 1 min 15 s, 41 min. */
export const since = (from: number, now: number) => {
  const seconds = Math.max(0, Math.round((now - from) / 1000));
  return seconds < 60 ? `${seconds} s` : length(seconds * 1000);
};

/** How much of a page moved under its reader: 0.02. */
export const moved = (part: number) => part.toFixed(2);

/** Against another time. Under two points it is the same, and ten times as many is said in times. */
export function change(ratio: number | null): string | undefined {
  if (ratio === null) return undefined;
  if (ratio >= 9) return `×${count(ratio + 1, "short")}`;
  const points = Math.round(ratio * 100);
  return Math.abs(points) < 2 ? "same" : `${points > 0 ? "+" : "−"}${count(Math.abs(points), "short")}%`;
}

/** So many a minute: 120, 4.5, 0.07. Never a 0 for something that happened. */
export const rate = (perMinute: number) => (perMinute >= 10 ? count(perMinute) : perMinute > 0 && perMinute < 0.01 ? "<0.01" : cut(perMinute, perMinute < 1 ? 2 : 1));

/** What was said, with its last unit apart: "1.24 s" is 1.24 and s, "1 min 15 s" is "1 min 15" and s. */
export function read(said: string): Reading {
  const [, value, unit] = /^(.*\d)\s?(%|[A-Za-z]+)$/.exec(said) ?? [];
  return value === undefined ? { value: said } : { value, unit };
}

/** 13:05, 13:05:09, 13:05:09.412. */
export function clock(time: number, to: "minute" | "second" | "thousandth" = "minute"): string {
  const at = new Date(time);
  const minute = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  return to === "minute" ? minute : `${minute}:${pad(at.getSeconds())}${to === "second" ? "" : `.${pad(at.getMilliseconds(), 3)}`}`;
}
/** 2026-12-28 15:26:25.412 +01:00: to be copied, and read anywhere without a doubt. */
export function stamp(time: number): string {
  const at = new Date(time);
  const off = -at.getTimezoneOffset();
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${clock(time, "thousandth")} ${off < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}
/** 24 Dec, and its year only when that day came back since: on 1 January, 31 Dec is still yesterday. */
export function day(time: number, now = Date.now()): string {
  const at = new Date(time);
  return `${at.getDate()} ${MONTHS[at.getMonth()]}${Math.abs(now - time) > 330 * DAY ? ` ${at.getFullYear()}` : ""}`;
}
/** 25 to 26 Dec, 28 Nov to 3 Dec: where there is little room. The month is said once, and the year only when these days came back since. */
export function days(from: number, to: number, now = Date.now()): string {
  const [first, last] = [new Date(from), new Date(to)];
  const end = `${last.getDate()} ${MONTHS[last.getMonth()]}${now - to > 330 * DAY ? ` ${last.getFullYear()}` : ""}`;
  const isOneMonth = first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear();
  return `${first.getDate()}${isOneMonth ? "" : ` ${MONTHS[first.getMonth()]}`} to ${end}`;
}
export const weekday = (time: number) => WEEK[new Date(time).getDay()]!;
/** December, or December 2025 in another year. */
export const month = (time: number, now = Date.now()) => `${LONG[new Date(time).getMonth()]}${new Date(time).getFullYear() === new Date(now).getFullYear() ? "" : ` ${new Date(time).getFullYear()}`}`;
export const isToday = (time: number, now = Date.now()) => new Date(time).toDateString() === new Date(now).toDateString();
/** When, as short as it can be: 13:05 today, 24 Dec before. `full` where there is room or the day matters: 24 Dec, 13:05. */
export const at = (time: number, how: "short" | "full" = "short", now = Date.now()) => (isToday(time, now) ? clock(time) : how === "short" ? day(time, now) : `${day(time, now)}, ${clock(time)}`);
/** "18:52:30", and its day when that is not today: "27 Dec 18:52:30". */
export const moment = (time: number, to: "second" | "thousandth", now = Date.now()) => `${isToday(time, now) ? "" : `${day(time, now)} `}${clock(time, to)}`;
/** To the second today, which tells one line from the next, its day and its hour before: 18:52:30, 27 Dec, 18:52. */
export const precise = (time: number, now = Date.now()) => (isToday(time, now) ? clock(time, "second") : at(time, "full", now));
/** 3 min ago, 2 h ago, Yesterday, 24 Dec. */
export function ago(time: number | null | undefined, now = Date.now()): string {
  if (!time) return "Never";
  const gone = Math.max(0, now - time);
  if (gone < 5000) return "now";
  if (gone >= DAY) return gone < 2 * DAY ? "Yesterday" : day(time, now);
  return `${gone < 59_500 ? `${Math.round(gone / 1000)} s` : gone < 3_570_000 ? `${Math.round(gone / 60_000)} min` : `${Math.round(gone / 3_600_000)} h`} ago`;
}
/** The same where the head of its column says that it is past: "10 min", "2 h", "Yesterday". */
export const seen = (time: number, now = Date.now()) => ago(time, now).replace(/ ago$/, "");
/** in 12 s, in 41 min, in 1 h 20 min. */
export const ahead = (time: number, now = Date.now()) => (time - now <= 5000 ? "now" : `in ${time - now < 60_000 ? `${Math.round((time - now) / 1000)} s` : length(Math.round((time - now) / 60_000) * 60_000)}`);

const countries = new Intl.DisplayNames("en", { type: "region" });
const tongues = new Intl.DisplayNames("en", { type: "language" });
/** FR is France, and fr is French. A code nobody knows is said as it came. */
export const country = (code: string) => named(countries, code);
export const language = (code: string) => named(tongues, code);
const named = (names: Intl.DisplayNames, code: string) => { try { return names.of(code) ?? code; } catch { return code; } };
/** In the middle of a sentence. "API": a name in capitals keeps them. */
export const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const lowerFirst = (text: string) => (/^[A-Z][^A-Z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

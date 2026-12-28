/** How a figure, a length, a share and a moment are written. One way each, wherever they stand: a page formats nothing by itself. */

/** What Figures and Measure draw: the figure, and its unit smaller beside it. */
export type Reading = { value: string; unit?: string };

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const [whole, tenth, short] = [0, 1, 1].map((maximumFractionDigits, i) => new Intl.NumberFormat("en", { maximumFractionDigits, ...(i === 2 && { notation: "compact" }) })) as [Intl.NumberFormat, Intl.NumberFormat, Intl.NumberFormat];
const pad = (n: number, by = 2) => String(n).padStart(by, "0");
/** So many digits after the point, and none that says nothing: 1.2, 12, never 12.0. */
const cut = (value: number, digits: number) => String(Number(value.toFixed(digits)));
/** 1.20 and 1.24 stand one above the other in a column: only a round figure loses its digits. */
const even = (value: number, digits: number) => value.toFixed(digits).replace(/\.0+$/, "");

/** 12,345. `short` is for an axis or a tick, where there is no room: 12.3K. */
export const count = (n: number, how?: "short") => (how && Math.abs(n) >= 10_000 ? short : Math.abs(n) < 10 ? tenth : whole).format(n);

const pluralOf = (one: string) => (/[^aeiou]y$/.test(one) ? `${one.slice(0, -1)}ies` : /(s|x|ch|sh)$/.test(one) ? `${one}es` : `${one}s`);
/** The word alone, where its figure stands apart: "time", "times". */
export const noun = (n: number, one: string, many = pluralOf(one)) => (n === 1 ? one : many);
/** 1 run, 3 runs, 12,345 queries. */
export const times = (n: number, one: string, many = pluralOf(one)) => `${count(n)} ${noun(n, one, many)}`;
/** What was asked of a store, a provider or a queue: 31 queries, 4 calls, 1 job. */
export const asked = (n: number, kind: string) => times(n, kind === "database" ? "query" : kind === "queue" ? "job" : "call");
/** once, 3 times. */
export const often = (n: number) => (n === 1 ? "once" : `${count(n)} times`);

/** 0.4 ms, 940 ms, 1.24 s, 12.4 s, 1 min 15 s, 41 min, 27 h 47 min, 3 days. Two units at most, and the second only while it changes something. */
export function length(ms: number): string {
  const long = Math.max(0, ms);
  if (long < 1) return long === 0 ? "0 ms" : long < 0.1 ? "<0.1 ms" : `${cut(long, 1)} ms`;
  if (long < 999.5) return `${Math.round(long)} ms`;
  if (long < 59_950) return `${even(long / 1000, long < 9_995 ? 2 : 1)} s`;
  const seconds = Math.round(long / 1000);
  if (seconds < 600) return seconds % 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds / 60} min`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
  return `${Math.round(minutes / 1440)} days`;
}
/** How long something has been so: whole seconds, since it still counts. 12 s, 1 min 15 s, 41 min. */
export const since = (from: number, now: number) => {
  const seconds = Math.max(0, Math.round((now - from) / 1000));
  return seconds < 60 ? `${seconds} s` : length(seconds * 1000);
};

/** How much of a page moved under its reader: 0.02. */
export const moved = (part: number) => part.toFixed(2);
/** How long after the start of something: 0:18, 4:10, 1:02:45. For what follows step by step, on one clock. */
export function after(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  return `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds % 60)}`;
}

/** A part of a whole, from 0 to 1: 0.4%, 4.8%, 59.6%. A few among many are never none, and nearly all is never all. `short`: 59%, where a tenth of a point changes nothing. */
export function share(part: number, how?: "short"): string {
  if (!(part > 0)) return "0%";
  if (part >= 1) return "100%";
  if (how && part >= 0.0995 && part <= 0.99) return `${Math.round(part * 100)}%`;
  if (part < 0.0001) return "<0.01%";
  if (part > 0.9999) return ">99.99%";
  // Towards 100 it goes down, not up: what failed must still be seen.
  return part > 0.99 ? `${Math.floor(part * 10_000 + 1e-6) / 100}%` : `${cut(part * 100, part < 0.01 ? 2 : 1)}%`;
}
/** Against another time. Under two points it is the same, and ten times as many is said in times. */
export function change(ratio: number | null): string | undefined {
  if (ratio === null) return undefined;
  if (ratio >= 9) return `×${count(ratio + 1, "short")}`;
  const points = Math.round(ratio * 100);
  return Math.abs(points) < 2 ? "same" : `${points > 0 ? "+" : "−"}${count(Math.abs(points), "short")}%`;
}

/** 512 B, 1.4 KB, 105 KB, 2.2 GB. */
export function size(bytes: number): string {
  let left = bytes;
  for (const unit of ["B", "KB", "MB", "GB"]) {
    if (left < 1023.5) return `${unit === "B" || left >= 99.95 ? Math.round(left) : cut(left, 1)} ${unit}`;
    left /= 1024;
  }
  return `${cut(left, 1)} TB`;
}
/** So many a minute: 120, 4.5, 0.07. Never a 0 for something that happened. */
export const rate = (perMinute: number) => (perMinute >= 10 ? count(perMinute) : perMinute > 0 && perMinute < 0.01 ? "<0.01" : cut(perMinute, perMinute < 1 ? 2 : 1));

const purse = new Map<string, Intl.NumberFormat>();
/** €18,420.50, $0.0042. `short`: €18.4K. */
export function money(value: number, currency = "USD", how?: "short"): string {
  const big = Math.abs(value);
  const small = big > 0 && big < 0.1;
  const key = `${currency} ${small} ${how && big >= 1000} ${how && Number.isInteger(value)}`;
  if (!purse.has(key)) purse.set(key, new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "narrowSymbol", ...(small ? { maximumSignificantDigits: 2 } : how && big >= 1000 ? { notation: "compact", maximumFractionDigits: 1 } : how && Number.isInteger(value) ? { maximumFractionDigits: 0 } : {}) }));
  return purse.get(key)!.format(value).replace(/k$/, "K");
}

/** Names a store or a metric gives its units, in the one it is counted in here. */
const IN: Record<string, (value: number, how?: "short") => string> = {
  "ns": (value) => length(value / 1e6), "us": (value) => length(value / 1000), "ms": (value) => length(value), "s": (value) => length(value * 1000), "min": (value) => length(value * 60_000), "h": (value) => length(value * 3_600_000),
  // One thing in percent of another, or the work of four processors, is no part of a whole: it can pass 100.
  "%": (value, how) => (value > 100 ? `${value < 1000 ? cut(value, 1) : count(value, how)}%` : share(value / 100)), "By": (value) => size(value), "B": (value) => size(value), "KB": (value) => size(value * 1024), "MB": (value) => size(value * 1_048_576), "GB": (value) => size(value * 1_073_741_824),
  "x": (value) => `${cut(value, Math.abs(value) < 10 ? 1 : 0)}x`,
};
/** Any number, in what it is counted in: `figure(75, "s")` is "1 min 15 s". Its digits stop where they say nothing. */
export function figure(value: number, unit = "", how?: "short"): string {
  if (Object.hasOwn(IN, unit)) return value < 0 ? `−${IN[unit]!(-value, how)}` : IN[unit]!(value, how);
  const big = Math.abs(value);
  const said = big >= 10_000 && how ? short.format(value) : big >= 1000 ? whole.format(value) : cut(value, big >= 10 ? 1 : 2);
  // A percentage touches its figure, whatever it is a part of.
  return unit && unit !== "1" ? `${said}${unit.startsWith("%") ? "" : " "}${unit}` : said;
}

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
/** 24 Dec, and its year when it is another one. */
export function day(time: number, now = Date.now()): string {
  const at = new Date(time);
  return `${at.getDate()} ${MONTHS[at.getMonth()]}${at.getFullYear() === new Date(now).getFullYear() ? "" : ` ${at.getFullYear()}`}`;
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
const isToday = (time: number, now: number) => new Date(time).toDateString() === new Date(now).toDateString();
/** When, as short as it can be: 13:05 today, 24 Dec before. `full` where there is room or the day matters: 24 Dec, 13:05. */
export const at = (time: number, how: "short" | "full" = "short", now = Date.now()) => (isToday(time, now) ? clock(time) : how === "short" ? day(time, now) : `${day(time, now)}, ${clock(time)}`);
/** "18:52:30", and its day when that is not today: "27 Dec 18:52:30". */
export const moment = (time: number, to: "second" | "thousandth", now = Date.now()) => `${isToday(time, now) ? "" : `${day(time, now)} `}${clock(time, to)}`;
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

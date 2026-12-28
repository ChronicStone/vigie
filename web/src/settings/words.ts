import { weekday } from "../lib/say.ts";

const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const hour = (at: number) => time.format(at);
export const date = (at: number) => day.format(at);
const isToday = (at: number, now: number) => new Date(at).toDateString() === new Date(now).toDateString();
/** "14:43" today, "19 Dec" before. */
export const when = (at: number, now = Date.now()) => (isToday(at, now) ? time : day).format(at);

/** "Today", "Yesterday", "22 Dec", over the lines of a day. */
export const dayOf = (at: number, now = Date.now()) => (isToday(at, now) ? "Today" : isToday(at, now - DAY) ? "Yesterday" : day.format(at));

/** What its name leaves out: "27 Dec" under Today, "Tuesday" under 22 Dec. */
export const underDay = (at: number, now = Date.now()) => (dayOf(at, now) === day.format(at) ? weekday(at) : day.format(at));

/** "Today 08:02", "Yesterday 22:41", "23 Dec 09:10". */
export const moment = (at: number, now = Date.now()) => `${dayOf(at, now)} ${time.format(at)}`;

/** The same inside a sentence: "yesterday, 22:41", "23 Dec, 09:10". */
export const inWords = (at: number, now = Date.now()) => `${dayOf(at, now).replace(/^[TY]/, (first) => first.toLowerCase())}, ${time.format(at)}`;

/** When someone was here: "Now", "12 min ago", "Yesterday", "22 Dec". */
export function seen(at: number | null, now = Date.now()) {
  if (at === null) return "Never";
  const since = now - at;
  if (since < 5 * MINUTE) return "Now";
  if (since < HOUR) return `${Math.round(since / MINUTE)} min ago`;
  if (since < 12 * HOUR || isToday(at, now)) return `${Math.round(since / HOUR)} h ago`;
  return isToday(at, now - DAY) ? "Yesterday" : day.format(at);
}

/** What is left before an end: "8 min", "5 h", "78 days". */
export function left(until: number, now = Date.now()) {
  const ms = until - now;
  if (ms <= 0) return "Ended";
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))} min`;
  if (ms < 2 * DAY) return `${Math.round(ms / HOUR)} h`;
  return `${Math.round(ms / DAY)} days`;
}

export const counted = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

/** How long a rule lasts: "14 days", "1 year". */
export const longFor = (days: number) => (days % 365 === 0 && days > 0 ? counted(days / 365, "year") : counted(days, "day"));

const BROWSERS = [["Edg/", "Edge"], ["OPR/", "Opera"], ["Firefox/", "Firefox"], ["Chrome/", "Chrome"], ["Safari/", "Safari"]] as const;
const SYSTEMS = [["iPhone", "iPhone"], ["iPad", "iPad"], ["Android", "Android"], ["Windows", "Windows"], ["Mac OS X", "macOS"], ["Linux", "Linux"]] as const;
/** "Chrome, macOS". Another program keeps its first word: "curl". */
export function browserOf(userAgent: string | null) {
  if (!userAgent) return "Unknown";
  const [browser, system] = [BROWSERS, SYSTEMS].map((known) => known.find(([mark]) => userAgent.includes(mark))?.[1]);
  return [browser ?? userAgent.split(/[/\s]/)[0]!, system].filter(Boolean).join(", ");
}

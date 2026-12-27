import { refuse } from "./refuse.ts";

const UNITS = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
export const DAY = UNITS.d;
export type Period = { from: number; to: number };

const HOW = 'Write a length ("24h", "7d"), a day ("today", "yesterday"), or a time ("2026-12-24T08:00Z").';
const startOfDay = (at: number) => Math.floor(at / DAY) * DAY;

/** A moment as agents write it. Without a zone it is UTC, and the answer says which moment was understood. */
export function momentOf(text: string, now: number, name = "since"): number {
  const said = text.trim();
  const length = said.match(/^(\d+(?:\.\d+)?)\s*(m|h|d|w)$/i);
  if (length) return now - Number(length[1]) * UNITS[length[2]!.toLowerCase() as keyof typeof UNITS];
  if (said === "now") return now;
  if (said === "today") return startOfDay(now);
  if (said === "yesterday") return startOfDay(now) - DAY;
  if (/^\d{13}$/.test(said)) return Number(said);
  if (/^\d{4}-\d{2}-\d{2}/.test(said)) {
    const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(said) ? said : `${said.replace(" ", "T")}${said.length > 10 ? "" : "T00:00"}Z`;
    const at = Date.parse(zoned);
    if (Number.isFinite(at)) return at;
  }
  return refuse(`"${text}" is not a time for ${name}.`, HOW);
}

/** "2026-12-24T08:00Z/2026-12-24T09:00Z", or one word for a whole day. */
export function periodOf(text: string, now: number, name: string): Period {
  const [from, to] = text.split("/");
  if (to) return inOrder({ from: momentOf(from!, now, name), to: momentOf(to, now, name) }, name);
  if (text === "yesterday") return { from: startOfDay(now) - DAY, to: startOfDay(now) };
  return inOrder({ from: momentOf(text, now, name), to: now }, name);
}

export function inOrder(period: Period, name = "since"): Period {
  return period.from < period.to ? period : refuse(`${name} starts at ${iso(period.from)}, which is not before its end, ${iso(period.to)}.`);
}

/** To the second, with its zone. */
export const iso = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");

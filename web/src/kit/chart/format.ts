import { DAY, type Span } from "./scale.ts";

export const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const seconds = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const count = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** 7, 0.4, 1,073, 29.4K. */
export const compact = (value: number) => (Math.abs(value) >= 10_000 ? short.format(value) : (Math.abs(value) < 10 ? count : whole).format(value));
export const compactTick = (value: number) => (Math.abs(value) >= 1000 ? short : count).format(value);

/** A tick says what changes from one to the next: the day, or the time. */
export const tickLabel = (at: number, step: number) => (step >= DAY ? day : step < 60_000 ? seconds : clock).format(at);

/** 14:05, or 14:05 to 14:10 for a bar that adds up a length of time. */
export function moment(at: number, size: number, [from, to]: Span, range: boolean) {
  const time = size < 60_000 ? seconds : clock;
  const date = to - from > DAY ? `${day.format(at)} ` : "";
  if (size >= DAY) return range && size > DAY ? `${day.format(at)} to ${day.format(at + size - 1)}` : day.format(at);
  return `${date}${time.format(at)}${range ? ` to ${time.format(at + size)}` : ""}`;
}

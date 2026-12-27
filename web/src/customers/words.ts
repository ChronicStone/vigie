import type { Trouble } from "@server/api/customers.ts";
import * as say from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";

export const customerOf = ({ of, id, name }: { of: "accounts" | "people"; id: string; name?: string }): Subject => ({ is: of === "accounts" ? "account" : "person", id, name });
export const customerTo = (of: Parameters<typeof customerOf>[0]) => toOf(customerOf(of)).to;

/** "Order 7781 waits 41 min", "Card declined is not handled, 3 times". */
export const troubleOf = ({ says, waits, at, times }: Pick<Trouble, "says" | "waits" | "at" | "times">, now: number) => (waits ? `${says} ${say.since(at, now)}` : timesOf({ says, times }));
export const timesOf = ({ says, times }: { says: string; times: number }) => (times > 1 ? `${says}, ${say.often(times)}` : says);

const HOUR = 3_600_000;
const STEPS = [HOUR / 12, HOUR / 6, HOUR / 4, HOUR / 2, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR, 48 * HOUR, 168 * HOUR];
/** Round hours on the reader's own clock, as many as `most` allows. */
export function hoursOf([from, to]: readonly [number, number], most: number) {
  const step = STEPS.find((each) => (to - from) / each <= most) ?? STEPS.at(-1)!;
  const zone = new Date(from).getTimezoneOffset() * 60_000;
  const ticks: number[] = [];
  for (let at = Math.ceil((from - zone) / step) * step + zone; at < to; at += step) ticks.push(at);
  return ticks;
}
/** When they were seen, alone in its place, so with a capital. */
export function agoOf(time: number, now = Date.now()) {
  const said = say.ago(time, now);
  return said === "now" ? "Now" : said;
}

/** What someone is worth, in what the app counts it in. */
export const worthOf = (value: number, currency: string | undefined) => (currency ? say.money(value, currency) : say.count(value));

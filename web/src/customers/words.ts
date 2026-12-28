import type { Trouble } from "@server/api/customers.ts";
import * as say from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";

export const customerOf = ({ of, id, name }: { of: "accounts" | "people"; id: string; name?: string }): Subject => ({ is: of === "accounts" ? "account" : "person", id, name });
export const customerTo = (of: Parameters<typeof customerOf>[0]) => toOf(customerOf(of)).to;

/** "Order 7781 waits 41 min", "Card declined is not handled, 3 times". */
export const troubleOf = ({ says, waits, at, times }: Pick<Trouble, "says" | "waits" | "at" | "times">, now: number) => (waits ? `${says} ${say.since(at, now)}` : timesOf({ says, times }));
export const timesOf = ({ says, times }: { says: string; times: number }) => (times > 1 ? `${says}, ${say.often(times)}` : says);

/** When they were seen, alone in its place, so with a capital. */
export function agoOf(time: number, now = Date.now()) {
  const said = say.ago(time, now);
  return said === "now" ? "Now" : said;
}

/** What someone is worth, in what the app counts it in. */
export const worthOf = (value: number, currency: string | undefined) => (currency ? say.money(value, currency) : say.count(value));

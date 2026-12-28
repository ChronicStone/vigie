import { span } from "@web/lib/format.ts";
import { clock, day, length, share } from "../lib/say.ts";
import { compact } from "../kit/chart/format.ts";

export const dayOf = (at: number) => day(at);
export const hourOf = (at: number) => clock(at);

const short = (value: number) => (Math.abs(value) >= 100 ? Math.round(value) : Number(value.toPrecision(2)));
/** 41 min, 1.2 s, 0.7%, 2.2 GB, 212: what an alert measures, as people say it. */
export function shown(value: number, unit: string): string {
  switch (unit) {
    case "s":
      return value < 1 ? "0 s" : span(value * 1000);
    case "ms":
      return length(value);
    case "%":
      return share(value / 100);
    case "x":
      return `${short(value)}${unit}`;
    case "MB":
      return value < 1024 ? `${Math.round(value)} MB` : `${short(value / 1024)} GB`;
    default:
      // "742% of its budget" has no room before its sign.
      return unit ? `${compact(value)}${unit.startsWith("%") ? "" : " "}${unit}` : compact(value);
  }
}

/** A length as everywhere else, and never under a minute: alerts are looked at each minute. */
export const lasts = (ms: number) => span(Math.max(60_000, ms));
export { count, lowerFirst, often as times } from "../lib/say.ts";

/** The name of an alert over what it watches: "GET /cart runs at most 20 queries" is "Runs at most 20 queries" there, as the route stands under it. */
export const titleOver = (name: string, watches: string) => (name.startsWith(`${watches} `) ? name.charAt(watches.length + 1).toUpperCase() + name.slice(watches.length + 2) : name);

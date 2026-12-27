import { type Duration } from "../../sdk/json/index.ts";
import { refuse } from "./refused.ts";

const UNITS = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };
export const milliseconds = (duration: Duration) => Number.parseFloat(duration) * UNITS[duration.replace(/^[\d.e+-]+/i, "") as keyof typeof UNITS];

export type Period = { from: number; to: number };
export type Buckets = Period & { step: number };

const STEPS: Duration[] = ["1s", "5s", "10s", "30s", "1m", "5m", "10m", "30m", "1h", "3h", "6h", "12h", "1d", "7d"];
const ON_SCREEN = 60;
const MOST = 1_000;

/** Cuts a period in equal steps, each on a whole one: 09:00, 10:00. The first may begin before the period, and then counts only what is inside it. */
export function cut({ from, to }: Period, over: "auto" | Duration, at: string): Buckets {
  const step = over === "auto" ? (STEPS.map(milliseconds).find((each) => (to - from) / each <= ON_SCREEN) ?? milliseconds("30d")) : Math.round(milliseconds(over));
  const start = Math.floor(from / step) * step;
  if ((to - start) / step > MOST) refuse(at, `One point every ${over} makes more than ${MOST} points.`, 'Use a longer step, or "auto".');
  return { from: start, to, step };
}

export const moments = ({ from, to, step }: Buckets) => Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step);

import { count, rate } from "./say.ts";

export { rate } from "./say.ts";

/** Under one in ten minutes a rate tells nothing: the figure counts the period. */
export const isSeldom = (perMinute: number) => perMinute > 0 && perMinute < 0.1;
const paced = (perMinute: number, [from, to]: readonly [number, number], before?: number) => {
  const say = (each: number) => (isSeldom(perMinute) ? count(Math.round((each * (to - from)) / 60_000)) : rate(each));
  return { value: say(perMinute), note: before ? `was ${say(before)}` : undefined };
};
/** A figure "Calls a minute", or "Calls 4" when it is seldom. */
export const pace = (what: string, perMinute: number, period: readonly [number, number], before?: number) => ({ label: isSeldom(perMinute) ? what : `${what} a minute`, ...paced(perMinute, period, before) });
/** The same where the unit has room after the figure: "Calls", "6.2 /min". */
export const paceOf = (what: string, perMinute: number, period: readonly [number, number], before?: number) => ({ label: what, ...paced(perMinute, period, before), unit: isSeldom(perMinute) ? undefined : "/min" });

/** What was counted in each step, a minute. The first and the last one are only partly in the period. */
export const ratesOf = ({ start, step, values }: { start: number; step: number; values: readonly number[] }, [from, to]: readonly [number, number]) =>
  values.map((value, nth) => value / Math.max(1, (Math.min(to, start + (nth + 1) * step) - Math.max(from, start + nth * step)) / 60_000));

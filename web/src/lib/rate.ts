import { count, rate } from "./say.ts";

export { rate } from "./say.ts";

/** A figure "Calls a minute". Under one in ten minutes a rate tells nothing: the figure counts the period, "Calls 4". */
export function pace(what: string, perMinute: number, [from, to]: readonly [number, number], before?: number) {
  const seldom = perMinute > 0 && perMinute < 0.1;
  const say = (each: number) => (seldom ? count(Math.round((each * (to - from)) / 60_000)) : rate(each));
  return { label: seldom ? what : `${what} a minute`, value: say(perMinute), note: before ? `was ${say(before)}` : undefined };
}

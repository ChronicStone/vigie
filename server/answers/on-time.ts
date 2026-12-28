import { nextRun } from "../state/heartbeats.ts";

/** Every so many milliseconds, or once a day at an hour of a place. `on`: only these days of the week, as cron counts them. */
export type Plan = { every: number; at: string; timezone: string; on?: string; /** Once a month, on this day, or on the last one of a shorter month. */ day?: number; /** Five fields that say it instead of an hour. */ cron?: string };

export function periodOf(every: string | undefined) {
  const match = every?.match(/^(\d+)(s|m|h)$/);
  return match ? Number(match[1]) * { s: 1000, m: 60_000, h: 3_600_000 }[match[2] as "s"] : 0;
}

/** When it runs after `from` and before `to`, the first ones. */
export function plannedOf(plan: Plan, from: number, to: number, most: number): number[] {
  const found: number[] = [];
  if (plan.every) for (let at = Math.floor(from / plan.every) * plan.every + plan.every; at < to && found.length < most; at += plan.every) found.push(at);
  else {
    const { day, timezone } = plan;
    const [hour, minute] = plan.at.split(":").map(Number);
    const clock = { cron: plan.cron ?? `${minute} ${hour} ${!day ? "*" : day > 28 ? "28-31" : day} * ${plan.on ?? "*"}`, timezone };
    for (let at = nextRun(clock, from); at !== null && at < to && found.length < most; at = nextRun(clock, at)) if (!day || day <= 28 || isMonthly(at, day, timezone)) found.push(at);
  }
  return found;
}

const DAY = 86_400_000;
/** How far apart its runs are: the shortest of the next ones, as what runs on weekdays runs once a day. 0 when it has no second one. */
export function gapOf(plan: Plan, from: number): number {
  if (plan.every) return plan.every;
  const next = plannedOf(plan, from, from + 800 * DAY, 4);
  return next.length > 1 ? Math.min(...next.slice(1).map((at, i) => at - next[i]!)) : 0;
}
function isMonthly(at: number, day: number, timeZone: string) {
  const dayOf = (moment: number) => Number(new Intl.DateTimeFormat("en", { day: "numeric", timeZone }).format(moment));
  return dayOf(at) === day || (dayOf(at) < day && dayOf(at + DAY) === 1);
}

const EARLY = 60_000;
/** The times nothing came. A run that starts late is late, not missed: it is missed once the next one is due, or once `grace` is over and still nothing came. */
export function missedOf({ plan, runs, last, from, now, grace }: { plan: Plan; runs: readonly number[]; last: number; from: number; now: number; grace: number }): number[] {
  // A clock that ticks can start from any second: its times are counted from its last run.
  const wait = Math.max(grace, plan.every);
  const planned = plan.every ? (now - last > plan.every + wait ? stepsAfter(last, plan.every, now) : []) : plannedOf(plan, from - 1, now, DAY / 60_000);
  return planned.filter((at, i) => at >= from && now - at > (plan.every ? 0 : grace) && !runs.some((run) => run >= at - EARLY && run < (planned[i + 1] ?? Infinity) - EARLY));
}
function stepsAfter(last: number, every: number, now: number) {
  const first = Math.ceil((last + every / 2) / every) * every;
  return Array.from({ length: Math.min(1440, Math.max(0, Math.floor((now - first) / every) + 1)) }, (_, i) => first + i * every);
}

const ENOUGH = 5;
/** One worker ran it each of the last times: when that one is gone, nobody runs it. */
export const blamed = (workers: readonly string[]) => (workers.length >= ENOUGH && workers[0] && workers.every((name) => name === workers[0]) ? workers[0] : "");

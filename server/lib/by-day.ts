const DAY = 86_400_000;
export const WEEK_DAYS = 7;

/** How many fell in each of the last seven times 24 hours, the oldest first: their sum is the week, wherever its reader lives. */
export function byDay(at: readonly number[], now: number): number[] {
  const days = Array<number>(WEEK_DAYS).fill(0);
  for (const one of at) {
    const ago = Math.max(0, Math.floor((now - one) / DAY));
    if (ago < WEEK_DAYS) days[WEEK_DAYS - 1 - ago]! += 1;
  }
  return days;
}

/** The first moment of the day that `at` is in, where its reader lives. */
export function dayStart(at: number, timeZone: string): number {
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const into = (moment: number) => {
    const part = Object.fromEntries(clock.formatToParts(moment).map(({ type, value }) => [type, Number(value)]));
    return (part.hour! * 3600 + part.minute! * 60 + part.second!) * 1000 + (moment % 1000);
  };
  const first = at - into(at);
  // The clocks may have changed since midnight.
  const off = into(first);
  return off > DAY / 2 ? first + DAY - off : first - off;
}

const MINUTE = 60_000;
/** Shorter ones are looked at by the second. */
const LEAST = 5 * MINUTE;

/**
 * The period that is asked, on whole minutes, as the tables by minute can count it. Every page and every tool asks this
 * one, so the same fact is the same number in all of them. One that ends now goes on to now. It is never longer than what
 * was asked: seven days and some seconds would be drawn, and compared, as eight.
 */
export function wholeMinutes<P extends { from: number; to: number }>(asked: P, now = Date.now()): P {
  if (asked.to - asked.from < LEAST) return asked;
  const end = Math.ceil(asked.to / MINUTE) * MINUTE;
  return { ...asked, from: Math.ceil(asked.from / MINUTE) * MINUTE, to: end > now ? asked.to : end };
}

import { useSyncExternalStore } from "react";

const [SECOND, MINUTE] = [1000, 60_000];
const [LIVE, STILL, SLOWEST] = [5 * SECOND, 15 * SECOND, 5 * MINUTE];

/** How long a page may stand before it asks again: a minute changes nothing in thirty days. `null`: a period with an end of its own never moves. */
export const paceOf = (period: number | null, live: boolean) => (period === null ? Infinity : live ? LIVE : Math.min(SLOWEST, Math.max(STILL, period / 360)));

/**
 * The "now" of every page, the same for all that is on screen, so an answer is asked once and kept. It moves in steps, waits while
 * nobody looks, and catches up when someone comes back or opens something.
 */
export function clockFrom(time: () => number, hidden: () => boolean) {
  let [pace, live] = [STILL, false];
  const read = () => Math.floor(time() / (live ? LIVE : STILL)) * (live ? LIVE : STILL);
  let now = read();
  const told = new Set<() => void>();
  const move = (after: number) => {
    if (hidden() || time() - now < after) return;
    now = read();
    told.forEach((tell) => tell());
  };
  return {
    now: () => now,
    tick: () => move(pace),
    /** Someone is here, or went somewhere: what they see is of this moment. */
    wake: () => move(live ? LIVE : STILL),
    /** They changed something: a moment that ends before that would show the page as it was. */
    acted: () => { now = Math.floor(time() / SECOND) * SECOND + SECOND; told.forEach((tell) => tell()); },
    setPace: (period: number | null, isLive: boolean) => { [pace, live] = [paceOf(period, isLive), isLive]; },
    subscribe: (tell: () => void) => { told.add(tell); return () => void told.delete(tell); },
  };
}

export const clock = clockFrom(Date.now, () => typeof document !== "undefined" && document.hidden);
if (typeof document !== "undefined") {
  setInterval(clock.tick, LIVE);
  document.addEventListener("visibilitychange", clock.wake);
}
export const useNow = () => useSyncExternalStore(clock.subscribe, clock.now, clock.now);

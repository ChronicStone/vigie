import { GOES_ON } from "./tries.ts";

/** What tells the tries of one run from the next run: when it began and ended, its number, how it went, and the word it ended with. */
export type Tried = { n: number; start: number; /** 0 while it runs. */ ended: number; failed: boolean; type: string };

const goesOn = (type: string) => (GOES_ON as readonly string[]).includes(type);

/**
 * Some apps give every run of a job the same id: a schedule that wakes each minute is one row in their table, for years. Each time it wakes is a run of its own, and its tries are its own.
 * A new one begins when the last had ended for good and the numbers start again. A failure that nobody said was the end may be tried again, and so may one that a person put back.
 */
export function roundsOf<T extends Tried>(tries: readonly T[], acts: readonly { at: number }[] = []): T[][] {
  const rounds: T[][] = [];
  for (const one of tries) {
    const last = rounds.at(-1)?.at(-1);
    const over = last !== undefined && last.ended > 0 && !goesOn(last.type) && (!last.failed || last.type !== "");
    const byHand = last !== undefined && acts.some(({ at }) => at >= last.ended && at <= one.start);
    if (!last || (over && one.n <= last.n && !byHand)) rounds.push([one]);
    else rounds.at(-1)!.push(one);
  }
  // Put back, and nobody took it since: nothing ran, so the last run is still the one before.
  if (rounds.length > 1 && rounds.at(-1)!.every(({ ended, type }) => ended > 0 && type === "REQUEUED")) rounds.at(-1)!.unshift(...rounds.splice(-2, 1)[0]!);
  return rounds;
}

/** How often it runs, from when its last ones began. 0 when it ran less than four times, or at no pace. */
export function paceOf(starts: readonly number[]): number {
  const gaps = starts.slice(1).map((at, i) => at - starts[i]!).toSorted((a, b) => a - b);
  const middle = gaps[Math.floor(gaps.length / 2)] ?? 0;
  const steady = gaps.filter((gap) => Math.abs(gap - middle) <= middle * 0.25).length;
  return gaps.length >= 3 && steady >= gaps.length * 0.7 ? middle : 0;
}

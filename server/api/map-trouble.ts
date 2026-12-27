/** What is wrong with one place of the map, and since when. `share` is the part that failed since then. */
export type Trouble = { at: number; says: "Fails" | "Refuses" | "Blocked" | "Silent"; share?: number; /** The worker or the provider that is in the way of a queue: its id. */ by?: string };

/** One place over the period: a value for each step. */
export type Counted = { calls: readonly number[]; failed: readonly number[] };

/** A tenth of the calls, and enough of them that it is not one unlucky call. */
const SHARE = 0.1;
const LEAST = 5;
/** Looked at together, so one quiet minute neither starts nor ends a trouble: three steps, or as many as it takes to see fifty calls. */
const STEPS = 3;
const CALLS = 50;

const sum = (values: readonly number[], from: number, to: number) => {
  let total = 0;
  for (let i = Math.max(0, from); i < to; i++) total += values[i]!;
  return total;
};

/** The step it started failing at, when it still fails at the end. */
export function failingSince({ calls, failed }: Counted): { step: number; share: number } | null {
  const end = calls.length;
  let together = Math.min(STEPS, end);
  while (together < end && sum(calls, end - together, end) < CALLS) together++;
  const recent = sum(failed, end - together, end) / Math.max(1, sum(calls, end - together, end));
  if (recent < SHARE) return null;
  // Where the calls that failed stand out most from half of what fails now: a failure here and there before it moves nothing,
  // and a long calm between two outages keeps them apart.
  let [first, over, most] = [end - 1, 0, 0];
  for (let step = end - 1; step >= 0; step--) {
    over += failed[step]! - (recent / 2) * calls[step]!;
    if (failed[step] && over >= most) [first, most] = [step, over];
  }
  const bad = sum(failed, first, end);
  return bad < LEAST ? null : { step: first, share: bad / Math.max(1, sum(calls, first, end)) };
}

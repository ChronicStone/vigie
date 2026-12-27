import { type Answer, certain, lasting, unexplained } from "./answer.ts";

/** What one part of the work takes in a trace, in ms, on average: among the slow ones and among the usual ones. */
export type Part = { part: string; slow: number; usual: number };
export type SlowParts = { parts: readonly Part[]; slow: { traces: number; took: number }; usual: { traces: number; took: number } };

/** The time that no call to anything else explains. */
export const OWN = "own code";
const FEWEST = 20;
const SHARE = 0.5;
const WORTH_SAYING = 50;

/**
 * "The slow ones wait for Parcelo". The slowest 5% are compared with the middle ones, and one part is named when it makes
 * up half of the difference or more, with 20 traces on each side. Otherwise nothing slows it down, or no part alone does.
 */
export function slowPart({ parts, slow, usual }: SlowParts): Answer {
  if (slow.traces < FEWEST || usual.traces < FEWEST) return unexplained(`Too few traces to say what slows it down: ${slow.traces} slow and ${usual.traces} usual ones`);
  const gap = slow.took - usual.took;
  const proof = `The slowest 5% take ${lasting(slow.took)}, the middle ones ${lasting(usual.took)}.`;
  if (gap < WORTH_SAYING || slow.took < usual.took * 1.5) return certain("Nothing slows it down", proof);
  const [most] = parts.toSorted((a, b) => b.slow - b.usual - (a.slow - a.usual));
  if (!most || most.slow - most.usual < gap * SHARE) return unexplained("The slow ones are slower everywhere, not in one part", proof);
  const share = `takes ${lasting(most.slow)} of it in the slow ones, ${lasting(most.usual)} in the others.`;
  return most.part === OWN ? certain("The slow ones spend the time in their own code", proof, `It ${share}`) : certain(`The slow ones wait for ${most.part}`, proof, `${most.part} ${share}`);
}

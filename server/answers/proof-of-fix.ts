import { shortRelease } from "../lib/short-release.ts";
import { type Answer, certain, count, unexplained } from "./answer.ts";

/** What happened since a problem was called fixed, against how often it happened before. */
export type AfterFix = {
  /** Its share of the same work in the week before, from 0 to 1. */
  before: number;
  /** The same work since the release that carries the fix. */
  runs: number;
  errors: number;
  /** The first version that ran after it was called fixed. Without one, the old code still runs. */
  release: string | null;
};

/** Fewer than this were expected: silence is too likely to mean anything. */
const FEWEST = 3;
export const expectedAtOldRate = ({ before, runs }: Pick<AfterFix, "before" | "runs">) => before * runs;

/** "0 errors in 1,240 runs since 2b7c40, 11 expected at the old rate". Never "fixed" because nobody passed by. */
export function proofOfFix(after: AfterFix): Answer & { state: "fixed" | "came-back" | "too-early" } {
  const { errors, runs, release } = after;
  const expected = Math.round(expectedAtOldRate(after));
  const proof = [`${count(expected, "error")} expected at the old rate, in ${count(runs, "run")}.`];
  if (errors) return { ...certain(`${count(errors, "error")} since it was called fixed`, ...proof), state: "came-back" };
  if (!release) return { ...unexplained("Nothing was released since it was called fixed", ...proof), state: "too-early" };
  if (expected < FEWEST) return { ...unexplained(`Too early to say: ${count(expected, "error")} expected so far`, ...proof), state: "too-early" };
  return { ...certain(`0 errors in ${count(runs, "run")} since ${shortRelease(release)}`, ...proof), state: "fixed" };
}

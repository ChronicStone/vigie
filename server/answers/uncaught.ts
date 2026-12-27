import { type Answer, certain, firstSentence, unexplained } from "./answer.ts";

type Work = {
  kind: "request" | "job" | "operation";
  /** What the whole of it ended with: a 5xx, or a job that failed. */
  failed: boolean;
  /** The error recorded on the whole, when it got that far. */
  message?: string;
  /** Errors recorded on the parts, the deepest first. */
  inside: readonly { message: string; where: string }[];
};

/**
 * "The parcel address was refused, and nothing caught it". Said when the error reached the top and the work failed.
 * Otherwise the work went on, or no cause was recorded and the closest error is given as what it is.
 */
export function uncaught({ kind, failed, message, inside }: Work): Answer | undefined {
  const [deepest] = inside;
  const proof = deepest ? [`The closest error is in ${deepest.where}: ${firstSentence(deepest.message)}.`] : [];
  if (failed && message) return certain(`${firstSentence(message)}, and nothing caught it`, `The ${kind} failed.`, ...proof);
  if (failed && deepest) return unexplained(`The ${kind} failed with no cause recorded. The closest error is in ${deepest.where}: ${firstSentence(deepest.message)}.`);
  if (failed) return unexplained(`The ${kind} failed with no cause recorded.`);
  if (deepest) return certain(`${firstSentence(deepest.message)}. The ${kind} went on.`, ...proof);
  return undefined;
}

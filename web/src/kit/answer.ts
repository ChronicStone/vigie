/** Two seconds without an answer deserve a word. Ten mean that something is down. */
export const SLOW = 2_000;
export const LOST = 10_000;

export type Phase =
  /** The data is there and good. */
  | "ready"
  /** Asked less than two seconds ago. */
  | "loading"
  | "slow"
  /** Nothing came, and nothing will without a new try. */
  | "unreachable"
  /** The server answered no. */
  | "failed"
  /** The last good data, while the newest does not come. */
  | "stale";

export function phaseOf({ has, refused, down, waited }: { /** There is data to show. */ has: boolean; /** The last try ended with an answer that is an error. */ refused: boolean; /** The last try ended without an answer. */ down: boolean; /** For how long the current try has run. */ waited: number }): Phase {
  const lost = down || waited >= LOST;
  if (has) return lost || refused ? "stale" : "ready";
  if (lost) return "unreachable";
  if (refused) return "failed";
  return waited >= SLOW ? "slow" : "loading";
}

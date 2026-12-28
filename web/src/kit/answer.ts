import { useEffect, useId, useSyncExternalStore } from "react";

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

/** The figures on screen are no longer the newest: since when, and the way to ask again. */
export interface Lost { since: number; /** Asked again, and nothing came yet. */ asks: boolean; retry: () => void }
const all = new Map<string, Lost>();
const readers = new Set<() => void>();
/** One for the whole page: the oldest of them, and all of them asked again. */
let one: Lost | null = null;
function tell(id: string, lost: Lost | null) {
  if (lost) all.set(id, lost);
  else if (!all.delete(id)) return;
  const each = [...all.values()];
  one = each.length ? { since: Math.min(...each.map(({ since }) => since)), asks: each.some(({ asks }) => asks), retry: () => each.forEach(({ retry }) => retry()) } : null;
  for (const read of readers) read();
}

/** An answer that stays on screen while the newest does not come says it here, never over its figures. */
export function useTellLost(isLost: boolean, { since, asks, retry }: Lost) {
  const id = useId();
  useEffect(() => { tell(id, isLost ? { since, asks, retry } : null); }, [id, isLost, since, asks, retry]);
  useEffect(() => () => tell(id, null), [id]);
}
/** What the top bar says of the page: null while every answer is good. */
export const useLost = () => useSyncExternalStore((read) => { readers.add(read); return () => void readers.delete(read); }, () => one, () => null);

import { createContext, useEffect, useId, useSyncExternalStore } from "react";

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

let isLong = false;
/** Where nothing runs over what waits, the bar says that the wait is long. */
export function tellLong(is: boolean) { isLong = is; for (const read of readers) read(); }
export const useLong = () => useSyncExternalStore((read) => { readers.add(read); return () => void readers.delete(read); }, () => isLong, () => false);

/** Why a block has nothing to show, and the way to ask again. */
export interface Trouble { /** Nothing answers, whatever is asked: one place says it for the whole page. Otherwise it is of this block alone. */ away: boolean; /** What the server wrote for a person. */ says?: string; working: boolean; /** Left out when it would be the same answer. */ retry?: () => void; /** It is of what was pressed, not of what is shown: it can be put away. */ close?: () => void }
/** What stands here is still to come. Left empty, nothing is known of its answer. */
export interface Wait { /** Over two seconds. */ isSlow?: boolean; trouble?: Trouble | null; /** The whole page waits, not one block of it. */ isPage?: boolean; /** Nothing will come: it is only what the page would be. */ rests?: boolean }
export const Awaited = createContext<Wait>({});
/** The page is of a thing that is there and did nothing in the period: its header says so, and since when. */
export const Quiet = createContext<{ says: string; last?: string; onGo?: () => void } | null>(null);
/** How a block is told that it has nothing to show: its header says so. null outside a block. */
export const Tell = createContext<((trouble: Trouble | null) => void) | null>(null);

/** Every question on screen, and how to ask again the ones that did not come. */
const asked = new Map<string, (() => unknown) | null>();
const waits = new Set<() => void>();
/** One press asks for all of it. */
export const askAll = () => { for (const ask of new Set(asked.values())) ask?.(); };
/** A page where nothing at all came: it is one fact, and not one for each block. */
const isNothing = () => asked.size > 1 && [...asked.values()].every((ask) => ask !== null);
let nothing = false;
/** One of them at least did not come. */
let isShort = false;
function put(id: string, ask: (() => unknown) | null | undefined) {
  if (ask === undefined) asked.delete(id);
  else asked.set(id, ask);
  const was = [nothing, isShort];
  nothing = isNothing();
  isShort = [...asked.values()].some((ask) => ask !== null);
  if (was[0] === nothing && was[1] === isShort) return;
  for (const read of waits) read();
}
const onWaits = (read: () => void) => { waits.add(read); return () => void waits.delete(read); };
/** Something on the page did not come, and says it: nothing goes on running as if it were still on its way. */
export const useShort = () => useSyncExternalStore(onWaits, () => isShort, () => false);
/** Tells whether this one came, and says whether nothing did. undefined: it was not asked, since it is of another answer. */
export function useMissing(isMissing: boolean | undefined, ask: () => unknown): boolean {
  const id = useId();
  useEffect(() => { put(id, isMissing === undefined ? undefined : isMissing ? ask : null); }, [id, isMissing, ask]);
  useEffect(() => () => put(id, undefined), [id]);
  return useSyncExternalStore(onWaits, () => nothing, () => false);
}

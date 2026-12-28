import { useState } from "react";

/** When each row that has just arrived was first there, by its id. */
export type Fresh = ReadonlyMap<string, number>;
/** How long its ground is lit. */
export const LIT = 1200;

interface Asked<T> {
  /** The newest first, and more of the old ones after them as somebody scrolls. */
  rows: T[] | undefined;
  id: (row: T) => string;
  /** The question they answer, the same as long as nothing but the clock has moved: `held`, of `useHeld`. What another question brings has not arrived. */
  of: unknown;
  /** They are the rows of the question before, until its own come. */
  isBefore: boolean;
  live: boolean;
  /** Somebody reads further down. */
  isReading: boolean;
}
export interface Arrived<T> { of: unknown; began: boolean; known: ReadonlySet<string>; waits: ReadonlySet<string>; fresh: Fresh; rows: T[] | undefined }

const [NOBODY, NEVER]: [ReadonlySet<string>, Fresh] = [new Set(), new Map()];

/** What an answer changes: the rows that arrived light, or wait where they would move what is read. */
export function arrive<T>(last: Arrived<T> | null, { rows, id, of, isBefore, live, isReading }: Asked<T>, now: number): Arrived<T> {
  if (!last?.began || last.of !== of || !rows) return { of, began: !isBefore && rows !== undefined, known: new Set(rows?.map(id)), waits: NOBODY, fresh: NEVER, rows };
  // The old ones that a scroll asked for come after all those that were here.
  const end = rows.findLastIndex((row) => last.known.has(id(row)));
  const came = live ? rows.slice(0, end < 0 ? undefined : end).map(id).filter((one) => !last.known.has(one)) : [];
  const waits = came.length ? new Set([...last.waits, ...came]) : last.waits;
  const known = new Set([...last.known, ...rows.map(id)]);
  if (isReading) return { ...last, known, waits, rows: waits.size ? rows.filter((row) => !waits.has(id(row))) : rows };
  const lit = [...last.fresh].filter(([, at]) => now - at < LIT);
  return { ...last, known, waits: NOBODY, fresh: waits.size || lit.length ? new Map([...lit, ...[...waits].map((one) => [one, now] as const)]) : NEVER, rows };
}

/** The rows of a list that follows: `<Table fresh>` lights those that arrive, and while somebody reads they wait, `waits` of them, and nothing moves. */
export function useArriving<T>(asked: Asked<T>): { rows: T[] | undefined; fresh: Fresh; waits: number } {
  const [last, setLast] = useState<{ asked: Asked<T>; held: Arrived<T> } | null>(null);
  const isSame = last && (["rows", "of", "isBefore", "live", "isReading"] as const).every((one) => last.asked[one] === asked[one]);
  const held = isSame ? last.held : arrive(last?.held ?? null, asked, performance.now());
  if (!isSame) setLast({ asked, held });
  return { rows: held.rows, fresh: held.fresh, waits: held.waits.size };
}

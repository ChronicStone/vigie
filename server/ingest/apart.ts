import { AsyncLocalStorage } from "node:async_hooks";

/** The rows of what was read from the disk, by table, beside those that arrive meanwhile. */
export type Lines = Map<string, string[]>;
/** One payload, by the name of its file, and the rows it made. */
export type Payload = { of: string; lines: Lines };
/** What will never be stored as it is. No table: it could not even be read. */
export type Refusal = { of: string; table?: string; rows: number; why: string };
/** What the store said of some payloads: it has them all but these. Null: not now, and all of them are to be sent again. */
export type StoreApart = (payloads: readonly Payload[]) => Promise<Refusal[] | null>;
type Apart = { of: string; ids: number; lines: Lines };
const apart = new AsyncLocalStorage<Apart>();

/**
 * Runs what reads a payload, and keeps the rows it makes in `lines` instead of the queue. `of` names the payload: read again
 * after a stop, it makes the very same rows, so the store knows the sending and takes it once.
 */
export const keepApart = <T>(of: string, lines: Lines, run: () => T): T => apart.run({ of, ids: 0, lines }, run);
export const isApart = () => apart.getStore() !== undefined;
/** Where the rows of a table go here. Undefined: to the queue, as always. */
export function linesApart(table: string): string[] | undefined {
  const lines = apart.getStore()?.lines;
  if (!lines) return undefined;
  if (!lines.has(table)) lines.set(table, []);
  return lines.get(table);
}
/** The end of the id of an event. Any will do, but for a payload that may be read twice. */
export function endOfId(): string {
  const here = apart.getStore();
  return here ? Bun.hash(`${here.of} ${here.ids++}`).toString(36).padStart(6, "0").slice(-6) : Math.random().toString(36).slice(2, 8);
}

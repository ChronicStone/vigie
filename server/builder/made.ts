/**
 * What was defined while definitions were being read, and on which line. Something made and never exported would be ignored
 * without a word, so whoever reads them can say it, and say where.
 */
export type Made = { definition: object; /** The stack at that moment: the caller is in it. */ stack: string };
const LIST: unique symbol = Symbol.for("vigie.made") as never;
const shared = globalThis as { [LIST]?: Made[] };

export function made<T extends object>(definition: T): T {
  shared[LIST]?.push({ definition, stack: new Error().stack ?? "" });
  return definition;
}
/** Where a signal or a flow is written. They come along with what uses them, so they need no export. */
export const written = (place: { kind: "signals" | "flows"; id: string }) => void made(place);
/** From now on, all that is made is added to this list. */
export function noteMade(): readonly Made[] {
  return (shared[LIST] = []);
}

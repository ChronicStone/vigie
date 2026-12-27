/**
 * A name that an application recorded, inside a sentence of Vigie. Whoever sends telemetry chooses it, so it stays on one
 * line, short, and in quotes when it is more than a plain name: it cannot pass for the words around it.
 */
const LONGEST_NAME = 120;
export function asName(name: string) {
  const flat = oneLine(name).replaceAll('"', "'");
  const short = flat.length > LONGEST_NAME ? `${flat.slice(0, LONGEST_NAME)}…` : flat;
  return /^\S*$/.test(short) ? short : `"${short}"`;
}
/** The same, always in quotes. */
export const quotedName = (name: string) => `"${asName(name).replace(/^"|"$/g, "")}"`;
export const asNames = (names: readonly string[]) => names.map(asName).join(", ");

/** Without what starts a line, moves a cursor or hides a word: control characters, and those that turn the direction of a text or have no width. */
export const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]+/gu, " ").trim();

import { asNames, quotedName } from "../lib/as-name.ts";

/** Longer than any name people type. Comparing takes the one length times the other, and what is asked for can be megabytes. */
const LONGEST = 200;

/** The name that was probably meant, or nothing when none is close: a wrong guess is worse than none. */
export function closest(word: string, among: Iterable<string>) {
  if (word.length > LONGEST) return undefined;
  const best = [...among].filter((name) => name.length <= LONGEST).map((name) => ({ name, away: distance(word.toLowerCase(), name.toLowerCase()) })).sort((a, b) => a.away - b.away)[0];
  return best && best.away <= Math.max(1, Math.ceil(Math.max(word.length, best.name.length) / 3)) ? best.name : undefined;
}

/** "Did you mean …?", or the list when it is short enough to read. */
export function suggest(word: string, among: Iterable<string>) {
  const names = [...among];
  const near = closest(word, names);
  if (near) return `Did you mean ${quotedName(near)}?`;
  if (!names.length) return undefined;
  return names.length <= 12 ? `Use one of: ${asNames(names)}.` : `Use one of the ${names.length} that exist, such as ${asNames(names.slice(0, 5))}.`;
}

/** Edits to turn one word into the other. */
function distance(a: string, b: string) {
  let above = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(above[j]! + 1, row[j - 1]! + 1, above[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    above = row;
  }
  return above[b.length]!;
}

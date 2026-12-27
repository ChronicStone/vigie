/** What is known of one of them: a field and its value, the ones people know first. */
export type Trait = readonly [field: string, value: string];
export type Apart = { /** How a filter names it. */ field: string; /** A value, or for a number ">=40" or "<=3". */ value: string; /** How many of those inside have it, and of the others, from 0 to 1. */ inside: number; others: number };

const GAP = 0.12;
const SHOWN = 8;
/** More different numbers than this are compared by how large they are, not one by one. */
const LISTED = 12;

/** Whether two shares differ by more than chance does, among the dozens of fields that are looked at. */
export function isMore(inside: number, of: number, others: number, among: number) {
  const [a, b] = [inside / of, others / Math.max(1, among)];
  const both = (inside + others) / (of + among);
  return a - b > GAP && (among === 0 || a - b > 2.5 * Math.sqrt(both * (1 - both) * (1 / of + 1 / among)));
}

/** The number from which the two sides differ the most: 90% of those inside have 40 or more, 4% of the others. */
export function cutOf(inside: readonly number[], others: readonly number[], of: number, among: number, enough = isMore): Omit<Apart, "field"> | null {
  const mine = inside.toSorted((a, b) => a - b);
  const theirs = others.toSorted((a, b) => a - b);
  let best: { value: string; n: number; m: number; gap: number } | null = null;
  const offer = (value: string, n: number, m: number) => {
    const gap = n / of - m / Math.max(1, among);
    if (!best || gap > best.gap) best = { value, n, m, gap };
  };
  for (let i = 0, j = 0; i < mine.length; ) {
    const at = mine[i]!;
    while (j < theirs.length && theirs[j]! < at) j++;
    offer(`>=${at}`, mine.length - i, theirs.length - j);
    while (i < mine.length && mine[i] === at) i++;
    while (j < theirs.length && theirs[j] === at) j++;
    offer(`<=${at}`, i, j);
  }
  const found = best as { value: string; n: number; m: number } | null;
  return found && enough(found.n, of, found.m, among) ? { value: found.value, inside: found.n / of, others: found.m / Math.max(1, among) } : null;
}

/**
 * What those inside have that the others do not, the widest gap first. A number is compared by its size, a value that two
 * fields repeat is said once, and what chance alone could do is not said.
 */
export function setApart(inside: readonly (readonly Trait[])[], others: readonly (readonly Trait[])[]): Apart[] {
  const [of, among] = [inside.length, others.length];
  if (!of) return [];
  type Field = { mine: Map<string, number>; theirs: Map<string, number>; numbers: boolean };
  const fields = new Map<string, Field>();
  const count = (rows: typeof inside, side: "mine" | "theirs") => {
    for (const row of rows)
      for (const [name, value] of row) {
        let field = fields.get(name);
        if (!field) fields.set(name, (field = { mine: new Map(), theirs: new Map(), numbers: true }));
        field[side].set(value, (field[side].get(value) ?? 0) + 1);
        field.numbers &&= value.trim() !== "" && Number.isFinite(Number(value));
      }
  };
  count(inside, "mine");
  count(others, "theirs");
  const found: Apart[] = [];
  for (const [field, { mine, theirs, numbers }] of fields) {
    if (numbers && new Set([...mine.keys(), ...theirs.keys()]).size > LISTED) {
      const all = (side: Map<string, number>) => [...side].flatMap(([value, n]) => Array<number>(n).fill(Number(value)));
      const cut = cutOf(all(mine), all(theirs), of, among);
      if (cut) found.push({ field, ...cut });
      continue;
    }
    for (const [value, n] of mine) if (isMore(n, of, theirs.get(value) ?? 0, among)) found.push({ field, value, inside: n / of, others: (theirs.get(value) ?? 0) / Math.max(1, among) });
  }
  // Map keeps the order in which fields came, so of two that say the same the one people know stays.
  const said = new Set<string>();
  return found
    .filter((one) => {
      const same = JSON.stringify([one.value.toLowerCase(), one.inside.toFixed(2), one.others.toFixed(2)]);
      return !said.has(same) && said.add(same);
    })
    .toSorted((a, b) => b.inside - b.others - (a.inside - a.others))
    .slice(0, SHOWN);
}

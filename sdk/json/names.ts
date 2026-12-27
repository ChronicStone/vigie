/**
 * Which of these it is known by. It may go by several names: a route by the one your framework gives it and by
 * "POST /orders", an error by its class and by its code. `card_*` stands for any ending, and the longest one wins.
 */
export function nameIn(known: Readonly<Record<string, unknown>>, names: readonly (string | undefined)[]): string | undefined {
  const asked = names.filter((name): name is string => Boolean(name));
  const exact = asked.find((name) => Object.hasOwn(known, name));
  if (exact) return exact;
  return Object.keys(known).filter((key) => key.endsWith("*") && asked.some((name) => name.startsWith(key.slice(0, -1)))).toSorted((a, b) => b.length - a.length)[0];
}

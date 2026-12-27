export type Kept = Record<string, string | undefined>;

/** What a list is asked, as it is kept under a name: always in the same order, without what is not asked. Empty: there is nothing to keep. */
export function writeKept(asked: Kept) {
  const said = Object.entries(asked).flatMap(([name, value]) => (value?.trim() ? [[name, value.trim()] as const] : [])).toSorted(([a], [b]) => a.localeCompare(b));
  return said.length ? JSON.stringify(Object.fromEntries(said)) : "";
}

/** The parts of it that this list knows. In code it may be only the words of the search. */
export function readKept<Name extends string>(filter: string, names: readonly Name[]): Record<Name, string | undefined> {
  let kept: unknown;
  try { kept = JSON.parse(filter); } catch { kept = null; }
  const parts = (kept && typeof kept === "object" && !Array.isArray(kept) ? kept : { q: filter }) as Record<string, unknown>;
  return Object.fromEntries(names.map((name) => [name, typeof parts[name] === "string" ? parts[name] : undefined])) as Record<Name, string | undefined>;
}

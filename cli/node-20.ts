/** Node 20 lacks a few words of the language that the checks are written with. The CLI is a program of its own, so nobody else meets these. */
const put = (on: object, words: Record<string, unknown>) => {
  for (const [name, value] of Object.entries(words)) if (!(name in on)) Object.defineProperty(on, name, { value, configurable: true, writable: true });
};
put(Map, {
  groupBy<K, T>(items: Iterable<T>, keyOf: (item: T, at: number) => K) {
    const groups = new Map<K, T[]>();
    let at = 0;
    for (const item of items) {
      const key = keyOf(item, at++);
      const group = groups.get(key);
      if (group) group.push(item);
      else groups.set(key, [item]);
    }
    return groups;
  },
});
type Other = { has(value: unknown): boolean; keys(): Iterable<unknown> };
put(Set.prototype, {
  union(this: Set<unknown>, other: Other) {
    return new Set([...this, ...other.keys()]);
  },
  intersection(this: Set<unknown>, other: Other) {
    return new Set([...this].filter((each) => other.has(each)));
  },
  difference(this: Set<unknown>, other: Other) {
    return new Set([...this].filter((each) => !other.has(each)));
  },
  isSubsetOf(this: Set<unknown>, other: Other) {
    return [...this].every((each) => other.has(each));
  },
});
export {};

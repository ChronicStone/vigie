import { at, type Event, factsOf, isOf } from "./event-fields.ts";

/** A field that is not as it usually is, for one event among its own kind. */
export type Odd = { field: string; value: string; /** Others that always go with it. */ with: string[] } & (
  | { why: "large"; /** The middle one of the others. */ usual: number }
  | { why: "rare"; /** How many of `of` say the same. */ seen: number; of: number; /** What more than half of them say. */ usual: string }
  | { why: "word" }
);
export type Peers = { /** Of the same kind. */ kind: readonly Event[]; /** Those that are also about the same page, route or job. */ place: readonly Event[] };

/** With fewer to compare with, nothing is usual. */
export const FEWEST = 20;
const TIMES = 3;
const RARE = 0.06;
/** A word of one in four is not rare. When the event is slow and most of those that say it are too, it is worth reading. */
const SUSPECT = 0.25;
const TOGETHER = 0.93;

/** How two numbers move together, from -1 to 1. Null when too few events have both. */
export function alike(events: readonly Event[], a: string, b: string): number | null {
  const pairs = events.flatMap((event) => (isOf(event, a) === "number" && isOf(event, b) === "number" ? [[Number(event.fields[a]), Number(event.fields[b])] as const] : []));
  if (pairs.length < FEWEST) return null;
  const [x, y] = [0, 1].map((side) => pairs.reduce((sum, pair) => sum + pair[side]!, 0) / pairs.length) as [number, number];
  let [xy, xx, yy] = [0, 0, 0];
  for (const [one, two] of pairs) { xy += (one - x) * (two - y); xx += (one - x) ** 2; yy += (two - y) ** 2; }
  return xx && yy ? xy / Math.sqrt(xx * yy) : 0;
}
const together = (events: readonly Event[], a: Odd, b: Odd) => {
  let [either, both] = [0, 0];
  for (const { fields } of events) { const [x, y] = [fields[a.field] === a.value, fields[b.field] === b.value]; either += Number(x || y); both += Number(x && y); }
  return both / Math.max(1, either) > 0.95;
};

/**
 * What is out of the usual in one event. A number: three times the middle one of its place, and larger than 19 in 20 of
 * them. A word: said by fewer than 6 in 100, when more than half say another, or by fewer than 25 whose main number is
 * mostly as large as this one's. A word where the others have a number.
 * Nothing at all is a fine answer, and with fewer than 20 others it is the only one.
 */
export function oddIn(event: Event, { kind, place }: Peers, main: string | null): { main: { value: number; usual: number } | null; odd: Odd[] } {
  if (kind.length < FEWEST) return { main: null, odd: [] };
  const facts = factsOf(kind);
  const near = place.length >= FEWEST ? place : kind;
  const usualOf = new Map<string, { middle: number; high: number }>();
  const usual = (field: string) => {
    if (!usualOf.has(field)) {
      const numbers = near.flatMap((one) => (isOf(one, field) === "number" ? [Number(one.fields[field])] : [])).toSorted((a, b) => a - b);
      usualOf.set(field, { middle: numbers.length < FEWEST ? Number.NaN : at(numbers, 0.5), high: at(numbers, 0.95) });
    }
    return usualOf.get(field)!;
  };
  const large = (field: string) => { const { middle, high } = usual(field); const value = Number(event.fields[field]); return middle > 0 && value >= middle * TIMES && value > high; };
  const slow = main !== null && isOf(event, main) === "number" && large(main) ? usual(main).middle * TIMES : null;
  const slowToo = (field: string, value: string) => {
    if (slow === null || field === main) return false;
    const numbers = kind.flatMap((one) => (one.fields[field] === value && isOf(one, main!) === "number" ? [Number(one.fields[main!])] : [])).toSorted((a, b) => a - b);
    return numbers.length >= FEWEST / 2 && at(numbers, 0.5) >= slow;
  };
  const found: (Odd & { by: number })[] = [];
  for (const { field, id, many, number, measured, values, filled } of facts.values()) {
    const is = isOf(event, field);
    if (is === null || is === "null" || is === "many" || id || many || field.startsWith("vigie.")) continue;
    const value = event.fields[field]!;
    const [most, times] = [...values].reduce((best, one) => (one[1] > best[1] ? one : best), ["", 0]);
    const seen = values.get(value) ?? 0;
    const other = value !== most && times > filled / 2 && filled >= FEWEST;
    if (other && !measured && seen < kind.length * SUSPECT && slowToo(field, value)) {
      found.push({ field, value, why: "rare", seen, of: kind.length, usual: most, with: [], by: 0 });
      continue;
    }
    if (number) {
      if (is !== "number") found.push({ field, value, why: "word", with: [], by: 0 });
      else if (large(field)) found.push({ field, value, why: "large", usual: usual(field).middle, with: [], by: Number(value) / usual(field).middle });
      continue;
    }
    if (other && seen < kind.length * RARE) found.push({ field, value, why: "rare", seen, of: kind.length, usual: most, with: [], by: 0 });
  }
  // Of those that say the same thing, the one that is furthest from its usual, or that is named first.
  found.sort((a, b) => b.by - a.by);
  const kept: typeof found = [];
  for (const one of found) {
    const twin = kept.find((other) => other.why === one.why && (one.why === "large" ? (alike(kind, other.field, one.field) ?? 0) > TOGETHER : one.why === "rare" && together(kind, other, one)));
    if (twin) twin.with.push(one.field);
    else kept.push(one);
  }
  const value = main !== null && isOf(event, main) === "number" ? Number(event.fields[main]) : null;
  const middle = main !== null && value !== null ? usual(main).middle : Number.NaN;
  // What the page says first is not said again below it.
  const told = kept.flatMap((one) => {
    const { by: _by, ...odd } = one;
    if (odd.field === main && !odd.with.length) return [];
    return [{ ...odd, with: odd.with.filter((field) => field !== main) }];
  });
  // A value nobody else has is first: it may be the reason. How much larger a number is comes after.
  const order = { rare: 0, word: 1, large: 2 };
  return { main: value === null || Number.isNaN(middle) ? null : { value, usual: middle }, odd: told.toSorted((a, b) => order[a.why] - order[b.why]) };
}

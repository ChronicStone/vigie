import { worded } from "../lib/search-words.ts";
import { type Answer, certain, unexplained } from "./answer.ts";
import { at, depthOf, type Event, type Facts, factsOf, isOf } from "./event-fields.ts";
import { alike, FEWEST } from "./odd-fields.ts";
import { cutOf } from "./set-apart.ts";

/** A value a field has, as a search asks for it. `cdn.pop` is `MRS`, `queries` is `>=40`, `coupon` is `null`, or `*` was not sent. */
export type Trait = { field: string; value: string; op: "is" | "gte" | "lte" | "missing" };
export type Difference = Trait & {
  /** How much of each side has it, from 0 to 1. */ inside: number;
  others: number;
  /** Those of the first side that do not. */ without: number;
  /** For a number, the middle one of each side. */ middle: [inside: number, others: number] | null;
  /** What most of the others say instead. Null when most of them say nothing, or nothing in particular. */ usual: string | null;
  /** Always goes with it. */ with: Trait[];
  /** Fields that differ only because this one does. */ follow: string[];
};
export type Compared = {
  /** Too few on one side to say anything. */ few: boolean;
  /** The widest gap first. */ rows: Difference[];
  /** Never the same in both: the question under another name, more often than its reason. */ split: Difference[];
  /** Numbers that move with the one that was asked about. */ repeat: string[];
  /** Different for nearly each event. */ ids: string[];
  /** How many fields say the same in both. */ same: number;
  /** The number the events are about, when it differs: under which half of each side is, and one in twenty over. */
  main: { field: string; inside: { half: number; most: number }; others: { half: number; most: number } } | null;
  fields: number;
};

const said = (event: Event, field: string) => { const is = isOf(event, field); return is === null ? "*" : is === "null" ? "null" : event.fields[field]!; };
/** Whether an event has it, as a search would find it. */
export function holds(event: Event, { field, value, op }: Trait) {
  if (op === "is" || op === "missing") return said(event, field) === value;
  return isOf(event, field) === "number" && (op === "gte" ? Number(event.fields[field]) >= Number(value) : Number(event.fields[field]) <= Number(value));
}

const GAP = 0.2;
/** Hundreds of values are looked at, so chance has hundreds of tries: 4 times what it does in one, where 2 would do for a single one. */
const CHANCE = 4;
export function stands(inside: number, of: number, others: number, among: number) {
  const both = (inside + others) / (of + among);
  return inside / of - others / among - 1 / Math.min(of, among) >= Math.max(GAP, CHANCE * Math.sqrt(both * (1 - both) * (1 / of + 1 / among)));
}

type Found = Difference & { holds: Uint8Array; gap: number; facts: Facts };
const ECHO = 0.9;
/** Two gaps this close tell as much. */
const ALIKE = 0.08;
const TWIN = 0.97;

/**
 * What the events inside have that the others do not. `about` are the fields of the question: that the slow ones are slow
 * is no answer. What only repeats another line is folded under it, so that what is left is worth reading.
 */
export function compareEvents(inside: readonly Event[], others: readonly Event[], about: ReadonlySet<string>, main: string | null = null): Compared {
  const [of, among] = [inside.length, others.length];
  const all = [...inside, ...others];
  const facts = factsOf(all);
  const answer: Compared = { few: of < FEWEST || among < FEWEST, rows: [], split: [], repeat: [], ids: [], same: 0, fields: facts.size, main: null };
  if (answer.few) return answer;
  const count = (holds: Uint8Array, from: number, to: number) => { let n = 0; for (let i = from; i < to; i++) n += holds[i]!; return n; };

  const differing = (one: Facts): Found | null => {
    const { field } = one;
    const holding = (has: (event: Event) => boolean) => Uint8Array.from(all, (event) => Number(has(event)));
    const made = (trait: Omit<Trait, "field">, holds: Uint8Array, middle: Difference["middle"] = null, usual: string | null = null): Found => {
      const [a, b] = [count(holds, 0, of), count(holds, of, all.length)];
      return { field, ...trait, inside: a / of, others: b / among, without: of - a, middle, usual, with: [], follow: [], holds, gap: a / of - b / among, facts: one };
    };
    const numbered = (): Found | null => {
      const numbers = (side: readonly Event[]) => side.flatMap((event) => (isOf(event, field) === "number" ? [Number(event.fields[field])] : [])).toSorted((a, b) => a - b);
      const [mine, theirs] = [numbers(inside), numbers(others)];
      const cut = cutOf(mine, theirs, of, among, stands);
      if (!cut) return null;
      const [op, limit] = [cut.value.startsWith(">=") ? "gte" : "lte", Number(cut.value.slice(2))] as const;
      const trait = { field, value: String(limit), op };
      return made(trait, holding((event) => holds(event, trait)), [at(mine, 0.5), at(theirs, 0.5)], theirs.length ? String(at(theirs, 0.5)) : null);
    };
    const bySize = one.number ? numbered() : null;
    if (one.measured) return bySize;
    const [mine, theirs] = [new Map<string, number>(), new Map<string, number>()];
    for (const [i, event] of all.entries()) { const side = i < of ? mine : theirs; const value = said(event, field); side.set(value, (side.get(value) ?? 0) + 1); }
    let best: { value: string; gap: number } | null = null;
    for (const [value, n] of mine) {
      const m = theirs.get(value) ?? 0;
      if (stands(n, of, m, among) && (!best || n / of - m / among > best.gap)) best = { value, gap: n / of - m / among };
    }
    // 2, 3, 4 or 5 where the others have 0: from 2 on says it once.
    if (!best || (bySize && bySize.gap > best.gap + 0.04)) return bySize;
    const { value } = best;
    const trait = { field, value, op: value === "*" ? "missing" : "is" } as const;
    const [other, times] = [...theirs].reduce((most, one) => (one[0] !== value && one[1] > most[1] ? one : most), ["", 0]);
    return made(trait, holding((event) => holds(event, trait)), null, times > among / 4 && other !== "*" ? other : null);
  };

  const found: Found[] = [];
  // Prices by product give each event names of its own. Fewer than this have a field: it cannot stand apart, and there may be a hundred thousand of them.
  const enough = GAP * Math.min(of, among);
  for (const one of facts.values()) {
    if (about.has(one.field) || one.field.startsWith("vigie.")) continue;
    if (one.filled < enough) { answer.same++; continue; }
    if (one.many) { answer.same++; continue; }
    if (one.id) { answer.ids.push(one.field); continue; }
    const row = differing(one);
    if (row) found.push(row);
    else answer.same++;
  }
  const asked = [...about].filter((field) => facts.get(field)?.measured);
  // Of two that tell as much, the simpler one first: nearer the top of the event, then with fewer values.
  found.sort((a, b) => Math.round(b.gap / ALIKE) - Math.round(a.gap / ALIKE) || depthOf(a.field) - depthOf(b.field) || a.facts.values.size - b.facts.values.size);

  const both = (a: Uint8Array, b: Uint8Array, from = 0, to = all.length) => { let n = 0; for (let i = from; i < to; i++) n += a[i]! & b[i]!; return n; };
  const kept: Found[] = [];
  const split: Found[] = [];
  /** Among the events alike in what another line says, this one no longer differs: it is there because of the other. */
  const comesWith = (row: Found, other: Found) => {
    const total = count(row.holds, 0, all.length);
    if (both(row.holds, other.holds) / total > TWIN && row.gap < other.gap && row.others < 0.03) return true;
    const strata = [other.holds, other.holds.map((one) => 1 - one)].map((alikes) => ({ alikes, n: count(alikes, 0, of), m: count(alikes, of, all.length) })).filter(({ n, m }) => n >= FEWEST && m >= FEWEST);
    return strata.length > 0 && strata.every(({ alikes, n, m }) => {
      const [a, b] = [both(alikes, row.holds, 0, of) / n, both(alikes, row.holds, of) / m];
      const share = (a * n + b * m) / (n + m);
      return a - b < Math.max(0.12, 2 * Math.sqrt(share * (1 - share) * (1 / n + 1 / m)));
    });
  };
  for (const row of found) {
    if (row.facts.measured && asked.some((field) => (alike(all, field, row.field) ?? 0) > ECHO)) { answer.repeat.push(row.field); continue; }
    const list = !asked.length && row.gap > TWIN ? split : kept;
    const twin = list.find((other) => { const n = both(other.holds, row.holds); return n / Math.max(1, count(other.holds, 0, all.length) + count(row.holds, 0, all.length) - n) > TWIN; });
    if (twin) { twin.with.push({ field: row.field, value: row.value, op: row.op }); continue; }
    const cause = list === split ? undefined : kept.find((other) => comesWith(row, other));
    if (cause) { cause.follow.push(row.field); continue; }
    list.push(row);
  }
  const mainly = main && !about.has(main) && !asked.length ? facts.get(main) : undefined;
  const middles = (side: readonly Event[]) => { const numbers = side.flatMap((event) => (isOf(event, main!) === "number" ? [Number(event.fields[main!])] : [])).toSorted((a, b) => a - b); return { half: at(numbers, 0.5), most: at(numbers, 0.95) }; };
  if (mainly?.measured && found.some(({ field }) => field === main)) answer.main = { field: main!, inside: middles(inside), others: middles(others) };
  const plain = ({ holds: _holds, gap: _gap, facts: _facts, ...row }: Found): Difference => row;
  return { ...answer, rows: kept.map(plain), split: split.map(plain) };
}

const SIGN = { is: "=", gte: ">=", lte: "<=" } as const;
/** As a search asks for it, quotes included. */
export const traitText = ({ field, value, op }: Trait) => (op === "missing" ? `${field}!=*` : `${field}${SIGN[op]}${worded(value)}`);
const spoken = ({ field, value, op }: Trait) => (op === "missing" ? `no ${field}` : `${field} ${{ is: "", gte: "of at least ", lte: "of at most " }[op]}${value}`);
/** Never "100%" for all but one, nor "0%" for one. */
export const shareText = (share: number) => (share > 0.995 && share < 1 ? "over 99%" : share > 0 && share < 0.005 ? "under 1%" : `${Math.round(share * 100)}%`);

const figure = (value: number) => value.toLocaleString("en-GB", { maximumFractionDigits: value < 10 ? 2 : 0 });

/** The one thing to know, in a sentence. Nothing stands out: it says so, and makes no guess. */
export function comparedAs({ few, rows, split, main, fields }: Compared, inside: number, others: number): Answer {
  if (few) return unexplained("Too few to compare", `${inside.toLocaleString("en-GB")} with ${others.toLocaleString("en-GB")}. It takes ${FEWEST} on each side.`);
  if (main) {
    const { field, inside: mine, others: theirs } = main;
    return certain(`Half of them have ${field} under ${figure(mine.half)}, the others under ${figure(theirs.half)}`, `One in twenty is over ${figure(mine.most)}, for the others over ${figure(theirs.most)}`);
  }
  const [first] = rows.length ? rows : split;
  if (!first) return unexplained(`Nothing sets them apart in ${fields} fields`);
  const theirs = first.others === 0 ? "None of the others do" : `${shareText(first.others)} of the others do`;
  return certain(`${first.inside === 1 ? "All" : shareText(first.inside)} of them have ${spoken(first)}. ${theirs}`, ...(first.with.length ? [`Always with it: ${first.with.slice(0, 4).map(spoken).join(", ")}`] : []));
}

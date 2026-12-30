import { type Kinds, looksOtherwise, ownIn } from "../lib/field-kinds.ts";

/** An event as it is stored: the text of its fields, and what the text does not say. */
export type Event = { id: string; fields: Record<string, string>; kinds: Kinds };
type Is = "text" | "number" | "flag" | "null" | "many";

/** What a field is, without reading what a list holds. */
export function isOf({ fields, kinds }: Event, field: string): Is | null {
  const text = ownIn(fields, field);
  const kind = ownIn(kinds, field);
  if (kind === "null") return "null";
  if (text === undefined) return null;
  if (kind) return "text";
  if (looksOtherwise(text)) return text === "true" || text === "false" ? "flag" : "number";
  return text.startsWith("[") || text.startsWith("{") ? "many" : "text";
}

export type Facts = {
  field: string;
  /** How many events have it, a null included. */ filled: number;
  /** A number for most of those that have it. */ number: boolean;
  /** Too many different numbers to go one by one: compared by their size. */ measured: boolean;
  /** Holds a list or an object. */ many: boolean;
  /** Names one thing: a request, an order, a visitor. It says nothing of the others. */ id: boolean;
  /** Each value it had, and how often. */ values: Map<string, number>;
  /** The numbers, the smallest first. */ numbers: number[];
};

/** More different numbers than this are compared by their size, not one by one. */
const LISTED = 12;
const NAMED_ID = /(^|[._-])(id|uuid|hash|token|key|span|traceparent)$|[a-z](Id|Uuid|Hash|Token)$/;
/** What stands beside the fields already: the sentence of the event and its kind. */
const SAID_ELSEWHERE = new Set(["message", "operation"]);

/** What each field of these events is, by its name. */
export function factsOf(events: readonly Event[]): Map<string, Facts> {
  const all = new Map<string, Facts & { counted: number; lists: number }>();
  for (const event of events)
    for (const field of new Set([...Object.keys(event.fields), ...Object.keys(event.kinds)])) {
      const is = isOf(event, field);
      if (is === null || SAID_ELSEWHERE.has(field)) continue;
      let one = all.get(field);
      if (!one) all.set(field, (one = { field, filled: 0, number: false, measured: false, many: false, id: false, values: new Map(), numbers: [], counted: 0, lists: 0 }));
      one.filled++;
      if (is === "null") continue;
      if (is === "many") { one.lists++; continue; }
      const text = event.fields[field]!;
      one.counted++;
      one.values.set(text, (one.values.get(text) ?? 0) + 1);
      if (is === "number") one.numbers.push(Number(text));
    }
  for (const one of all.values()) {
    const most = Math.max(0, ...one.values.values());
    one.numbers.sort((a, b) => a - b);
    one.number = one.numbers.length > one.counted / 2;
    one.many = one.lists > one.counted;
    one.measured = one.number && one.values.size > LISTED;
    // Few events say little: there, only its name tells.
    const alone = one.counted > 20 ? one.values.size > one.counted / 2 || (one.values.size > 200 && most < one.counted * 0.02) : NAMED_ID.test(one.field);
    one.id = !one.many && (one.number ? NAMED_ID.test(one.field) && one.values.size > LISTED : alone);
  }
  return all;
}

/** The value under which this share of them is. */
export const at = (sorted: readonly number[], share: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]! : Number.NaN);
export const depthOf = (field: string) => field.split(".").length - 1;

const TOOK = /(^|[._])(duration|took|latency|elapsed|ms)$|(Ms|_ms|Took|Duration|Latency)$/;
const FIRST = /(^|[._])(firstByte|first_byte|ttfb)$/;
/** The number an event is about: how long it took, unless it has none. */
export function mainNumber(facts: ReadonlyMap<string, Facts>, events: number): string | null {
  const enough = (one: Facts | undefined) => one?.number && one.filled > events / 2;
  // For whoever waits for a page, its first byte is how long it took.
  const waited = [...facts.values()].filter((one) => enough(one) && FIRST.test(one.field)).toSorted((a, b) => depthOf(a.field) - depthOf(b.field))[0]?.field;
  const named = waited ?? ["durationMs", "duration"].find((field) => enough(facts.get(field)));
  return named ?? [...facts.values()].filter((one) => enough(one) && TOOK.test(one.field)).toSorted((a, b) => depthOf(a.field) - depthOf(b.field))[0]?.field ?? null;
}

const PLACE = /(^|\.)(page|route|route\.pattern|template)$|^task\.kind$/;
/** What an event is about, when it has a name: its page, its route, its job. */
export const placeIn = (fields: Iterable<string>) => [...fields].filter((field) => PLACE.test(field)).toSorted((a, b) => depthOf(a) - depthOf(b))[0] ?? null;

const SPENT = /(^|\.)(stages?|phases?|timings?|steps|spent)$/;
/** The group of fields that says where its time went: `stages.route`, `stages.data`. In the order they were sent. */
export function spentIn({ fields, kinds }: Pick<Event, "fields" | "kinds">): { field: string; parts: { name: string; /** Null: it never got there. */ took: number | null }[] } | null {
  const groups = new Map<string, { name: string; took: number | null }[]>();
  const wrong = new Set<string>();
  for (const name of [...Object.keys(fields), ...Object.keys(kinds)]) {
    const cut = name.lastIndexOf(".");
    const group = name.slice(0, Math.max(0, cut));
    if (!SPENT.test(group)) continue;
    const is = isOf({ id: "", fields, kinds }, name);
    if (is !== "number" && is !== "null") wrong.add(group);
    else if (!groups.get(group)?.some((one) => one.name === name.slice(cut + 1))) groups.set(group, [...(groups.get(group) ?? []), { name: name.slice(cut + 1), took: is === "null" ? null : Number(fields[name]) }]);
  }
  for (const [field, parts] of groups) if (!wrong.has(field) && parts.length > 1 && parts.some(({ took }) => took !== null)) return { field, parts };
  return null;
}

/** How much a field tells two events apart, in bits: 0 when they all say the same. */
function told({ values }: Facts, events: number) {
  let bits = 0;
  let left = events;
  for (const n of values.values()) { bits -= (n / events) * Math.log2(n / events); left -= n; }
  return left > 0 ? bits - (left / events) * Math.log2(left / events) : bits;
}

/** The same split of the events under two names: a page and its template, a release and its commit. */
function sameSplit(events: readonly Event[], a: string, b: string) {
  const [there, back] = [new Map<string, string>(), new Map<string, string>()];
  return events.every(({ fields }) => {
    const [x = "", y = ""] = [fields[a], fields[b]];
    if (!there.has(x)) there.set(x, y);
    if (!back.has(y)) back.set(y, x);
    return there.get(x) === y && back.get(y) === x;
  });
}

const COLUMNS = 4;
/** In bits: one in fifty says something else. */
const DULL = 0.15;
/** Beside bars that say where the time went. */
const COLUMNS_WITH_PARTS = 2;
const RAIL = 5;
const APART = 2;
/** 90% of these against 4% of those. */
const WIDE = 0.5;
/** Enough of the asked ones to say what most of them are. */
const ENOUGH = 15;
const WIDEST = 32;
/** A field with more words than this is read one event at a time, not down a column. */
const WORDS = 24;
const FEW = 6;

/**
 * What a table of these events shows and what its rail offers, when nobody chose: fields that most of them have, short,
 * with a few values each. What stands at the top of an event comes before what is inside its groups: whoever wrote it put
 * it there, and in its order, which no sample changes. A release comes last: the strip of minutes says when it changed. What it is about, its main number and its stages have columns of their own, and one that failed says so. Ids and what never changes say nothing about a list, and of two that split it alike one is left.
 *
 * `asked`: whether an event is among those that were asked for. The fields that set them apart open the rail; the columns stay the same.
 */
export function chosen(events: readonly Event[], facts = factsOf(events), main = mainNumber(facts, events.length), asked?: (event: Event) => boolean): { title: string | null; columns: string[]; rail: string[]; main: string | null; spent: string | null } {
  const filled = [...facts.values()].filter((one) => one.filled > events.length / 2).map(({ field }) => field);
  const title = placeIn(filled);
  const groups = events.slice(0, 50).flatMap((event) => spentIn(event)?.field ?? []);
  const spent = groups.length * 2 > Math.min(50, events.length) ? groups[0]! : null;
  const longest = (one: Facts) => Math.max(...[...one.values.keys()].map((value) => value.length));
  const long = (one: Facts) => { const lengths = [...one.values.keys()].map((value) => value.length).toSorted((a, b) => a - b); return at(lengths, 0.9) > WIDEST; };
  const order = new Map([...facts.keys()].map((field, i) => [field, i]));
  const ranked = [...facts.values()]
    .filter((one) => !one.id && !NAMED_ID.test(one.field) && !one.many && !one.field.startsWith("vigie.") && one.field !== main && !(spent && one.field.startsWith(`${spent}.`)) && one.filled > events.length / 2 && one.values.size > 1 && (one.number || (one.values.size <= WORDS && !long(one))))
    .map((one) => ({ ...one, deep: depthOf(one.field), release: Number(one.field === "version"), dull: Number(told(one, events.length) < DULL), at: order.get(one.field) ?? 0 }))
    .toSorted((a, b) => a.deep - b.deep || a.release - b.release || Number(a.number) - Number(b.number) || a.dull - b.dull || a.at - b.at);
  const take = (list: typeof ranked, most: number) => {
    const kept: typeof ranked = [];
    for (const one of list) if (kept.length < most && !kept.some((other) => sameSplit(events, other.field, one.field))) kept.push(one);
    return kept;
  };
  const columns = take(ranked.filter(({ field }) => field !== title && field !== "level"), spent ? COLUMNS_WITH_PARTS : COLUMNS);
  const splits = ranked.filter(({ number, values }) => values.size <= (number ? FEW : LISTED));
  const inside = asked ? events.filter(asked) : [];
  const others = asked ? events.filter((event) => !asked(event)) : [];
  /** The widest gap between the share of the asked ones that have a value and that of the others. */
  const gap = ({ field, values }: Facts) => Math.max(...[...values.keys()].map((value) => { const share = (side: readonly Event[]) => side.filter(({ fields }) => fields[field] === value).length / side.length; return share(inside) - share(others); }));
  const gaps = inside.length >= ENOUGH && others.length >= ENOUGH ? splits.map((one) => ({ one, gap: gap(one) })).toSorted((a, b) => b.gap - a.gap || a.one.deep - b.one.deep || longest(a.one) - longest(b.one)) : [];
  const group = (field: string) => field.slice(0, Math.max(0, field.lastIndexOf(".")));
  // One for each group: what the stock answered has a region, a host and a number of tries, which say the same.
  const wide = gaps.filter(({ one, gap }, i) => gap > WIDE && one.deep > 0 && gaps.findIndex((other) => group(other.one.field) === group(one.field)) === i).map(({ one }) => one);
  const apart = take(wide, APART);
  const usual = take(splits.filter((one) => !apart.includes(one)), apart.length ? RAIL - 1 : RAIL);
  const apartBy = new Map(gaps.map(({ one, gap }) => [one.field, gap]));
  const named = (list: typeof ranked) => list.map(({ field }) => field);
  return {
    title,
    columns: [...named(columns.filter(({ number }) => !number)), ...named(columns.filter(({ number }) => number))],
    rail: named([...usual, ...apart].toSorted((a, b) => (apartBy.get(b.field) ?? 0) - (apartBy.get(a.field) ?? 0))),
    main,
    spent,
  };
}

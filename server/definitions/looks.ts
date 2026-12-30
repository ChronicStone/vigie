import { type BlockJson, type FactJson, type MatchJson, type MeaningJson, type MeaningsJson, type TextJson } from "../../sdk/json/index.ts";
import { nameIn } from "../../sdk/json/names.ts";
import { identity } from "../access/personal.ts";
import { count, figure, length, money, size } from "../lib/amounts.ts";
import { type Kinds, ownIn, valueOf } from "../lib/field-kinds.ts";
import { PROVIDED } from "./provided-looks.ts";
import { type Understood } from "./understood.ts";

/** What was logged, by the path that the page of a line shows: `payment.amount`. A list is the JSON of it. */
type Attrs = Readonly<Record<string, string>>;
export type Said = { says: string; bad?: true; good?: true };
export type Column = Said & { label: string; /** The one field it is, for what a press on it does. */ field?: string };
/** How a value is drawn, when it is more than its text: a list of things alike, or what changed. */
export type Written = Said | { table: Table } | { steps: Steps } | { before: string; after: string };
export type Table = { of: number; heads: { label: string; isNumber: boolean; /** Long words: it gives its room up first, and is cut where it has none. */ gives?: true }[]; rows: (Said | null)[][] };
/** What happened one after the other: `positions: [{ at, town }]`. `more`: what each says beside its first words. */
export type Steps = { of: number; /** The first ones, then the last ones. */ rows: (Said & { at: number; more?: string; warn?: true })[] };
/** A log as its definitions draw it. */
export type Drawn = { title: string | null; /** The title again, by its parts: only some of its words are bad news. */ parts: Said[]; columns: Column[]; /** The columns are those of the app, and not ours. */ isChosen: boolean; /** How the thing that it is about goes, when neither says it: "delivered". */ state: Column | null; /** The list of the thing that it is about that is a story, when the app draws nothing itself. */ story: string | null; /** The fields that the app wrote a definition for. */ about: string[]; /** The fields they say already. */ used: ReadonlySet<string> };

type Look = { title?: TextJson; columns: readonly { label: string; ways: readonly TextJson[] }[]; fields: MeaningsJson; /** The definition that has blocks of its own for the page: "logs/payment". */ blocks?: string; /** The app says it, and not Vigie. */ isOwn?: true; /** The field that it is about. */ field?: string };
type OfField = Look & { field: string };
type Compiled = { events: ReadonlyMap<string, Look>; logs: readonly OfField[]; meant: Understood["meant"]; jobs: Record<string, MeaningsJson> };

export const wayOf = (fact: FactJson | string): TextJson => (typeof fact === "string" ? [{ ref: fact }] : "ref" in fact ? [fact] : "attribute" in fact ? [{ ref: fact.attribute }] : (fact as TextJson));
const compiled = new WeakMap<object, Compiled>();
function compile(manifest: Partial<Pick<Understood, "logs" | "events" | "meant">>): Compiled {
  const known = compiled.get(manifest);
  if (known) return known;
  const { logs = {}, events = {}, meant = { jobs: {}, routes: {}, around: {} } } = manifest;
  const lookOf = (section: string, name: string, { says, columns = {}, show, fields = {} }: Understood["logs"][string]): Look => ({
    isOwn: true, title: says, columns: Object.entries(columns).map(([label, fact]) => ({ label, ways: [wayOf(fact)] })), fields, ...(show && { blocks: `${section}/${name}` }),
  });
  const jobs = Object.fromEntries(Object.entries(meant.jobs).map(([name, fields]) => [name, inside(fields, ["task.payload."])]));
  const now: Compiled = {
    events: new Map(Object.entries(events).map(([name, one]) => [name, lookOf("events", name, one)])),
    logs: [
      ...Object.entries(logs).map(([field, one]) => ({ field, ...lookOf("logs", field, one) })),
      // A person's replaces ours.
      ...PROVIDED.filter(({ field }) => !Object.hasOwn(logs, field)).map(({ field, columns, fields }) => ({ field, fields, columns: Object.entries(columns).map(([label, ways]) => ({ label, ways: ways.map(wayOf) })) })),
    ],
    meant: { ...meant, routes: Object.fromEntries(Object.entries(meant.routes).map(([name, fields]) => [name, inside(fields, ["route.params.", "route.body."])])) },
    jobs,
  };
  compiled.set(manifest, now);
  return now;
}
/** A field of a job is in what it logged, or in what it was given. */
const inside = (fields: MeaningsJson, places: readonly string[]): MeaningsJson => ({ ...Object.fromEntries(places.toReversed().flatMap((place) => Object.entries(fields).map(([name, meaning]) => [place + name, meaning]))), ...fields });

/** Present and not null: null is never in the attributes. `0` and `false` are there. */
export const carries = (attrs: Attrs, field: string) => {
  if (Object.hasOwn(attrs, field)) return true;
  const under = `${field}.`;
  for (const name in attrs) if (name.startsWith(under)) return true;
  return false;
};

/** What is around a log, by the names that its page gives them, then by those that the other definitions use. */
export type Around = { message?: string; level?: string; service?: string; version?: string; environment?: string; host?: string; traceId?: string };
const NAMED: Readonly<Record<string, keyof Around>> = { "service.name": "service", "service.version": "version", trace: "traceId", body: "message", severity: "level" };

/** Reads one log by what the definitions of its project say. */
export class Reader {
  #all: Compiled;
  constructor(manifest: Partial<Pick<Understood, "logs" | "events" | "meant">>, readonly env: string) {
    this.#all = compile(manifest);
  }
  /** Whether the app has a `defineLogRenderer` for these fields of this log: it takes the place of what the first version drew of them. */
  says = (attrs: Attrs, prefix: string): boolean => this.#all.logs.some(({ field, isOwn }) => isOwn && (field === prefix || field.startsWith(`${prefix}.`)) && carries(attrs, field));
  of(attrs: Attrs, around: Around = {}): Read {
    const { events, logs, meant, jobs } = this.#all;
    const event = attrs.operation ? events.get(attrs.operation) : undefined;
    const looks = [...(event ? [event] : []), ...logs.filter(({ field }) => carries(attrs, field))];
    const job = attrs["task.kind"];
    const route = job ? undefined : nameIn(meant.routes, [attrs["route.name"], attrs["route.pattern"], `${attrs.method ?? ""} ${attrs["route.pattern"] ?? ""}`]);
    const fields = [...looks.map((look) => look.fields), ...(job && Object.hasOwn(jobs, job) ? [jobs[job]!] : []), ...(route ? [meant.routes[route]!] : []), meant.around];
    return new Read(looks, fields, attrs, around, this.env);
  }
}

class Read {
  constructor(readonly looks: readonly Look[], readonly fields: readonly MeaningsJson[], readonly attrs: Attrs, readonly around: Around, readonly env: string) {}

  meaning(path: string): MeaningJson | undefined {
    for (const fields of this.fields) if (Object.hasOwn(fields, path)) return fields[path];
    // An amount in any currency is sent as `{ amount, currency }`.
    if (path.endsWith(".amount")) { const whole = path.slice(0, -".amount".length); for (const fields of this.fields) if (Object.hasOwn(fields, whole) && fields[whole]!.kind === "money" && !fields[whole]!.unit) return fields[whole]; }
    return undefined;
  }
  /** As it was sent, or an alias when it is about someone that whoever asks may not know. */
  raw(path: string): string | undefined {
    const value = Object.hasOwn(this.attrs, path) ? this.attrs[path] : this.around[NAMED[path] ?? (path as keyof Around)];
    return value === undefined || value === "" ? undefined : this.meaning(path)?.personal ? identity("hidden", value, this.env) : value;
  }
  /** A value in words. A list is how many it holds. Undefined: the log does not have it. */
  said(path: string): Said | undefined {
    const value = this.raw(path);
    if (value === undefined) return undefined;
    const list = value.startsWith("[") ? listIn(value) : undefined;
    const moved = list && this.#moved(path, list);
    if (moved) return { says: `${moved.before} → ${moved.after}` };
    const said = write(list ? String(list.length) : value, this.meaning(path), this.#currencyOf(path));
    return !said.bad && this.#isGood(path, value) ? { ...said, good: true } : said;
  }
  /** Only of what the app wrote a definition for: Vigie does not cheer for each request. */
  #isGood = (path: string, value: string) => STATE.test(path) && GOOD.has(value.toLowerCase()) && this.looks.some(({ isOwn, field }) => isOwn && field !== undefined && path.startsWith(`${field}.`));
  #currencyOf = (path: string) => this.raw(`${path}.currency`) ?? (path.endsWith(".amount") ? this.raw(`${path.slice(0, -"amount".length)}currency`) : undefined);

  /** A sentence, when all it speaks of is there. A hole says nothing, so there is none. */
  sentence(text: TextJson, used?: Set<string>): (Said & { parts: Said[] }) | undefined {
    let [says, bad] = ["", false];
    const read: string[] = [];
    const parts: Said[] = [];
    for (const part of text) {
      if (typeof part === "string") { says += part; parts.push({ says: part }); continue; }
      const said = this.said(part.ref);
      if (!said) return undefined;
      read.push(part.ref);
      says += said.says;
      parts.push(said);
      bad ||= said.bad === true;
    }
    for (const path of read) used?.add(path);
    return { says, parts, ...(bad && { bad: true as const }) };
  }

  /** What a title or a column speaks of and this log does not have. */
  lacks = (text: TextJson): string[] => text.flatMap((part) => (typeof part === "string" || this.said(part.ref) ? [] : [part.ref]));

  drawn(): Drawn {
    const used = new Set<string>();
    let [title, about, isChosen]: [ReturnType<Read["sentence"]>, Look | undefined, boolean] = [undefined, undefined, false];
    for (const look of this.looks) if (!title && look.title) { const said = this.sentence(look.title, used); if (said?.says.trim()) [title, about] = [said, look]; }
    const columns = new Map<string, Column>();
    for (const look of this.looks) for (const { label, ways } of look.columns) {
      if (columns.has(label)) continue;
      for (const way of ways) {
        const said = this.sentence(way, used);
        const [one] = way;
        if (said) { const { parts, ...whole } = said; isChosen ||= look.isOwn === true; columns.set(label, { label, ...whole, ...(parts.length === 1 && parts[0]!.good && { good: true as const }), ...(way.length === 1 && typeof one === "object" && { field: one.ref }) }); break; }
      }
    }
    const of = about?.isOwn && about.field;
    const state = of ? ["status", "state"].map((name) => `${of}.${name}`).find((path) => !used.has(path) && this.said(path) !== undefined) : undefined;
    const story = of && !this.looks.some(({ blocks }) => blocks) ? Object.keys(this.attrs).find((path) => path.startsWith(`${of}.`) && this.#storyIn(path)) : undefined;
    return {
      title: title?.says.trim() ?? null, parts: title?.parts ?? [], columns: [...columns.values()], isChosen, used, story: story ?? null,
      state: state ? { label: state.slice(state.lastIndexOf(".") + 1), field: state, ...this.said(state)! } : null,
      about: this.looks.flatMap(({ isOwn, field }) => (isOwn && field ? [field] : [])),
    };
  }

  /** What the page of a log shows of its values that their text alone does not say. */
  written(): Record<string, Written> {
    const written: Record<string, Written> = {};
    for (const [path, sent] of Object.entries(this.attrs)) {
      // The way evlog writes an audit: all as it was, then all as it is.
      const [, of, name] = /^(.*\bchanges)\.after\.(.+)$/.exec(path) ?? [];
      const was = of && this.said(`${of}.before.${name!}`)?.says;
      if (was) { written[path] = { before: was, after: this.said(path)?.says ?? sent }; continue; }
      const list = sent.startsWith("[") ? listIn(sent) : undefined;
      const moved = list && this.#moved(path, list);
      const known = this.meaning(path);
      const story = list && this.#storyOf(path, list);
      if (moved) written[path] = moved;
      else if (story) written[path] = { steps: story };
      else if (list?.length && list.every(isObject)) written[path] = { table: this.#table(path, list) };
      else if ((known || this.#isGood(path, sent)) && !(list && !known?.kind)) { const said = this.said(path)!; if (said && (said.bad || said.good || said.says !== sent)) written[path] = said; }
    }
    return written;
  }
  /** `changes: { price: [10, 12] }`: what it was, and what it is. */
  #moved(path: string, list: readonly unknown[]): { before: string; after: string } | undefined {
    if (list.length !== 2 || !CHANGED.test(path) || !list.every((one) => typeof one !== "object" || one === null)) return undefined;
    const word = (one: unknown) => (one === null || one === "" ? "nothing" : write(String(one), this.meaning(path), undefined).says);
    return { before: word(list[0]), after: word(list[1]) };
  }
  #storyIn = (path: string) => { const sent = this.raw(path); const list = sent?.startsWith("[") ? listIn(sent) : undefined; return list && this.#storyOf(path, list); };
  /** `[{ at, town }]`: each has its time, and a few words. With more than that to say it is a table. */
  #storyOf(path: string, list: readonly unknown[]): Steps | undefined {
    if (!list.length || !list.every(isObject)) return undefined;
    const when = Object.keys(list[0]!).find((name) => WHEN.test(name));
    if (!when || !list.every((one) => timeOf(one[when]) !== undefined)) return undefined;
    const shown = list.length > MOST_ROWS ? [...list.slice(0, MOST_ROWS - LAST_ROWS), ...list.slice(-LAST_ROWS)] : list;
    const flat = shown.map((one) => flatten(one));
    const names = [...new Set(flat.flatMap((one) => Object.keys(one)))].filter((name) => name !== when && name !== "level" && !PLACE.test(name));
    if (names.length === 0 || names.length > MOST_SAID) return undefined;
    const known = (name: string) => this.meaning(`${path}[].${name}`);
    const words = names.find((name) => WORDS.test(name)) ?? names.find((name) => flat.some((one) => typeof one[name] === "string")) ?? names[0]!;
    const said = (one: (typeof flat)[number], name: string): Said | undefined => (one[name] === undefined ? undefined : known(name)?.personal ? { says: identity("hidden", String(one[name]), this.env) } : write(String(one[name]), known(name), typeof one[`${name}.currency`] === "string" ? String(one[`${name}.currency`]) : undefined));
    return {
      of: list.length,
      rows: flat.map((one, nth) => {
        const all = names.flatMap((name) => { const its = said(one, name); return its ? [{ name, ...its, isNumber: typeof one[name] === "number" }] : []; });
        const more = all.filter(({ name }) => name !== words).map(({ name, says, isNumber }) => (isNumber ? `${known(name)?.label ?? name} ${says}` : says)).join(", ");
        return {
          at: timeOf(shown[nth]![when])!, says: said(one, words)?.says ?? "", ...(more && { more }),
          ...(all.some(({ bad }) => bad) || /^(?:error|fatal)$/i.test(String(one.level)) ? { bad: true as const } : /^warn/i.test(String(one.level)) ? { warn: true as const } : {}),
        };
      }),
    };
  }
  #table(path: string, list: readonly Record<string, unknown>[]): Table {
    const flat = list.slice(0, MOST_ROWS).map((one) => flatten(one));
    const names = [...new Set(flat.flatMap((one) => Object.keys(one)))].slice(0, MOST_COLUMNS);
    const known = (name: string) => this.meaning(`${path}[].${name}`);
    // Numbers, dates and ids are read whole. Of the words, the widest column gives way, and with it each that no line has room for.
    const widths = names.map((name) => [name, flat.reduce((most, one) => { const text = String(one[name] ?? ""); return /\s/.test(text) && !ISO.test(text) ? Math.max(most, text.length) : most; }, 0)] as const);
    const [widest] = widths.reduce((most, one) => (one[1] > most[1] ? one : most), ["", SHORT_WORDS] as const);
    const gives = new Set(widths.flatMap(([name, letters]) => (name === widest || letters > LONG_WORDS ? [name] : [])));
    return {
      of: list.length,
      heads: names.map((name) => ({ label: known(name)?.label ?? name, isNumber: flat.every((one) => one[name] === undefined || typeof one[name] === "number"), ...(gives.has(name) && { gives: true as const }) })),
      rows: flat.map((one) => names.map((name) => (one[name] === undefined ? null : known(name)?.personal ? { says: identity("hidden", String(one[name]), this.env) } : write(String(one[name]), known(name), typeof one[`${name}.currency`] === "string" ? String(one[`${name}.currency`]) : undefined)))),
    };
  }
  /** The columns as words, for an agent or a message. */
  figures = (): string => this.drawn().columns.map(({ label, says, bad }) => `${label}: ${says}${bad ? " (bad)" : ""}`).join(", ");
  /** The whole of it as words. */
  text = (): string => [this.drawn().title, this.figures()].filter(Boolean).join("\n");
  /** The values themselves, for a component of the app: a number is a number, a list a list, and `payment` all that is under it. */
  real(path: string, kinds: Kinds): unknown {
    if (Object.hasOwn(this.attrs, path)) {
      const sent = this.raw(path);
      if (sent === undefined || this.meaning(path)?.personal) return sent;
      const { is, text } = valueOf(sent, ownIn(kinds, path));
      return is === "number" ? Number(text) : is === "flag" ? text === "true" : is === "list" || is === "object" ? (JSON.parse(text) as unknown) : text;
    }
    const under = `${path}.`;
    const held = Object.keys(this.attrs).filter((name) => name.startsWith(under));
    if (!held.length) return this.raw(path);
    const whole: Record<string, unknown> = {};
    for (const name of held) {
      const parts = name.slice(under.length).split(".");
      let into = whole;
      for (const part of parts.slice(0, -1)) into = (isObject(into[part]) ? into[part] : (into[part] = {})) as Record<string, unknown>;
      into[parts.at(-1)!] = this.real(name, kinds);
    }
    return whole;
  }
  blocks = () => this.looks.flatMap(({ blocks }) => blocks ?? []);
}

/** Rows and columns that a page has room for. What is over is in the JSON, one press away. */
const MOST_ROWS = 100;
const MOST_COLUMNS = 24;
const ISO = /^\d{4}-\d\d-\d\d[T ]/;
/** Letters that a column has on one line, whatever is beside it. */
const SHORT_WORDS = 24;
/** Letters over which a column gives way, though another does already. */
const LONG_WORDS = 60;
/** Of a longer story, those at its end. */
const LAST_ROWS = 5;
/** What one step of a story says beside its time, at most. */
const MOST_SAID = 3;
const WHEN = /^(?:at|time|timestamp|date|when)$|(?:At|_at)$/;
/** Where it was on a map is for a map. */
const PLACE = /(?:^|\.)(?:lat|lon|lng|latitude|longitude)$/i;
const WORDS = /^(?:message|what|says|name|title|event|status|step)$/;
/** Milliseconds, of a text or a number that is a time: from 2001 to 2100. */
const timeOf = (value: unknown) => { const at = typeof value === "string" && ISO.test(value) ? Date.parse(value) : typeof value === "number" && value > 1e12 && value < 4.1e12 ? value : Number.NaN; return Number.isNaN(at) ? undefined : at; };
/** How a thing goes, and the words for it that are good news in any app. */
const STATE = /\.(?:status|state|outcome|result)$/;
const GOOD: ReadonlySet<string> = new Set(["delivered", "paid", "succeeded", "success", "completed", "complete", "done", "approved", "accepted", "confirmed", "ok"]);
/** `changes: { price: [10, 12] }`, wherever the changes are. */
const CHANGED = /(?:^|\.)changes\./;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
function listIn(text: string): unknown[] | undefined {
  try { const value = JSON.parse(text) as unknown; return Array.isArray(value) ? value : undefined; } catch { return undefined; }
}
function flatten(value: Record<string, unknown>, before = "", into: Record<string, string | number | boolean> = {}) {
  for (const [name, held] of Object.entries(value)) {
    if (held === null || held === undefined) continue;
    if (isObject(held)) flatten(held, `${before}${name}.`, into);
    else into[before + name] = typeof held === "object" ? JSON.stringify(held) : (held as string | number | boolean);
  }
  return into;
}

/** One value as people read it, by what its field means. Without a meaning, as it was sent. */
function write(sent: string, meaning: MeaningJson | undefined, beside: string | undefined): Said {
  if (!meaning) return { says: sent };
  const { kind, unit, times = 1, words, bad } = meaning;
  const number = kind && AMOUNTS.has(kind) && sent.trim() !== "" ? Number(sent) * times : Number.NaN;
  const currency = beside ?? unit;
  const said = words && Object.hasOwn(words, sent) ? words[sent] : undefined;
  const says = said !== undefined ? (typeof said === "string" ? said : (said.label ?? sent))
    : kind === "flag" ? (sent === "true" ? "Yes" : sent === "false" ? "No" : sent)
    : Number.isNaN(number) ? sent
    : kind === "money" ? (currency && /^[A-Z]{3}$/i.test(currency) ? money(number, currency.toUpperCase()) : figure(number))
    : kind === "ms" ? length(number)
    : kind === "bytes" ? size(number)
    : kind === "percent" ? figure(number, "%")
    : kind === "count" ? `${count(number)}${unit ? ` ${unit}` : ""}`
    : figure(number, unit);
  return { says, ...(bad !== undefined && isBad(Number.isNaN(number) ? sent : number, bad) && { bad: true as const }) };
}
const AMOUNTS: ReadonlySet<string> = new Set(["money", "ms", "bytes", "percent", "count", "measure"]);

const isOne = (value: string | number, wanted: unknown) => (typeof value === "number" && typeof wanted === "number" ? Math.abs(value - wanted) < 1e-9 : String(value) === String(wanted));
/** The words of an alert's `where`, on one value that is there. */
export function isBad(value: string | number, bad: MatchJson): boolean {
  if (Array.isArray(bad)) return bad.some((one) => isOne(value, one));
  if (typeof bad !== "object" || bad === null) return isOne(value, bad);
  if ("not" in bad) return !(Array.isArray(bad.not) ? bad.not : [bad.not]).some((one) => isOne(value, one));
  if ("contains" in bad) return String(value).toLowerCase().includes(bad.contains.toLowerCase());
  if ("startsWith" in bad) return String(value).startsWith(bad.startsWith);
  if (!("above" in bad || "below" in bad || "atLeast" in bad || "atMost" in bad)) return false;
  const number = Number(value);
  const { above, below, atLeast, atMost } = bad as Partial<Record<"above" | "below" | "atLeast" | "atMost", unknown>>;
  // Between two limits is neither above nor below: either of them is enough.
  return !Number.isNaN(number) && ((typeof above === "number" && number > above) || (typeof below === "number" && number < below) || (typeof atLeast === "number" && number >= atLeast) || (typeof atMost === "number" && number <= atMost));
}

type At = readonly (string | number)[];
/** The blocks of one definition, by where it is: "logs/payment". */
export const blocksAt = (manifest: Partial<Pick<Understood, "logs" | "events">>, place: string): { at: At; blocks: readonly BlockJson[] } | undefined => {
  const [section, name] = [place.slice(0, place.indexOf("/")), place.slice(place.indexOf("/") + 1)];
  const all = section === "logs" ? manifest.logs : section === "events" ? manifest.events : undefined;
  const show = all && Object.hasOwn(all, name) ? all[name]!.show : undefined;
  return show && { at: [section, name, "show"], blocks: show };
};

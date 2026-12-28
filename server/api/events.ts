import { at, chosen, depthOf, type Event, factsOf, isOf, mainNumber, placeIn, spentIn } from "../answers/event-fields.ts";
import { type Compared, compareEvents, comparedAs, type Difference, holds, traitText } from "../answers/compare-events.ts";
import { type Answer } from "../answers/answer.ts";
import { alike, FEWEST, oddIn } from "../answers/odd-fields.ts";
import { SENT_BY } from "../ingest/origin.ts";
import { webAddress } from "../lib/web-address.ts";
import { query } from "../lib/clickhouse.ts";
import { ownNames } from "../lib/own-names.ts";
import { type Kinds, numberSql, type Value, valueOf } from "../lib/field-kinds.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { type Actor, bucketOf, bucketTimes, HttpError, scopeOf, scopeParams, where, type Scope } from "./http.ts";
import { type Filter, filterSql, HOT, KIND, LEVEL, listsIn, logFilter, type LogQuery, newestRows, parseSearch, readEvent } from "./logs.ts";
import { toCreate } from "./place.ts";

/** Events of one kind, or of several: what a table of them shows, how they split, what one of them has that is odd, and what sets some apart. */
export type EventsAsk = LogQuery;

// ── Reading some of them ─────────────────────────────────────────────────────────────────────────────────────────────

type Stored = { id: string; t: number; fields: Record<string, string>; kinds: Kinds; service: string; version: string; level: string };
/** The service, the release and the level are asked about like any field. */
type Timed = Event & { t: number };
const whole = ({ id, t, fields, kinds, ...beside }: Stored): Timed => ({ id, t, kinds, fields: ownNames({ ...Object.fromEntries(Object.entries(beside).filter(([, value]) => value)), ...fields }) });
const AT = "toUnixTimestamp64Milli(toDateTime64(Timestamp, 3))";
const EVENT = `EventId AS id, ${AT} AS t, LogAttributes AS fields, Kinds AS kinds, ServiceName AS service, ServiceVersion AS version, ${LEVEL} AS level`;
type Found = [id: string, second: number];
const FOUND = "(EventId, toUnixTimestamp(Timestamp))";
/** The seconds they came in are what the table is sorted by: without them, a thousand ids are looked for everywhere. */
const byId = async (found: Found[], scope: Scope) =>
  found.length ? (await query<Stored>(`SELECT ${EVENT} FROM logs WHERE ${where(scope)} AND toDateTime(Timestamp) IN {seconds:Array(DateTime)} AND EventId IN {ids:Array(String)}`, { params: { ...scopeParams(scope), ids: found.map(([id]) => id), seconds: [...new Set(found.map(([, second]) => second))] } })).map(whole) : [];

/** Kinds and services say which events are looked at. Everything else in a search is a question about them. */
const POPULATION = new Set(["kind", "operation", "service", "service.name", "task.kind"]);
const isPopulation = ({ field, op }: Filter) => POPULATION.has(field) && op === "is";
const filtersOf = (input: EventsAsk) => { const { filters, text } = parseSearch(input.q ?? ""); return { filters: [...(input.filters ?? []), ...filters], text }; };
/** The same events, before anything was asked of them. */
const everyOne = (input: EventsAsk): EventsAsk => ({ env: input.env, from: input.from, to: input.to, services: input.services, filters: filtersOf(input).filters.filter(isPopulation) });

const LIMITS = new Set(["gt", "gte"]);
/** `firstByte>300`: what counts as too much, when it was asked. */
const limitIn = (input: EventsAsk) => filtersOf(input).filters.find(({ op }) => LIMITS.has(op));
const mainOf = (input: EventsAsk, some: readonly Event[], facts = factsOf(some)) => limitIn(input)?.field ?? mainNumber(facts, some.length);

const SAMPLE = 1000;
/** Any of them, from a few moments of the period: read together, they are where the store keeps them together. */
async function someOf(input: EventsAsk, most = SAMPLE) {
  const scope = scopeOf(input);
  const { sql, params } = logFilter(input, scope, undefined, await listsIn(input, scope));
  const [eighth, moment] = [8, 800].map((parts) => `intDiv(toUnixTimestamp(Timestamp), ${Math.max(1, Math.ceil((scope.to - scope.from) / 1000 / parts))})`);
  const rows = await query<{ found: Found }>(`SELECT ${FOUND} AS found FROM logs WHERE ${sql} ORDER BY cityHash64(${eighth}), cityHash64(${moment}), EventId LIMIT ${Math.ceil(most / 4)} BY ${eighth} LIMIT ${most}`, { params });
  return byId(rows.map(({ found }) => found), scope);
}

const textSql = (field: string, name: string, params: Record<string, any>) => {
  if (field === "kind") return KIND;
  const hot = HOT[field];
  if (hot) return `toString(${hot})`;
  params[name] = field;
  return `LogAttributes[{${name}:String}]`;
};
const amountSql = (field: string, name: string, params: Record<string, any>) => {
  if (HOT[field] === "DurationMs") return "if(DurationMs > 0, toFloat64(DurationMs), NULL)";
  if (HOT[field]) return `toFloat64OrNull(toString(${HOT[field]}))`;
  params[name] = field;
  return numberSql(`{${name}:String}`);
};
const known = (value: number | null) => (value === null || Number.isNaN(value) ? null : value);

// ── The table ────────────────────────────────────────────────────────────────────────────────────────────────────────

export type EventTable = {
  /** What an event is about: its page, its route. Null: the sentence it was sent with. */ title: string | null;
  columns: string[];
  /** Who chose them: Vigie, or someone here for everyone. */ by: "vigie" | "everyone";
  /** The fields that split them best: `eventFigures` counts their values. */ rail: string[];
  /** Every field there is to pick, with a real value of each. */ fields: { field: string; example: string; is: Value["is"] }[];
  /** The number the events are about. */ main: string | null;
  /** The fields that say where its time went, in their order. */ spent: string[];
  /** What was asked to be too much. */ limit: { field: string; over: number } | null;
};
type Spread = { /** Half of them are under. */ half: number; /** One in twenty is over. */ most: number };
export type EventFigures = {
  events: number;
  /** Before anything was asked of them. */ of: number;
  /** Of the main number: those that were asked for, and all of them. */ asked: Spread | null; all: Spread | null; /** Of all of them, in as much time just before. */ before: Spread | null;
  rail: { field: string; values: { value: string; lines: number }[] }[];
};
const COLUMNS_KEPT = "event columns";
const kindAsked = (input: EventsAsk) => { const kinds = filtersOf(input).filters.filter(({ field, op }) => op === "is" && (field === "kind" || field === "operation")); return kinds.length === 1 && kinds[0]!.values.length === 1 ? kinds[0]!.values[0]! : ""; };

/** What a page shows of these events, picked from what arrived. Read from some of them, so a page starts at once. */
export async function eventTable(input: EventsAsk): Promise<EventTable> {
  const some = await someOf(everyOne(input));
  const facts = factsOf(some);
  const limit = limitIn(input);
  const picked = chosen(some, facts, mainOf(input, some, facts), limit && ((event) => isOf(event, limit.field) === "number" && Number(event.fields[limit.field]) > Number(limit.values[0])));
  const kept = readable().query<{ filter: string }, [string, string]>("SELECT filter FROM saved_views WHERE scope = ? AND name = ?").get(COLUMNS_KEPT, kindAsked(input));
  const event = (field: string) => some.find((one) => one.fields[field] !== undefined);
  return {
    ...picked,
    spent: picked.spent ? partsOf(picked.spent, some) : [],
    limit: limit ? { field: limit.field, over: Number(limit.values[0]) } : null,
    columns: kept ? kept.filter.split(" ") : picked.columns,
    by: kept ? "everyone" : "vigie",
    fields: [...facts.keys()].toSorted((a, b) => depthOf(a) - depthOf(b) || a.localeCompare(b)).map((field) => { const { is, text } = valueOf(event(field)?.fields[field], event(field)?.kinds[field]); return { field, example: text.slice(0, 80), is }; }),
  };
}

/** `stages.route`, `stages.data`: in the order most of them were sent. */
const partsOf = (group: string, some: readonly Event[]) => {
  const orders = some.flatMap((event) => { const spent = spentIn(event); return spent?.field === group ? [spent.parts.map(({ name }) => `${group}.${name}`)] : []; });
  return orders.reduce<string[]>((longest, one) => (one.length > longest.length ? one : longest), []);
};

/** How many there are, how their main number spreads, and how many have each value of the rail. Counted on all of them. */
export async function eventFigures({ rail, main, ...input }: EventsAsk & { rail: string[]; main: string | null }): Promise<EventFigures> {
  if (rail.length > 12) throw new HttpError(400, "At most 12 fields.");
  const scope = scopeOf(input);
  const lists = await listsIn(input, scope);
  const asked = filtersOf(input).filters.map(({ field }) => field);
  const counted = async (fields: string[], skip?: string) => {
    if (!fields.length) return [];
    const { sql, params } = logFilter(input, scope, skip, lists);
    const each = fields.map((field, i) => `(${i}, ${textSql(field, `r${i}`, params)})`).join(", ");
    return (await query<{ at: number; value: string; lines: number }>(`SELECT one.1 AS at, one.2 AS value, count() AS lines FROM (SELECT arrayJoin([${each}]) AS one FROM logs WHERE ${sql}) WHERE value != '' GROUP BY at, value ORDER BY lines DESC, value LIMIT 12 BY at`, { params })).map(({ at, ...row }) => ({ field: fields[at]!, ...row }));
  };
  const spread = async (one: EventsAsk, over = scope) => {
    const { sql, params } = logFilter(one, over, undefined, lists);
    const amount = main ? amountSql(main, "main", params) : "CAST(NULL AS Nullable(Float64))";
    const [row] = await query<{ events: number; half: number | null; most: number | null }>(`SELECT count() AS events, quantileTDigest(0.5)(${amount}) AS half, quantileTDigest(0.95)(${amount}) AS most FROM logs WHERE ${sql}`, { params });
    const [half, most] = [known(row?.half ?? null), known(row?.most ?? null)];
    return { events: row?.events ?? 0, spread: half !== null && most !== null ? { half, most } : null };
  };
  // A list does not narrow itself: with the new engine ticked, the old one still says how many it has.
  const [mine, all, before, ...values] = await Promise.all([
    spread(input),
    spread(everyOne(input)),
    main ? spread({ ...everyOne(input), from: 2 * scope.from - scope.to, to: scope.from }, scopeOf({ ...input, from: 2 * scope.from - scope.to, to: scope.from })) : null,
    counted(rail.filter((field) => !asked.includes(field))),
    ...rail.filter((field) => asked.includes(field)).map((field) => counted([field], field)),
  ]);
  const found = values.flat();
  return { events: mine.events, of: all.events, asked: mine.spread, all: all.spread, before: before && before.events >= FEWEST ? before.spread : null, rail: rail.map((field) => ({ field, values: found.filter((row) => row.field === field).map(({ value, lines }) => ({ value, lines })) })) };
}

export type EventRow = { id: string; t: number; level: string; title: string; main: number | null; cells: string[]; /** What each part took, in the order of `spent`. */ spent: number[] };
export type EventRowsAsk = EventsAsk & { title?: string | null; columns: string[]; main?: string | null; spent?: string[]; before?: number; limit?: number };
/** The events themselves, the newest first, with only the fields that are shown. */
export async function eventRows({ title = null, columns, main = null, spent = [], ...input }: EventRowsAsk): Promise<{ rows: EventRow[]; next: number | null }> {
  const params: Record<string, any> = {};
  const cells = columns.map((field, i) => textSql(field, `c${i}`, params)).join(", ");
  const select = `EventId AS id, ${AT} AS t, ${LEVEL} AS level, ${title ? `if(${textSql(title, "title", params)} = '', Body, ${textSql(title, "title", params)})` : "Body"} AS title,
    ${main ? amountSql(main, "main", params) : "CAST(NULL AS Nullable(Float64))"} AS main, CAST([${cells}] AS Array(String)) AS cells,
    CAST([${spent.map((field, i) => `ifNull(${amountSql(field, `s${i}`, params)}, 0)`).join(", ")}] AS Array(Float64)) AS spent`;
  const { rows, next } = await newestRows<EventRow>(input, select, params);
  return { rows: rows.map((row) => ({ ...row, main: known(row.main) })), next };
}

export type EventStrip = { start: number; step: number; /** What was asked, and the others of the same kind. */ asked: number[]; others: number[]; releases: { t: number; version: string }[] };
/** How many came at each moment, and how many of them are what was asked. */
export async function eventStrip(input: EventsAsk): Promise<EventStrip> {
  const scope = scopeOf(input, 120);
  const every = logFilter(everyOne(input), scope);
  const { sql, params } = logFilter(input, scope, undefined, await listsIn(input, scope));
  const [rows, releases] = await Promise.all([
    query<{ t: number; n: number; asked: number }>(`SELECT ${bucketOf("Timestamp")} AS t, count() AS n, countIf(ifNull(${sql}, 0)) AS asked FROM logs WHERE ${every.sql} GROUP BY t`, { params }),
    newReleases(everyOne(input)),
  ]);
  const times = bucketTimes(scope);
  const found = new Map(rows.map((row) => [row.t, row]));
  return { start: times[0]!, step: scope.bucket * 1000, asked: times.map((t) => found.get(t)?.asked ?? 0), others: times.map((t) => { const row = found.get(t); return row ? row.n - row.asked : 0; }), releases };
}

/** Releases whose first event came in this period, and not with its first ones: those may have been there before. */
export async function newReleases(input: EventsAsk): Promise<{ t: number; version: string }[]> {
  const scope = scopeOf(input);
  // Those of the services these events come from: another app's release says nothing here.
  const mine = logFilter(input, scope);
  const services = await query<{ service: string }>(`SELECT DISTINCT ServiceName AS service FROM logs WHERE ${mine.sql} LIMIT 50`, { params: mine.params });
  if (!services.length) return [];
  const { sql, params } = logFilter({ env: input.env, from: input.from, to: input.to, filters: [{ field: "service", op: "is", values: services.map(({ service }) => service) }] }, scope);
  const since = scopeParams({ ...scope, from: scope.from - 2 * DAY });
  const rows = await query<{ version: string; t: number }>(`SELECT ServiceVersion AS version, toUnixTimestamp64Milli(toDateTime64(min(Timestamp), 3)) AS t FROM logs WHERE ${sql} AND ServiceVersion != '' GROUP BY version HAVING t > {start:Int64} ORDER BY t`, { params: { ...params, from: since.from, start: scope.from } });
  return rows.filter((_, i) => rows.length <= MOST_MARKS || i >= rows.length - MOST_MARKS);
}
const DAY = 86_400_000;
const MOST_MARKS = 6;

/** The columns everyone here gets for a kind. None of them: back to those Vigie picks. */
export function keepEventColumns({ kind, columns }: { kind: string; columns: string[] }, actor: Actor) {
  const project = toCreate(actor, "telemetry:read", "saved_views");
  if (columns.some((field) => /\s/.test(field))) throw new HttpError(400, "A field has no space in its name.");
  db.transaction(() => {
    db.query("DELETE FROM saved_views WHERE project_id = ? AND scope = ? AND name = ?").run(project, COLUMNS_KEPT, kind);
    if (columns.length) db.query("INSERT INTO saved_views (id, project_id, name, scope, filter) VALUES (?, ?, ?, ?, ?)").run(crypto.randomUUID(), project, kind, COLUMNS_KEPT, columns.join(" "));
  })();
  return { ok: true };
}

/** `kind:ssr.render` and its 2,400, the most frequent first. */
export async function eventKinds(input: EventsAsk): Promise<{ kind: string; lines: number }[]> {
  const scope = scopeOf(input);
  const { sql, params } = logFilter(input, scope, "kind", await listsIn(input, scope));
  return query(`SELECT ${KIND} AS kind, count() AS lines FROM logs WHERE ${sql} GROUP BY kind ORDER BY lines DESC, kind LIMIT 50`, { params });
}

// ── In groups ────────────────────────────────────────────────────────────────────────────────────────────────────────

export type EventGroup = { values: string[]; events: number; /** How many pass the limit that was asked for. */ over: number; half: number | null; most: number | null };
export type EventGroups = { rows: EventGroup[]; /** How many there are, shown or not. */ groups: number; main: string | null; /** `firstByte>300`: counted in each group, and no longer a filter. */ limit: string | null; /** The one group that stands apart from all the others. */ apart: EventGroup | null };
const MOST_GROUPS = 200;

/** One line per value of a field, or per pair of two. A limit in the search becomes a count: "136 of 136 over 300 ms". */
export async function eventGroups(input: EventsAsk & { by: string[] }): Promise<EventGroups> {
  if (!input.by.length || input.by.length > 2) throw new HttpError(400, "Group by one field, or by two.");
  const scope = scopeOf(input);
  const { filters, text } = filtersOf(input);
  const limit = filters.find(({ op }) => LIMITS.has(op));
  const rest: EventsAsk = { ...input, q: text && `"${text}"`, filters: filters.filter((one) => one !== limit) };
  const main: string | null = limit?.field ?? (await someOf(everyOne(input), 300).then((some) => mainNumber(factsOf(some), some.length))) ?? null;
  const { sql, params } = logFilter(rest, scope, undefined, await listsIn(rest, scope));
  const amount = main ? amountSql(main, "main", params) : "CAST(NULL AS Nullable(Float64))";
  if (limit) params.limit = Number(limit.values[0]);
  const by = input.by.map((field, i) => `${textSql(field, `g${i}`, params)} AS g${i}`);
  const names = input.by.map((_, i) => `g${i}`).join(", ");
  const found = await query<{ values: string[]; events: number; over: number; half: number | null; most: number | null; groups: number }>(
    `SELECT [${names}] AS values, count() AS events, ${limit ? `countIf(ifNull(${amount} ${limit.op === "gt" ? ">" : ">="} {limit:Float64}, 0))` : "0"} AS over, quantileTDigest(0.5)(${amount}) AS half, quantileTDigest(0.95)(${amount}) AS most, count() OVER () AS groups
     FROM (SELECT *, ${by.join(", ")} FROM (SELECT LogAttributes, Kinds, Operation, Kind, SeverityText, ServiceName, ServiceVersion, Outcome, Status, Method, Route, DurationMs, DbQueries, TaskKind, TaskId, UserId, AccountId, TraceId, Body FROM logs WHERE ${sql})) GROUP BY ${names} ORDER BY ${limit ? "over DESC, " : ""}${main ? "ifNotFinite(ifNull(most, 0), 0) DESC, " : ""}events DESC LIMIT ${MOST_GROUPS}`,
    { params },
  );
  const rows = found.map(({ groups: _groups, half, most, ...row }): EventGroup => ({ ...row, half: known(half), most: known(most) }));
  return { rows, groups: found[0]?.groups ?? 0, main, limit: limit ? `${limit.field}${limit.op === "gt" ? ">" : ">="}${limit.values[0]}` : null, apart: apartFrom(rows, Boolean(limit)) };
}

const TWICE = 2;
/** One group, of 20 events or more, whose middle one is twice as slow as that of every other, and with a limit, that has more than half of what passes it. */
export function apartFrom(rows: readonly EventGroup[], limited: boolean): EventGroup | null {
  const enough = rows.filter(({ events, half }) => events >= FEWEST && half !== null).toSorted((a, b) => b.half! - a.half!);
  const [first, second] = enough;
  if (!first || !second || first.half! < second.half! * TWICE) return null;
  return limited && first.over * 2 <= rows.reduce((sum, { over }) => sum + over, 0) ? null : first;
}

// ── Compared ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type Row = Difference & { /** As a search asks for it. */ search: string; /** How many of the first side have it. */ has: number };
/** One event of the drawing. `rows`: which of the first rows it has, a bit for each. */
export type Dot = [t: number, value: number, asked: 0 | 1, rows: number];
export type EventCompare = Omit<Compared, "rows" | "split"> & {
  says: Answer; inside: number; others: number; rows: Row[]; split: Row[];
  /** Some of both sides, each where it stands. Null when the events have no number. */ drawn: { field: string; limit: number | null; dots: Dot[]; releases: { t: number; version: string }[] } | null;
};
/** What the first ones are compared with. Nothing: the rest of the same kinds, in the same period. */
export type Against = { q?: string; filters?: Filter[]; from?: number; to?: number };

/** Enough to see a difference of one in twenty, few enough to hold: 4,000 events of 150 fields are 15 MB. */
const EACH = 2000;
const SHOWN = 24;
type Half = { scope: Scope; /** What both halves have. */ within: Filter[]; /** What only the first has. */ question: Filter[]; words: Pick<LogQuery, "q" | "level" | "pattern"> };
/** Those that answer the question, then the others: how many, and what `measured` says of each. */
async function halves<T>({ scope, within, question, words }: Half, measured: string, traits: Filter[] = [], lists?: ReadonlySet<string>): Promise<[({ n: number } & T) | undefined, ({ n: number } & T) | undefined]> {
  const beside = logFilter({ env: scope.env, from: scope.from, to: scope.to, ...words }, scope);
  const params = { ...beside.params };
  const sql = filterSql([...within, ...question, ...traits], params, undefined, lists);
  const asked = [beside.sql, ...sql.slice(within.length, within.length + question.length)].join(" AND ");
  const fields = traits.length ? traits.map((_, i) => `ifNull(${sql[within.length + question.length + i]}, 0) AS t${i}`).join(", ") : `${FOUND} AS found`;
  const rows = await query<{ side: number; n: number } & T>(`SELECT side, count() AS n, ${measured} FROM (SELECT ${fields}, toUInt8(ifNull(${asked}, 0)) AS side FROM logs WHERE ${[where(scope), ...sql.slice(0, within.length)].join(" AND ")}) GROUP BY side`, { params });
  return [rows.find(({ side }) => side === 1), rows.find(({ side }) => side === 0)];
}

/**
 * What the events of a search have that the others do not. It looks for it in some of each side, then counts what it found
 * in all of them, so that no figure on the page is a guess.
 */
export async function eventCompare(input: EventsAsk & { against?: Against }): Promise<EventCompare> {
  const { against, level, pattern } = input;
  const { filters, text } = filtersOf(input);
  const question = filters.filter((one) => !isPopulation(one));
  if (!against && !question.length && !text && !level && !pattern) throw new HttpError(400, "Say which of these events to compare with the others: firstByte>300, or level=error.");
  const scope = scopeOf(input);
  const words = { q: text && `"${text}"`, level, pattern };
  const other = scopeOf({ ...input, from: against?.from ?? input.from, to: against?.to ?? input.to });
  const theirs = against?.q === undefined && !against?.filters ? undefined : filtersOf({ ...input, q: against.q, filters: against.filters });
  const read = async <T>(measured: string, traits: Filter[] = []) => {
    const lists = await listsIn({ ...input, q: "", filters: [...filters, ...(theirs?.filters ?? []), ...traits] }, { ...scope, from: Math.min(scope.from, other.from), to: Math.max(scope.to, other.to) });
    if (!against) return halves<T>({ scope, within: filters.filter(isPopulation), question, words }, measured, traits, lists);
    const [[mine], [others]] = await Promise.all([
      halves<T>({ scope, within: filters, question: [], words }, measured, traits, lists),
      halves<T>({ scope: other, within: theirs?.filters ?? filters, question: [], words: theirs ? { q: theirs.text && `"${theirs.text}"` } : words }, measured, traits, lists),
    ]);
    return [mine, others];
  };
  const sides = await read<{ ids: Found[] }>(`groupArraySample(${EACH}, 7)(found) AS ids`);
  const [mine, rest] = sides.map((side) => side ?? { n: 0, ids: [] as Found[] }) as [{ n: number; ids: Found[] }, { n: number; ids: Found[] }];
  const [inside, others] = await Promise.all([byId(mine.ids, scope), byId(rest.ids, other)]);
  const few = [...inside.slice(0, 200), ...others.slice(0, 200)];
  const main = mainNumber(factsOf(few), few.length);
  const about = aboutOf([...question, ...(theirs?.filters ?? []).filter((one) => !isPopulation(one))], input);
  const found = compareEvents(inside, others, about, main);
  const shown = [...found.rows.slice(0, SHOWN), ...found.split.slice(0, SHOWN)];
  if (shown.length && (mine.n > inside.length || rest.n > others.length)) {
    const traits = shown.map(({ field, value, op }): Filter => ({ field, op, values: op === "missing" ? [] : [value] }));
    const [all, allOthers] = await read<{ has: number[] }>(`[${shown.map((_, i) => `countIf(t${i})`).join(", ")}] AS has`, traits);
    if (all && allOthers) for (const [i, row] of shown.entries()) Object.assign(row, { inside: all.has[i]! / all.n, others: allOthers.has[i]! / allOthers.n, without: all.n - all.has[i]! });
  }
  const named = (row: Difference): Row => ({ ...row, search: traitText(row), has: mine.n - row.without });
  const drawnBy = limitIn(input)?.field ?? main;
  const marked = [...found.rows, ...found.split].slice(0, SHOWN);
  const dots = (side: readonly Timed[], asked: 0 | 1) => side.flatMap((event): Dot[] => (drawnBy && isOf(event, drawnBy) === "number" ? [[event.t, Number(event.fields[drawnBy]), asked, marked.reduce((bits, row, i) => bits + (holds(event, row) ? 2 ** i : 0), 0)]] : []));
  const drawn = drawnBy ? { field: drawnBy, limit: Number(limitIn(input)?.values[0] ?? Number.NaN), dots: [...dots(others, 0), ...dots(inside, 1)], releases: await newReleases({ ...everyOne(input), from: Math.min(scope.from, other.from), to: Math.max(scope.to, other.to) }) } : null;
  return { ...found, drawn: drawn?.dots.length ? { ...drawn, limit: known(drawn.limit) } : null, says: comparedAs(found, mine.n, rest.n), inside: mine.n, others: rest.n, rows: found.rows.map(named), split: found.split.map(named) };
}

export type EventSide = { q: string; field: string; value: string; op: Filter["op"]; events: number };
/**
 * What is worth comparing in events of this kind, before anyone thought of it: the slowest, and of what splits them in
 * two, a new engine or a release, the side that came last.
 */
export async function eventSides(input: EventsAsk): Promise<EventSide[]> {
  const every = everyOne(input);
  const scope = scopeOf(every);
  const some = await someOf(every);
  const facts = factsOf(some);
  const picked = chosen(some, facts, mainOf(input, some, facts));
  const limit = limitIn(input);
  const over = limit ? Number(limit.values[0]) : picked.main ? at(facts.get(picked.main)?.numbers ?? [], 0.95) : Number.NaN;
  const slow: Filter[] = picked.main && !Number.isNaN(over) ? [{ field: picked.main, op: limit?.op ?? "gt", values: [String(over)] }] : [];
  // What failed is worth it whether or not a rail would list it.
  const halves = [...new Set(["level", ...picked.rail])].flatMap((field): Filter[] => {
    const values = [...(facts.get(field)?.values ?? [])].filter(([, n]) => n >= FEWEST);
    if (field === "level") return values.some(([value]) => value === "error") ? [{ field, op: "is", values: ["error"] }] : [];
    if (values.length !== 2) return [];
    const first = (value: string) => Math.min(...some.filter(({ fields }) => fields[field] === value).map(({ t }) => t));
    const [last, before] = values.map(([value]) => ({ value, t: first(value) })).toSorted((a, b) => b.t - a.t);
    // Both there from the start: neither is new, and which of them to look at is anyone's guess.
    return last!.t - before!.t > (scope.to - scope.from) * NEW ? [{ field, op: "is", values: [last!.value] }] : [];
  });
  // A release comes last: what it brought, a new engine, says more than its number.
  const isRelease = ({ field }: Filter) => Number(HOT[field] === HOT.version);
  const sides = [...slow, ...halves.toSorted((a, b) => isRelease(a) - isRelease(b))].slice(0, SIDES);
  if (!sides.length) return [];
  const base = filtersOf(every).filters;
  const params: Record<string, any> = { ...scopeParams(scope) };
  const sql = filterSql([...base, ...sides], params, undefined, await listsIn({ ...every, filters: [...base, ...sides] }, scope));
  const [counts] = await query<{ has: number[] }>(`SELECT [${sql.slice(base.length).map((one) => `countIf(${one})`).join(", ")}] AS has FROM logs WHERE ${[where(scope), ...sql.slice(0, base.length)].join(" AND ")}`, { params });
  return sides.map(({ field, op, values: [value = ""] }, i) => ({ q: `${field}${op === "gt" ? ">" : op === "gte" ? ">=" : ":"}${/[\s"]/.test(value) ? `"${value.replaceAll('"', "")}"` : value}`, field, op, value, events: counts?.has[i] ?? 0 })).filter(({ events }) => events >= FEWEST);
}
const SIDES = 4;
/** It came after the others by more than this share of the period. */
const NEW = 0.05;

/** Every name of what was asked about: `route` is stored as `route.pattern`, and an error has a level. */
function aboutOf(question: readonly Filter[], { level, pattern }: EventsAsk) {
  const about = new Set(question.map(({ field }) => field));
  for (const { field } of question) for (const [name, column] of Object.entries(HOT)) if (column === HOT[field]) about.add(name);
  if (level) about.add("level");
  if (pattern) about.add("message");
  return about;
}

// ── One of them ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type Part = { name: string; /** Null: it never got there. */ took: number | null; usual: number | null };
export type EventStory = {
  id: string; t: number; kind: string; level: string; service: string; version: string; env: string;
  title: string; /** The field the title comes from. */ about: string | null; says: string;
  /** Sent by a page, so anyone could have. */ browser: boolean;
  error: { why: string; fix: string; link: string; fingerprint: string } | null;
  main: { field: string; value: number; usual: number | null } | null;
  /** What sets its kind apart in two or in a few: the engine, the region. */ beside: { field: string; value: string }[];
  /** In the order it was sent, with what ran inside each part. */ spent: { field: string; parts: (Part & { inside: (Part & { tries: number })[] })[] } | null;
  odd: { field: string; value: string; usual: string | null }[];
  related: Related[];
  /** By the first part of their name, in the order they were sent. */ groups: { name: string; fields: (Value & { field: string })[] }[];
  /** Fields that never arrived: the sender has a limit. */ dropped: number;
  /** As it was sent, numbers as numbers. */ json: string;
};
export type Related =
  | { is: "event"; id: string; kind: string; browser: boolean; status: number; took: number; /** Milliseconds after this one: before it when less than 0. */ after: number }
  | { is: "trace"; id: string; steps: number }
  | { is: "same"; field: string; value: string; events: number }
  | { is: "release"; version: string; /** How long it had been there. */ since: number };
const HOUR = 3_600_000;
/** On the page already, in words of its own. */
const SAID = /^(error\..*|level)$/;
/** A number that only repeats how long it took: the stages say where. */
const ECHO = 0.9;
/** Who or what an event is about, the closest first. */
const LINKS = [/(^|[._])(order|cart)[._]?(id|Id)$/, /(^|[._])session[._]?(id|Id)$/, /(^|[._])visitor[._]?(id|Id)$/, /(^|[._])(user|customer)[._]?(id|Id)$/];

/** One event as a story: where its time went, what is not as usual, what is around it, then all it holds. */
export async function eventStory(id: string): Promise<EventStory> {
  const event = await readEvent(id);
  const { attrs, kinds, t, environment: env, version } = event;
  const kind = event.kind === "operation" ? attrs.operation! : event.kind;
  const [some, related] = await Promise.all([
    someOf({ env, from: t - DAY, to: t + HOUR, filters: [{ field: "kind", op: "is", values: [kind] }] }, 2000),
    relatedTo({ id, t, env, traceId: event.traceId, attrs, version }),
  ]);
  const others = some.filter((one) => one.id !== id);
  const place = placeIn(Object.keys(attrs));
  const near = place ? others.filter(({ fields }) => fields[place] === attrs[place]) : [];
  const facts = factsOf(others);
  const mine: Event = { id, fields: ownNames({ ...(event.version && { version: event.version }), ...attrs }), kinds };
  const main = mainNumber(facts, others.length) ?? mainNumber(factsOf([mine]), 1);
  const { main: usual, odd } = oddIn(mine, { kind: others, place: near }, main);
  const picked = chosen(others, facts, main);
  const names = [...new Set([...Object.keys(attrs), ...Object.keys(kinds)])].filter((field) => field !== SENT_BY && field !== "vigie.fieldsDropped");
  const fields = names.map((field) => ({ field, ...valueOf(attrs[field], kinds[field]) }));
  const groups = Map.groupBy(fields, ({ field }) => (field.includes(".") ? field.slice(0, field.indexOf(".")) : ""));
  const about = place;
  const among = near.length >= FEWEST ? factsOf(near) : facts;
  const spent = withParts(mine, near.length >= FEWEST ? near : others);
  const failed = attrs["error.message"] || event.level === "error" || event.level === "fatal";
  return {
    id, t, kind, level: event.level, service: event.service, version, env,
    title: (failed ? attrs["error.message"] || event.body : about ? attrs[about]! : event.body) || kind,
    about: failed ? null : about, says: event.body,
    browser: attrs[SENT_BY] === "browser",
    error: failed ? { why: attrs["error.why"] || attrs.why || "", fix: attrs["error.fix"] || attrs.fix || "", link: (attrs[SENT_BY] !== "browser" && webAddress(attrs["error.link"] || attrs.link)) || "", fingerprint: event.fingerprint } : null,
    main: main && isOf(mine, main) === "number" ? { field: main, value: Number(mine.fields[main]), usual: usual?.usual ?? null } : null,
    beside: picked.rail.filter((field) => field !== about && field !== "version" && field !== "level" && mine.fields[field]).slice(0, 2).map((field) => ({ field, value: mine.fields[field]! })),
    spent,
    odd: odd.flatMap((one) => [one.field, ...one.with]).filter((field) => field !== main && !SAID.test(field) && !(spent && among.get(field)?.measured && (alike(others, field, main ?? "") ?? 0) > ECHO)).map((field) => ({ field, value: mine.fields[field] ?? "", usual: usualOf(among, field) })),
    related,
    groups: [...groups].map(([name, held]) => ({ name, fields: held })),
    dropped: Number(attrs["vigie.fieldsDropped"] ?? 0),
    json: JSON.stringify(asSent(fields), null, 2),
  };
}

/** What a field usually says: the middle of its numbers, or its most frequent word. */
function usualOf(all: ReturnType<typeof factsOf>, field: string): string | null {
  const facts = all.get(field);
  if (!facts || facts.filled < FEWEST) return null;
  if (facts.number) return String(at(facts.numbers, 0.5));
  return [...facts.values].reduce((most, one) => (one[1] > most[1] ? one : most), ["", 0])[0] || null;
}

const middle = (numbers: number[]) => (numbers.length < FEWEST ? null : at(numbers.toSorted((a, b) => a - b), 0.5));
const TOOK = /^(took|duration|durationMs|ms|elapsed)$/;
type Ran = { name: string; took: number; tries: number };
/** `[{ name: "stock.forProduct", took: 1012, tries: 3 }]`: what ran inside a part, when its app says so. */
function ranIn(text: string | undefined): Ran[] {
  if (!text?.startsWith("[{")) return [];
  try {
    return (JSON.parse(text) as Record<string, unknown>[]).flatMap((one) => {
      const took = Object.keys(one).find((key) => TOOK.test(key) && typeof one[key] === "number");
      return took && typeof one.name === "string" ? [{ name: one.name, took: one[took] as number, tries: Number(one.tries ?? one.attempts) || 1 }] : [];
    });
  } catch {
    return [];
  }
}
/** What ran in less than this share of the longest is not worth a line. */
const SHORT = 0.015;
const MOST_INSIDE = 6;
function withParts(event: Event, others: readonly Event[]): EventStory["spent"] {
  const spent = spentIn(event);
  if (!spent) return null;
  const theirs = others.map((one) => spentIn(one)).filter((one) => one?.field === spent.field);
  const parts = spent.parts.map(({ name, took }) => {
    // `stages.data` and `data.loaders` go by the same name.
    const list = Object.keys(event.fields).find((field) => (field === name || field.startsWith(`${name}.`)) && ranIn(event.fields[field]).length > 0);
    const ran = list ? ranIn(event.fields[list]) : [];
    const longest = Math.max(0, ...ran.map((one) => one.took));
    const usual = new Map<string, number[]>();
    if (list) for (const { fields } of others) for (const one of ranIn(fields[list])) usual.set(one.name, [...(usual.get(one.name) ?? []), one.took]);
    const inside = ran.filter((one) => one.took >= longest * SHORT).toSorted((a, b) => b.took - a.took).slice(0, MOST_INSIDE);
    return { name, took, usual: middle(theirs.flatMap((one) => one!.parts.find((part) => part.name === name)?.took ?? [])), inside: inside.map((one) => ({ ...one, usual: middle(usual.get(one.name) ?? []) })) };
  });
  return { field: spent.field, parts };
}

/** A name with dots is an object again, unless something already stands there. */
function asSent(fields: readonly (Value & { field: string })[]) {
  const json: Record<string, unknown> = {};
  const read = ({ is, text }: Value): unknown => {
    if (is === "null") return null;
    if (is === "flag") return text === "true";
    // Past 2^53 a number would lose digits.
    if (is === "number") return Number.isInteger(Number(text)) && !Number.isSafeInteger(Number(text)) ? text : Number(text);
    return is === "text" ? text : JSON.parse(text);
  };
  const isObject = (one: unknown): one is Record<string, unknown> => typeof one === "object" && one !== null && !Array.isArray(one);
  const put = (into: Record<string, unknown>, name: string, value: unknown) => void Object.defineProperty(into, name, { value, enumerable: true, writable: true, configurable: true });
  for (const one of fields) {
    const parts = one.field.split(".");
    let into: Record<string, unknown> | null = json;
    for (const part of parts.slice(0, -1)) {
      if (!into) break;
      if (!Object.hasOwn(into, part)) put(into, part, {});
      into = isObject(into[part]) ? into[part] : null;
    }
    if (into) put(into, parts.at(-1)!, read(one));
    else put(json, one.field, read(one));
  }
  return json;
}

async function relatedTo({ id, t, env, traceId, attrs, version }: { id: string; t: number; env: string; traceId: string; attrs: Record<string, string>; version: string }): Promise<Related[]> {
  const scope = scopeOf({ env, from: t - DAY, to: t + HOUR });
  const params = { ...scopeParams(scope), id, traceId, version };
  const links = LINKS.flatMap((name) => Object.keys(attrs).find((field) => name.test(field) && attrs[field]) ?? []).slice(0, 2);
  const [inTrace, [spans], same, [release]] = await Promise.all([
    traceId ? query<{ id: string; kind: string; sent: string; status: number; took: number; at: number }>(`SELECT EventId AS id, ${AT} AS at, ${KIND} AS kind, LogAttributes['${SENT_BY}'] AS sent, Status AS status, DurationMs AS took FROM logs WHERE ${where(scope)} AND TraceId = {traceId:String} AND EventId != {id:String} AND Kind != 'log' ORDER BY Timestamp LIMIT 3`, { params }) : [],
    traceId ? query<{ n: number }>(`SELECT count() AS n FROM spans WHERE ${where(scope)} AND TraceId = {traceId:String}`, { params }) : [],
    Promise.all(links.map(async (field) => { const held: Record<string, any> = { ...params, value: attrs[field] }; const [row] = await query<{ n: number }>(`SELECT count() AS n FROM logs WHERE ${where(scope)} AND ${textSql(field, "name", held)} = {value:String}`, { params: held }); return { field, n: row?.n ?? 0 }; })),
    version ? query<{ first: number }>(`SELECT toUnixTimestamp64Milli(toDateTime64(min(Timestamp), 3)) AS first FROM logs WHERE ${where({ ...scope, from: 0 })} AND ServiceVersion = {version:String}`, { params: { ...params, from: scopeParams({ ...scope, from: t - 90 * DAY }).from } }) : [],
  ]);
  return [
    ...inTrace.map(({ id, kind, sent, status, took, at }): Related => ({ is: "event", id, kind, browser: sent === "browser", status, took, after: at - t })),
    ...(spans?.n ? [{ is: "trace" as const, id: traceId, steps: spans.n }] : []),
    // Alone, it leads to itself.
    ...same.filter(({ n }) => n > 1).map(({ field, n }): Related => ({ is: "same", field, value: attrs[field]!, events: n })),
    ...(release && version ? [{ is: "release" as const, version, since: Math.max(0, t - release.first) }] : []),
  ];
}

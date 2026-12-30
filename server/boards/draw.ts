import type { AskJson } from "../../sdk/json/index.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { expanded } from "../api/made-metrics.ts";
import { without } from "../lib/asked.ts";
import { halvesOf, otherOf } from "../lib/two.ts";
import { duration, fieldSaid, looking, nameOf, saidOf, stepOf } from "../api/explore.ts";
import { runWidget } from "../api/dashboards.ts";
import { type Actor, HttpError, type ScopeInput, scopeOf, scopeParams, where } from "../api/http.ts";
import { projectHere } from "../api/place.ts";
import { withShipped } from "../definitions/shipped.ts";
import { meaningIn } from "../answers/meaning.ts";
import { boundsOf, type Told } from "../definitions/show.ts";
import { partsOf } from "../answers/measures.ts";
import { addsUp, grows, readByHighest } from "../answers/adds-up.ts";
import { aboutFailures, isBadPart } from "../answers/failing.ts";
import { overOf } from "../answers/shape.ts";
import { loadNames, toldApart } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { answer, type Bounds } from "../query/index.ts";
import { isKnown } from "../query/vocabulary.ts";
import type { AskTile, SqlTile, Tile } from "./board.ts";
import { figureOf, lastHeard, noLonger } from "../definitions/carried.ts";
import { inKeys } from "./names.ts";
import { newestFirst } from "../answers/releases.ts";
import { ofRows } from "./table.ts";

export type Meaning = Told["means"];
export type Line = { id: string; label: string; values: (number | null)[]; bad: boolean; /** Over the whole period, for what cannot be added up. */ whole?: number | null; /** A release that another has replaced. */ old?: true };
export type ListRow = { id: string; label: string; value: number | null; bad: boolean; /** Of the whole, from 0 to 1. Only for what adds up. */ share?: number };
export type Cell = string | number | boolean | null;

/** What a chart draws, whether it was asked as a question or in SQL. */
export type Drawing =
  /** With `whole`, its first line is all of them and the others are parts of it. */
  | { is: "lines"; start: number; step: number; adds: boolean; /** Several steps as one: the highest of them, for what has neither a sum nor a mean. */ highest?: true; /** Its last bar is of a step that still goes on. */ grows?: true; whole: boolean; lines: Line[]; more: boolean; /** The same moments of another day. */ before?: (number | null)[] }
  | { is: "number"; value: number | null; /** Against the same length of time before. "new": there was none. */ change: number | "new" | null; start: number; step: number; values: (number | null)[]; bad: boolean }
  | { is: "list"; rows: ListRow[]; more: boolean }
  /** How many fell between each limit and the next, for each moment. The last count is of those over every limit. */
  | { is: "spread"; start: number; step: number; limits: number[]; moments: number[][]; /** The usual value over the period, and the one that 5% go over. */ usual: number; slow: number }
  | { is: "rows"; columns: string[]; rows: Record<string, Cell>[] }
  | { is: "nothing"; because: "silent" | "nothing matched" | "not recorded" | "nothing to divide by" | "gone" }
  | { is: "wrong"; says: string };
export type Drawn = { drawing: Drawing; means: Meaning; /** The values of a split are written in this font. */ mono: boolean; /** What it is split by: "Route". */ by?: string };

const [HOUR, DAY] = [3_600_000, 86_400_000];
const BACK = { day: DAY, week: 7 * DAY };
const LINES = 5;
/** Several lines need more room between their points than one. */
const [POINTS, SPLIT_POINTS, APART_POINTS] = [120, 72, 24];
/** Fewer events than this, now and before, and the change is not said. */
const FEW = 5;

/** `points`: how many moments, at most. A small picture needs fewer. */
export async function draw(tile: Tile, input: ScopeInput, by: Actor, points?: number): Promise<Drawn> {
  try {
    if ("sql" in tile) return await drawSql(tile, input, by);
    const drawn = await drawAsk(tile, input, by, points);
    return isNothing(drawn.drawing) ? ((await goneFrom(tile, input, by)) ?? drawn) : drawn;
  } catch (error) {
    if (error instanceof HttpError && error.status !== 403) return { drawing: { is: "wrong", says: error.text }, means: {}, mono: false };
    throw error;
  }
}

const isNothing = (drawing: Drawing) => drawing.is === "nothing" || (drawing.is === "number" && !drawing.value) || (drawing.is === "lines" && drawing.lines.every(({ values }) => !values.some(Boolean)));
/** A name of V1 that the app does not say any more: since when, and its last figure over the same time. */
async function goneFrom(tile: AskTile, input: ScopeInput, by: Actor): Promise<Drawn | undefined> {
  const at = await lastHeard(expanded(tile.ask), input.env);
  if (at === null || at >= input.from) return undefined;
  const { drawing, means } = await drawAsk({ ...tile, as: "number", against: undefined }, { ...input, from: at - (input.to - input.from), to: at + 1000 }, by, 1);
  const { value } = drawing.is === "number" ? drawing : { value: null };
  return { drawing: { is: "wrong", says: noLonger(at, value === null ? undefined : figureOf(value, means)) }, means: {}, mono: false };
}

async function drawSql({ sql, as, unit, tone, format }: SqlTile, input: ScopeInput, by: Actor): Promise<Drawn> {
  const means: Meaning = format === "ms" ? { kind: "duration" } : format === "percent" ? { kind: "number", unit: "%" } : unit ? { kind: "reading", unit } : { kind: "number" };
  if (!sql.trim()) return { drawing: { is: "nothing", because: "nothing matched" }, means, mono: false };
  const { rows, columns } = await runWidget({ env: input.env, from: input.from, to: input.to, sql }, by);
  return { drawing: ofRows(rows as Record<string, Cell>[], columns.map(({ name }) => name), as, [input.from, input.to], tone === "error"), means, mono: rows.some((row) => Object.values(row).some((value) => typeof value === "string" && /^[A-Z]+ \/|^\//.test(value))) };
}

// ── Questions ────────────────────────────────────────────────────────────────────────────────────────────────────────

async function boundsFor(ask: AskJson, input: ScopeInput, by: Actor): Promise<Bounds> {
  // The metrics received are looked up only for a question about one of them.
  if (halvesOf(ask).some(({ from }) => from.startsWith("metric:"))) return (await looking(input, by)).bounds;
  const project = projectHere() ?? DEFAULT_PROJECT;
  const bounds = boundsOf(project, input, by);
  return { ...bounds, vocabulary: await withShipped(project, bounds.vocabulary) };
}

/** Failures are there on a good day too. They are trouble when the end of the period has far more of them than the rest. */
export function hasRisen(values: readonly (number | null)[], few = 3): boolean {
  const known = values.map((value) => value ?? 0);
  if (known.length < 6) return false;
  const end = Math.max(2, Math.ceil(known.length / 12));
  const last = known.slice(-end);
  const rest = known.slice(0, -end).toSorted((a, b) => a - b);
  const sum = last.reduce((all, value) => all + value, 0);
  return sum >= few && sum / end > 2 * (rest[Math.floor(rest.length * 0.75)] ?? 0);
}

async function drawAsk({ ask: { over: chosen, ...named }, as, against }: AskTile, input: ScopeInput, by: Actor, points?: number): Promise<Drawn> {
  const asked = expanded(named);
  // A metric that nobody defined is known by what receives it, its unit too.
  const ask = /^(?:gauge|counter|histogram):/.test(asked.from) && !Object.hasOwn(boundsOf(projectHere() ?? DEFAULT_PROJECT, input, by).vocabulary.signals, asked.from) ? inKeys(asked) : asked;
  const [bounds] = await Promise.all([boundsFor(ask, input, by), loadNames(ask.by)]);
  // A reading that stopped coming is not a mistake in the question.
  const names = halvesOf(ask).map(({ from }) => from);
  if (names.some((from) => from.startsWith("metric:") && !Object.hasOwn(bounds.vocabulary.signals, from))) return { drawing: { is: "nothing", because: "silent" }, means: {}, mono: false };
  // Nor is an event that the definitions named once and do not any more.
  if (!names.every((from) => isKnown(bounds.vocabulary, from))) return { drawing: { is: "nothing", because: "gone" }, means: {}, mono: false };
  const fields = ask.by ?? [];
  // How many different ones is only known of a step that was asked: bars that are never joined, on the smallest tile.
  const isApart = typeof ask.measure === "object" && "uniq" in ask.measure;
  const over = (chosen && !points ? chosen : duration(stepOf(input, points ?? (as === "bars" && isApart ? APART_POINTS : as === "number" || ((as === "lines" || as === "area") && fields.length > 0) ? SPLIT_POINTS : POINTS)))) as NonNullable<AskJson["over"]>;
  const told: Omit<Drawn, "drawing"> = { means: meaningIn(bounds.vocabulary, ask), mono: fields.some((name) => /^(route|text|host|url|id|path)$|\.(id|path|route)$/.test(name)) };
  const adds = addsUp(ask);
  const counted = ask.measure === "count" && !ask.dividedBy;
  if (fields.length) told.by = partsOf(bounds.vocabulary, ask.from).find((part) => part.fields.join() === fields.join())?.label ?? fields.map(fieldSaid).join(", ");

  if (as === "number") {
    const back = against ? BACK[against] : Math.max(DAY, Math.ceil((input.to - input.from) / DAY) * DAY);
    const alone = { ...ask, by: undefined };
    const [now, was, trend] = await Promise.all([answer(alone, bounds), points ? undefined : wasListening(input, back).then((listening) => (listening ? answer(alone, earlier(bounds, back)) : undefined)), answer({ ...alone, over }, bounds)]);
    if (now.state !== "measured") return { ...told, drawing: absent(now) };
    if (now.data.shape !== "one") return { ...told, drawing: { is: "nothing", because: "nothing matched" } };
    const line = trend.state === "measured" && trend.data.shape === "time" ? trend.data.series[0]!.points : [];
    const step = trend.state === "measured" && trend.data.shape === "time" ? trend.data.step : HOUR;
    // A step that is not whole, at either end, would look like a fall.
    const full = line.filter(({ at }) => at >= input.from && at + step <= input.to);
    const values = full.map(({ value }) => value);
    const before = was?.state === "measured" && was.data.shape === "one" ? was.data : null;
    const many = !counted || Math.max(now.data.value, before?.value ?? 0) >= FEW;
    const change = !before || !many || before.value < 0 || (before.of === 0 && !adds) ? null : before.value === 0 ? (now.data.value === 0 ? 0 : adds ? "new" as const : null) : now.data.value / before.value - 1;
    return { ...told, drawing: { is: "number", value: now.data.value, change, start: full[0]?.at ?? input.from, step, values, bad: aboutFailures(ask) && hasRisen(values, counted ? 3 : 0.5) } };
  }

  if (as === "spread") return { ...told, drawing: await spreadOf(ask, over, bounds) };

  if (as === "top" || as === "table") {
    const top = ask.top ?? (as === "top" ? 7 : 20);
    const [groups, all] = await Promise.all([
      answer({ ...ask, top }, bounds),
      as === "table" && adds ? answer({ ...ask, by: undefined, top: undefined }, bounds) : undefined,
    ]);
    if (groups.state !== "measured") return { ...told, drawing: absent(groups) };
    if (groups.data.shape !== "groups") return { ...told, drawing: { is: "nothing", because: "nothing matched" } };
    const whole = all?.state === "measured" && all.data.shape === "one" ? all.data.value : 0;
    const rows = toldApart(groups.data.groups.map(({ by: labels, value }): ListRow => {
      const name = nameOf(Object.values(labels));
      return { id: name, label: saidOf(labels) || without(told.by!), value, bad: isBadPart(fields, Object.values(labels)) && Boolean(value), ...(whole > 0 && value !== null && { share: value / whole }) };
    }));
    return { ...told, drawing: rows.length ? { is: "list", rows, more: groups.data.more } : { is: "nothing", because: "nothing matched" } };
  }

  // In bars, the parts stand on each other: the first series is all of them.
  const stacked = (as === "bars" || as === "area") && fields.length > 0 && adds;
  const top = Math.min(8, ask.top ?? LINES);
  const [drawn, all, level, past] = await Promise.all([
    answer({ ...ask, over, ...(fields.length && { top }) }, bounds),
    stacked ? answer({ ...ask, by: undefined, top: undefined, over }, bounds) : undefined,
    adds ? undefined : answer({ ...ask, ...(fields.length && { top }) }, bounds),
    against && !fields.length && !points ? answer({ ...ask, over }, earlier(bounds, BACK[against])) : undefined,
  ]);
  if (drawn.state !== "measured") return { ...told, drawing: absent(drawn) };
  if (drawn.data.shape !== "time" || !drawn.data.series.length) return { ...told, drawing: { is: "nothing", because: "nothing matched" } };
  const failing = !fields.length && aboutFailures(ask);
  const isGrowing = !adds && as === "bars" && grows(ask);
  const levels = new Map(level?.state !== "measured" ? [] : level.data.shape === "groups" ? level.data.groups.map(({ by: labels, value }) => [nameOf(Object.values(labels)), value]) : level.data.shape === "one" ? [["", level.data.value]] : []);
  const found = toldApart(drawn.data.series.map(({ by: labels, points: line }): Line => {
    const name = nameOf(Object.values(labels));
    // What is counted keeps its last bar, said to be incomplete. A time or a share would only seem to fall.
    const values = adds || isGrowing ? line.map(({ value }) => value) : overOf(line);
    return { id: name || "all", label: fields.length ? saidOf(labels) || without(told.by!) : "", values, bad: failing ? hasRisen(values, counted ? 3 : 0.5) : isBadPart(fields, Object.values(labels)) && values.some(Boolean), ...(levels.has(name) && { whole: levels.get(name) ?? null }) };
  }));
  const start = drawn.data.series[0]!.points[0]!.at;
  const lines = fields.join() === "release" ? newestFirst(input.env, found, { start, step: drawn.data.step }) : found;
  const whole = all?.state === "measured" && all.data.shape === "time" ? all.data.series[0]!.points.map(({ value }) => value) : null;
  const before = past?.state === "measured" && past.data.shape === "time" ? past.data.series[0]!.points.map(({ value }) => value) : undefined;
  return { ...told, drawing: { is: "lines", ...(before && { before }), start, step: drawn.data.step, adds, ...(readByHighest(ask) && { highest: true as const }), ...(isGrowing && { grows: true as const }), whole: whole !== null, lines: whole ? [{ id: "\0all", label: "All", values: whole, bad: false }, ...lines] : lines, more: drawn.data.more } };
}

/** Whether anything arrived when the same period began before. An app connected in the middle of it has nothing to be compared with. */
async function wasListening({ env, from, to }: ScopeInput, back: number): Promise<boolean> {
  const scope = scopeOf({ env, from: from - back, to: from - back + (to - from) / 6 });
  return (await query(`SELECT 1 AS any FROM logs WHERE ${where(scope)} LIMIT 1`, { params: scopeParams(scope) })).length > 0;
}
const earlier = (bounds: Bounds, back: number): Bounds => ({ ...bounds, time: { ...bounds.time, from: bounds.time.from - back, to: bounds.time.to - back } });
const absent = (told: Exclude<Awaited<ReturnType<typeof answer>>, { state: "measured" }>): Drawing => (told.state === "failed" ? { is: "wrong", says: told.problem.says } : { is: "nothing", because: told.because });

// ── Spread ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const LEVELS = 8;
/** Limits that double, so that the usual values are in the middle and the slow ones have room above. */
export function limitsFor(usual: number, slow: number): number[] {
  const top = Math.ceil(Math.log2(Math.max(slow, usual * 2, 1e-6) * 1.4));
  const nice = (power: number) => { const value = 2 ** power; return value >= 8 ? Number((value * (1000 / 1024) ** Math.floor(power / 10)).toPrecision(3)) : value; };
  return Array.from({ length: LEVELS - 1 }, (_, i) => nice(top - (LEVELS - 2) + i));
}
/** How many of each size, moment by moment. One count for each level, through the same questions as everything else. */
async function spreadOf(ask: AskJson, over: NonNullable<AskJson["over"]>, bounds: Bounds): Promise<Drawing> {
  if (otherOf(ask)) return { is: "wrong", says: "Only a time or an amount has a spread." };
  const [how, field] = typeof ask.measure === "string" ? ["count", ""] : (Object.entries(ask.measure)[0] as [string, string]);
  if (!/^(p50|p95|p99|avg|max|min)$/.test(how)) return { is: "wrong", says: "Only a time or an amount has a spread." };
  const whole = { from: ask.from, where: ask.where } satisfies Omit<AskJson, "measure">;
  const [usual, slow, slowest] = await Promise.all((["p50", "p95", "p99"] as const).map((each) => answer({ ...whole, measure: { [each]: field } } as AskJson, bounds)));
  for (const one of [usual, slow, slowest]) if (one!.state !== "measured") return absent(one!);
  const valueOf = (one: typeof usual) => (one?.state === "measured" && one.data.shape === "one" ? one.data.value : 0);
  const limits = limitsFor(valueOf(usual), valueOf(slowest));
  const told = await Promise.all(Array.from({ length: LEVELS }, (_, i) => answer({ ...whole, where: [...(ask.where ?? []), { [field]: { ...(i > 0 && { atLeast: limits[i - 1]! }), ...(i < LEVELS - 1 && { below: limits[i]! }) } }], measure: "count", over }, bounds)));
  const lines = told.map((one) => (one.state === "measured" && one.data.shape === "time" ? one.data.series[0]!.points : []));
  const longest = lines.toSorted((a, b) => b.length - a.length)[0]!;
  const first = told.find((one) => one.state === "measured" && one.data.shape === "time");
  if (!longest.length || first?.state !== "measured" || first.data.shape !== "time") return { is: "nothing", because: "nothing matched" };
  return { is: "spread", start: longest[0]!.at, step: first.data.step, limits, moments: longest.map((_, i) => lines.map((line) => line[i]?.value ?? 0)), usual: valueOf(usual), slow: valueOf(slow) };
}

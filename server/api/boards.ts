import type { BlockJson, PeriodJson } from "../../sdk/json/index.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { can } from "../access/can.ts";
import { addsUp } from "../answers/adds-up.ts";
import { aboutFailures } from "../answers/failing.ts";
import { type Drawn, draw, hasRisen, type Meaning } from "../boards/draw.ts";
import { type Board as Sheets, boardOfBlocks, boardOfPage, NOTHING, type Tile, tilesOf } from "../boards/board.ts";
import { spoken } from "../boards/table.ts";
import { withShipped } from "../definitions/shipped.ts";
import { definitionsOf } from "../definitions/store.ts";
import { registry } from "../extensions/index.ts";
import { dashboard, dashboards } from "./dashboards.ts";
import { draftOf, hasDraft, unsaved } from "./drafts.ts";
import { type Actor, HttpError, type ScopeInput } from "./http.ts";
import { projectHere } from "./place.ts";

const here = () => projectHere() ?? DEFAULT_PROJECT;
const [MINUTE, HOUR] = [60_000, 3_600_000];
const LONG: Record<PeriodJson, number> = { "15m": 15 * MINUTE, "1h": HOUR, "6h": 6 * HOUR, "24h": 24 * HOUR, "7d": 168 * HOUR, "30d": 720 * HOUR };

/** One line of the list. `made`: on screen, in the project's code, or with Vigie. */
export type Listed = { id: string; title: string; made: "screen" | "code" | "vigie" | /** Nobody saved it yet: only its author sees it. */ "draft"; by: string | null; to: string; charts: string[]; /** The chart it is known by, before any figure. */ main: Tile | null; /** The period its author chose, when there is one. */ period?: PeriodJson; /** When someone last changed it, for one made on screen. */ saved?: number };
type Board = Omit<Listed, "main" | "made"> & { made: Exclude<Listed["made"], "draft"> } & Sheets;

export { boards as everyBoard };
async function boards(): Promise<Board[]> {
  const project = here();
  const { manifest: own } = definitionsOf(project);
  const all = await withShipped(project, own);
  const nameOf = (from: string) => all.signals[from]?.title ?? spoken(from.replace(/^(metric|probe):/, "").replace(/\./g, " "));
  const listed = (of: Pick<Board, "id" | "title" | "made" | "sheet" | "tiles" | "period" | "saved"> & { by?: string; at?: string }): Board => ({ ...of, by: of.by ?? null, to: `/dashboards/${of.at ?? ""}${encodeURIComponent(of.id)}`, charts: tilesOf(of).map(({ title }) => title).filter(Boolean) });
  const defined = Object.entries(all.dashboards).map(([id, { title = spoken(id), show, period }]) => listed({ id, title, period, made: Object.hasOwn(own.dashboards, id) ? "code" : "vigie", ...boardOfBlocks(show as readonly BlockJson[], nameOf) }));
  const taken = new Set(defined.map(({ id }) => id));
  const kept = dashboards().filter(({ id }) => !taken.has(id)).map(({ id, title, source, sheet, tiles, period, by, saved }) => listed({ id, title, sheet, tiles, period, by, saved, made: source === "app" ? "screen" : "code" }));
  const pages = registry.pages.map(({ id, title, layout }) => listed({ id, title, at: "pages/", made: "code", ...boardOfPage(layout) }));
  const order = { screen: 0, code: 1, vigie: 2 };
  return [...kept, ...defined, ...pages].toSorted((a, b) => order[a.made] - order[b.made] || a.title.localeCompare(b.title));
}

export async function boardList(by: Actor): Promise<Listed[]> {
  const begun = canEdit(by) ? unsaved(by).map(({ id, title, board: { sheet, tiles } }): Listed => ({ id, title, made: "draft", by: null, to: `/dashboards/${encodeURIComponent(id)}`, charts: tilesOf({ sheet, tiles }).map((tile) => tile.title), main: mainOf(tilesOf({ sheet, tiles })) })) : [];
  return [...begun, ...(await boards()).map(({ sheet, tiles, period, ...listed }) => ({ ...listed, main: mainOf(tilesOf({ sheet, tiles })), ...(period && { period: shortOf(period) }) }))];
}

/** The drawing a dashboard is known by: its first chart, or else its first table, or the curve of its first figure. */
const mainOf = (tiles: readonly Tile[]) => tiles.find(({ as }) => as !== "number" && as !== "table") ?? tiles.find((tile) => tile.as === "table" && !isWords(tile)) ?? tiles.find(({ as }) => as === "number") ?? null;
/** What a page written in code says in words: nothing is asked for it. */
const isWords = (tile: Tile) => "sql" in tile && !tile.sql;
/** A list of dashboards must not read a month of each. */
const shortOf = (period: PeriodJson): PeriodJson => (LONG[period] > LONG["7d"] ? "7d" : period);

const canEdit = (by: Actor) => can(by.access, "dashboards:write", { project: here() });

/** One made on screen, or in V1's code. Those of the definitions are drawn by their own page. */
export function board(id: string, by: Actor) {
  const begun = dashboards().some((one) => one.id === id) ? null : draftOf(id, by);
  if (begun) return { id, title: (JSON.parse(begun.doc) as { title: string }).title, file: "", board: JSON.stringify(NOTHING), phone: null, period: null, by: by.name, version: 0, mine: canEdit(by), draft: true };
  const { title, source, file, sheet, tiles, period, phone, version, by: owner } = dashboard(id);
  const mine = source === "app" && canEdit(by);
  return { id, title, file, board: JSON.stringify({ sheet, tiles } satisfies Sheets), phone: phone ?? null, period: period ?? null, by: owner ?? null, version: version ?? 0, mine, draft: mine && hasDraft(id, by) };
}

/** What one chart draws, for this person and this period. */
export const boardTile = async ({ tile, ...scope }: { tile: Tile; env: string; from: number; to: number }, by: Actor): Promise<Drawn> => draw(tile, scope, by);

// ── At a glance ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A dashboard in the list: its first two figures, and the chart it is known by. */
export type Glance = { figures: { title: string; value: number | null; means: Meaning; bad: boolean }[]; main: Glimpse | null };
export type Glimpse =
  /** `failing`: it counts failures. `parts`: how many of each moment went wrong. `counts`: each moment is so many, and not a level. */
  | { is: "curve"; as: Tile["as"]; start: number; step: number; values: (number | null)[]; parts?: number[]; counts: boolean; failing: boolean; bad: boolean; means: Meaning }
  /** How many of each size in each moment, the small ones first, and from which size on are the slowest 5%. */
  | { is: "sizes"; start: number; step: number; moments: number[][]; slow: number }
  | { is: "list"; rows: { label: string; value: number | null }[]; means: Meaning };
const POINTS = 48;
const kept = new Map<string, { until: number; glance: Promise<Glance> }>();

/** What a dashboard says now. Asked once in five minutes for everyone who sees the same, and more often for a short period. */
export async function boardGlance({ id, env, from, to }: { id: string } & ScopeInput, by: Actor): Promise<Glance> {
  const found = (await boards()).find((each) => each.to === id);
  if (!found) throw new HttpError(404, "This dashboard does not exist.");
  const span = found.period ? LONG[shortOf(found.period)] : to - from;
  const now = Date.now();
  const isNow = found.period !== undefined || now - to < HOUR / 60;
  const people = can(by.access, "personal-data:read", { project: here(), environment: env });
  const key = JSON.stringify([here(), env, people, id, found.sheet, found.tiles, Math.round(span / MINUTE), isNow ? 0 : to]);
  const last = kept.get(key);
  if (last && last.until > now) return last.glance;
  for (const [name, { until }] of kept) if (until <= now) kept.delete(name);
  const end = isNow ? now : to;
  const glance = glanceOf(tilesOf(found), { env, from: end - span, to: end }, by);
  kept.set(key, { until: now + Math.min(5 * MINUTE, span / 12), glance });
  glance.catch(() => kept.delete(key));
  return glance;
}

/** "p95" for what 5% go over: in a list it is short, on its page it has the name its author gave it. */
const shareOf = (tile: Tile) => ("ask" in tile && typeof tile.ask.measure === "object" ? Object.keys(tile.ask.measure).find((how) => /^p\d\d$/.test(how)) : undefined);
async function glanceOf(tiles: readonly Tile[], scope: { env: string; from: number; to: number }, by: Actor): Promise<Glance> {
  const main = mainOf(tiles);
  const numbers = tiles.filter(({ as }) => as === "number").slice(0, 2);
  const [drawn, ...counted] = await Promise.all([main && main.as !== "number" ? drawnIn(main, scope, by) : null, ...numbers.map((tile) => drawnIn(tile, scope, by))]);
  const figures = numbers.flatMap(({ title }, i) => { const { drawing, means } = counted[i]!; return drawing.is === "number" ? [{ title: shareOf(numbers[i]!) ?? title, value: drawing.value, means, bad: isWorse(numbers[i]!, drawing.bad) }] : []; });
  const shown = drawn ?? counted[0];
  return { figures: figures.length || !main || !drawn ? figures : await figuresIn(main, drawn, scope, by), main: main && shown ? glimpseOf(main, shown, scope) : null };
}
/** Its parts are one line here: a drawing this small has no room to name them. Those of what adds up stay, for which of them went wrong. */
const whole = (tile: Tile): Tile => (tile.as === "top" || tile.as === "table" ? { ...tile, as: "top" } : "ask" in tile && tile.ask.by?.length && !addsUp(tile.ask) ? { ...tile, ask: { ...tile.ask, by: undefined, top: undefined } } : tile);
const drawnIn = (tile: Tile, scope: { env: string; from: number; to: number }, by: Actor): Promise<Drawn> =>
  "sql" in tile && !tile.sql ? Promise.resolve(NONE) : draw(whole(tile), scope, by, POINTS).catch((error: unknown) => { if (error instanceof HttpError) return NONE; throw error; });
const NONE: Drawn = { drawing: { is: "nothing", because: "nothing matched" }, means: {}, mono: false };

const sumOf = (values: readonly (number | null)[]) => values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
/** Red is for what got worse. A figure in SQL has no past: two errors in a day are a fact, not trouble. */
const isWorse = (tile: Tile, bad: boolean) => "ask" in tile && bad;

/** Of a dashboard that has no figure: those its main chart says at the end of its header. */
async function figuresIn(main: Tile, { drawing, means }: Drawn, scope: { env: string; from: number; to: number }, by: Actor): Promise<Glance["figures"]> {
  const { title } = main;
  if (drawing.is === "spread") return [{ title: "median", value: drawing.usual, means, bad: false }, { title: "p95", value: drawing.slow, means, bad: false }];
  if (drawing.is !== "lines") return [];
  // What does not add up is asked for the whole period: a mean of its points would be another figure than the one on its page.
  if ("ask" in main && !drawing.adds && drawing.lines.every(({ whole: level }) => level == null)) {
    const { drawing: over, means: meant } = await drawnIn({ ...main, as: "number", ask: { ...main.ask, by: undefined, top: undefined } }, scope, by);
    return over.is === "number" ? [{ title: shareOf(main) ?? title, value: over.value, means: meant, bad: isWorse(main, over.bad) }] : [];
  }
  // In SQL there is no asking again: how it stands now.
  if ("sql" in main && !drawing.adds) return scope.to < Date.now() - HOUR / 60 ? [] : drawing.lines.slice(0, 2).map(({ label, values }) => ({ title: `${label} now`, value: values.findLast((value) => value !== null) ?? null, means, bad: false }));
  return drawing.lines.slice(0, 2).flatMap(({ label, values, bad, whole: level }, i, [all]) => {
    const value = level ?? (drawing.adds ? sumOf(values) : null);
    return value === null || (i > 0 && drawing.adds && value === sumOf(all!.values)) ? [] : [{ title: label && label !== "All" ? label : title.replace(/ (?:by \S+|over time)$/, ""), value, means, bad: bad && hasRisen(values) }];
  });
}

function glimpseOf(main: Tile, { drawing, means }: Drawn, { from, to }: { from: number; to: number }): Glimpse | null {
  const curve = { is: "curve" as const, as: main.as, means, failing: "ask" in main && aboutFailures(main.ask) };
  switch (drawing.is) {
    case "lines": {
      const { lines, adds, start, step } = drawing;
      const [line] = lines;
      if (!line) return null;
      // The step that is still running would look like a fall.
      const full = line.values.flatMap((_, i) => (!adds || (start + i * step >= from && start + (i + 1) * step <= to) ? [i] : []));
      const wrong = adds ? lines.filter(({ bad }) => bad) : [];
      const all = drawing.whole || lines.length === 1 ? line.values : adds ? line.values.map((_, i) => sumOf(lines.map(({ values }) => values[i] ?? null))) : line.values;
      const [values, by] = thinned(adds ? full.map((i) => all[i]!) : held(all), adds);
      return { ...curve, start: start + (full[0] ?? 0) * step, step: step * by, values, counts: adds, bad: line.bad && hasRisen(line.values), ...(wrong.length > 0 && wrong.length < lines.length && { parts: thinned(full.map((i) => sumOf(wrong.map((one) => one.values[i] ?? null))), true)[0].map((n) => n ?? 0) }) };
    }
    case "number": {
      const counts = "ask" in main ? addsUp(main.ask) : true;
      const [values, by] = thinned(drawing.values, counts);
      return values.length ? { ...curve, start: drawing.start, step: drawing.step * by, values, counts, bad: isWorse(main, drawing.bad) } : null;
    }
    case "spread": {
      const slow = drawing.limits.findIndex((limit) => limit > drawing.slow);
      return { is: "sizes", start: drawing.start, step: drawing.step, moments: drawing.moments, slow: slow < 0 ? drawing.limits.length : slow };
    }
    case "list": return { is: "list", rows: drawing.rows.slice(0, 7).map(({ label, value }) => ({ label, value })), means };
    default: return null;
  }
}
/** A level stands until it is measured again: a drawing this small has no room to say when nobody looked. */
export function held(values: readonly (number | null)[]): (number | null)[] {
  let last = values.find((value) => value !== null) ?? null;
  return values.map((value) => (last = value ?? last));
}
/** Never more marks than a small drawing has room for, and how many of them are one now. */
function thinned(values: readonly (number | null)[], adds: boolean): [values: (number | null)[], by: number] {
  const by = Math.ceil(values.length / (POINTS * 1.5)) || 1;
  if (by === 1) return [[...values], 1];
  return [Array.from({ length: Math.ceil(values.length / by) }, (_, i) => {
    const part = values.slice(i * by, (i + 1) * by).filter((value) => value !== null);
    return part.length ? sumOf(part) / (adds ? 1 : part.length) : null;
  }), by];
}

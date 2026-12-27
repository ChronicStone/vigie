import type { BlockJson, PeriodJson } from "../../sdk/json/index.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { can } from "../access/can.ts";
import { type Drawn, draw, hasRisen } from "../boards/draw.ts";
import { type Board as Sheets, boardOfBlocks, boardOfPage, type Look, NOTHING, type Tile, tilesOf } from "../boards/board.ts";
import { draw as placed, leaves } from "../boards/sheet.ts";
import { spoken } from "../boards/table.ts";
import { withShipped } from "../definitions/shipped.ts";
import { definitionsOf } from "../definitions/store.ts";
import { registry } from "../extensions/index.ts";
import { dashboard, dashboards } from "./dashboards.ts";
import { draftOf, hasDraft, unsaved } from "./drafts.ts";
import { type Actor, HttpError } from "./http.ts";
import { projectHere } from "./place.ts";

const here = () => projectHere() ?? DEFAULT_PROJECT;
const [MINUTE, HOUR] = [60_000, 3_600_000];
const LONG: Record<PeriodJson, number> = { "15m": 15 * MINUTE, "1h": HOUR, "6h": 6 * HOUR, "24h": 24 * HOUR, "7d": 168 * HOUR, "30d": 720 * HOUR };

/** One line of the list. `made`: on screen, in the project's code, or with Vigie. */
export type Listed = { id: string; title: string; made: "screen" | "code" | "vigie" | /** Nobody saved it yet: only its author sees it. */ "draft"; by: string | null; to: string; charts: string[]; /** Its places, known before any figure. */ bands: { height: number; tiles: Place[] }[] };
/** In parts of its band, from 0 to 1. */
export type Place = { id: string; as: Look; x: number; y: number; w: number; h: number };
type Board = Omit<Listed, "bands" | "made"> & { made: Exclude<Listed["made"], "draft"> } & Sheets & { period?: PeriodJson };

export { boards as everyBoard };
async function boards(): Promise<Board[]> {
  const project = here();
  const { manifest: own } = definitionsOf(project);
  const all = await withShipped(project, own);
  const nameOf = (from: string) => all.signals[from]?.title ?? spoken(from.replace(/^(metric|probe):/, "").replace(/\./g, " "));
  const listed = (of: Pick<Board, "id" | "title" | "made" | "sheet" | "tiles" | "period"> & { by?: string; at?: string }): Board => ({ ...of, by: of.by ?? null, to: `/dashboards/${of.at ?? ""}${encodeURIComponent(of.id)}`, charts: tilesOf(of).map(({ title }) => title).filter(Boolean) });
  const defined = Object.entries(all.dashboards).map(([id, { title = spoken(id), show, period }]) => listed({ id, title, period, made: Object.hasOwn(own.dashboards, id) ? "code" : "vigie", ...boardOfBlocks(show as readonly BlockJson[], nameOf) }));
  const taken = new Set(defined.map(({ id }) => id));
  const kept = dashboards().filter(({ id }) => !taken.has(id)).map(({ id, title, source, sheet, tiles, period, by }) => listed({ id, title, sheet, tiles, period, by, made: source === "app" ? "screen" : "code" }));
  const pages = registry.pages.map(({ id, title, layout }) => listed({ id, title, at: "pages/", made: "code", ...boardOfPage(layout) }));
  const order = { screen: 0, code: 1, vigie: 2 };
  return [...kept, ...defined, ...pages].toSorted((a, b) => order[a.made] - order[b.made] || a.title.localeCompare(b.title));
}

export async function boardList(by: Actor): Promise<Listed[]> {
  const begun = canEdit(by) ? unsaved(by).map(({ id, title, board: { sheet, tiles } }): Listed => ({ id, title, made: "draft", by: null, to: `/dashboards/${encodeURIComponent(id)}`, charts: tilesOf({ sheet, tiles }).map((tile) => tile.title), bands: placesOf({ sheet, tiles }) })) : [];
  return [...begun, ...(await boards()).map(({ sheet, tiles, period: _, ...listed }) => ({ ...listed, bands: placesOf({ sheet, tiles }) }))];
}

/** A small picture shows the top of a dashboard. */
const [TOP, WIDE] = [5, 1200];
const placesOf = ({ sheet, tiles }: Sheets): Listed["bands"] =>
  sheet.slice(0, TOP).map((band) => {
    const { rects } = placed([band], WIDE);
    return { height: band.h, tiles: leaves(band.node).flatMap((id) => { const [tile, box] = [tiles[id], rects.get(id)!]; return tile ? [{ id, as: tile.as, x: box.x / WIDE, y: box.y / band.h, w: box.w / WIDE, h: box.h / band.h }] : []; }) };
  });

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

// ── Small pictures ───────────────────────────────────────────────────────────────────────────────────────────────────

export type SmallTile = Place & { bad: boolean; lines: { values: (number | null)[]; bad: boolean }[]; /** Of a spread: how many of each size, moment by moment. */ moments?: number[][]; /** It has nothing to draw. */ none?: true };
export type Picture = { bands: { height: number; tiles: SmallTile[] }[] };
const POINTS = 48;
const KEPT = 5 * MINUTE;
const kept = new Map<string, { until: number; picture: Promise<Picture> }>();

/** What a dashboard looks like now, small. Asked once in five minutes for everyone who sees the same. */
export async function boardPicture({ id, env }: { id: string; env: string }, by: Actor): Promise<Picture> {
  const found = (await boards()).find((each) => each.to === id);
  if (!found) throw new HttpError(404, "This dashboard does not exist.");
  const people = can(by.access, "personal-data:read", { project: here(), environment: env });
  const key = JSON.stringify([here(), env, people, id, found.sheet, found.tiles]);
  const now = Date.now();
  const last = kept.get(key);
  if (last && last.until > now) return last.picture;
  for (const [name, { until }] of kept) if (until <= now) kept.delete(name);
  const picture = pictureOf(found, env, by);
  kept.set(key, { until: now + KEPT, picture });
  picture.catch(() => kept.delete(key));
  return picture;
}

async function pictureOf(board: Board, env: string, by: Actor): Promise<Picture> {
  const to = Date.now();
  const from = to - Math.min(LONG[board.period ?? "24h"], LONG["7d"]);
  const bands: Picture["bands"] = [];
  // One band at a time: a list of dashboards must not ask everything at once.
  for (const { height, tiles } of placesOf(board)) bands.push({ height, tiles: await Promise.all(tiles.map((at) => smallOf(board.tiles[at.id]!, at, { env, from, to }, by))) });
  return { bands };
}

async function smallOf(tile: Tile, at: Place, scope: { env: string; from: number; to: number }, by: Actor): Promise<SmallTile> {
  const empty = { ...at, bad: false, lines: [] };
  if ("sql" in tile && !tile.sql) return { ...empty, none: true };
  const { drawing } = await draw(tile, scope, by, POINTS).catch((error: unknown): Drawn => { if (error instanceof HttpError) return { drawing: { is: "nothing", because: "nothing matched" }, means: {}, mono: false }; throw error; });
  switch (drawing.is) {
    case "lines": {
      const { lines, adds, start, step } = drawing;
      // The step that is still running would look like a fall.
      const isWhole = (_: unknown, i: number) => start + i * step >= scope.from && start + (i + 1) * step <= scope.to;
      const full = (values: (number | null)[]) => (!adds ? held(values) : tile.as !== "bars" ? values.filter(isWhole) : values);
      return { ...empty, bad: lines.some(({ bad, values }) => bad && hasRisen(values)), lines: lines.slice(0, 5).map(({ values, bad }) => ({ values: thinned(full(values), adds), bad })) };
    }
    case "number": return { ...empty, ...(!drawing.value && !drawing.values.length && { none: true as const }), bad: drawing.bad, lines: [{ values: thinned(drawing.values, true), bad: drawing.bad }] };
    case "list": return { ...empty, lines: [{ values: drawing.rows.slice(0, 6).map(({ value }) => value), bad: false }] };
    case "spread": return { ...empty, moments: drawing.moments };
    // The rows of a table are words: its picture says only that there are some.
    case "rows": return drawing.rows.length ? empty : { ...empty, none: true };
    default: return { ...empty, none: true };
  }
}
/** A level stands until it is measured again: a picture this small has no room to say when nobody looked. */
export function held(values: readonly (number | null)[]): (number | null)[] {
  let last = values.find((value) => value !== null) ?? null;
  return values.map((value) => (last = value ?? last));
}
/** Never more marks than a small picture has room for. */
function thinned(values: readonly (number | null)[], adds: boolean): (number | null)[] {
  if (values.length <= POINTS * 1.5) return [...values];
  return Array.from({ length: POINTS }, (_, i) => {
    const part = values.slice(Math.floor((i * values.length) / POINTS), Math.floor(((i + 1) * values.length) / POINTS)).filter((value) => value !== null);
    return part.length ? part.reduce((sum, value) => sum + value, 0) / (adds ? 1 : part.length) : null;
  });
}

import type { AskJson, BlockJson, PanelJson, PeriodJson } from "../../sdk/json/index.ts";
import type { Block, Widget } from "../../sdk/v1.ts";
import { HIGH, order, remove, type Sheet, tidy } from "./sheet.ts";

/** The shape of a dashboard. The page that edits one reads this file too: nothing here asks the server for anything. */

/** How a chart is drawn. In a small room each of them says its figure first, so "number" is a chart of which only the figure counts. */
export type Look = "lines" | "bars" | "area" | "number" | "top" | "spread" | "table";
export const LOOKS = ["lines", "bars", "area", "number", "top", "spread", "table"] as const satisfies readonly Look[];
type Named = { id: string; title: string; as: Look };
/** A question. `over` is only there when its author chose the length of a step. */
export type AskTile = Named & { ask: AskJson; /** A line that it should not cross. */ limit?: number; /** The same hours of another day behind it. */ against?: "day" | "week" };
/** Written by hand. */
export type SqlTile = Named & { sql: string } & Pick<Widget, "unit" | "tone" | "format">;
export type Tile = AskTile | SqlTile;
/** Where each chart is, and what it asks. */
export type Board = { sheet: Sheet; tiles: Record<string, Tile> };
/** What is kept of a dashboard made on screen. */
export type Definition = Board & { /** What it opens on. */ period?: PeriodJson; /** Who made it. */ by?: string; /** The order on a phone, when it is not that of the sheet. */ phone?: string[] };

/** A panel of the SDK that holds one question and nothing of the code around it. */
export type KeptPanel = Pick<PanelJson, "as" | "span" | "title"> & { ask: AskJson };

export const NOTHING: Board = { sheet: [], tiles: {} };
export const newId = () => crypto.randomUUID().slice(0, 8);
/** Its charts, as one reads. */
export const tilesOf = ({ sheet, tiles }: Board) => order(sheet).flatMap((id) => (tiles[id] ? [tiles[id]] : []));
/** The chart that an address names. A link kept from before counts the widgets, `w0`: where none has that id, it is their place as one reads. */
export function chartAt(board: Board, said: string | number): string | undefined {
  const id = String(said);
  if (Object.hasOwn(board.tiles, id)) return id;
  const nth = /^w(\d+)$/.exec(id)?.[1];
  // Its widgets were numbered: this one was removed, and its neighbour is not it.
  if (nth === undefined || Object.keys(board.tiles).some((one) => /^w\d+$/.test(one))) return undefined;
  return tilesOf(board)[Number(nth)]?.id;
}
export const isFigure = (tile: Tile | undefined) => tile?.as === "number";

// ── From what was written before, and from code ──────────────────────────────────────────────────────────────────────

const OF_WIDGET: Record<Widget["type"], Look> = { stat: "number", series: "bars", bars: "bars", lines: "lines", sparkline: "lines", list: "top", pie: "top", table: "table", events: "table" };

export const tileOfWidget = ({ type, title, sql, span = type === "stat" ? 3 : 6, unit, tone, format }: Widget, id: string): SqlTile & InRow => ({ id, title, span, as: OF_WIDGET[type] ?? "table", sql, ...(unit && { unit }), ...(tone && { tone }), ...(format && { format }) });

const lookOf = ({ ask, as }: Pick<KeptPanel, "ask" | "as">): Look =>
  as === "number" || as === "meter" ? "number"
  : as === "heatmap" ? "spread"
  : as === "table" ? "table"
  : ask.over ? (as === "bars" || as === "area" ? as : "lines")
  : ask.by?.length ? "top"
  : "number";
export function tileOfPanel({ ask: { over, ...ask }, as, title, span }: KeptPanel, id: string, name = "Chart"): AskTile & InRow {
  const look = lookOf({ ask: { ...ask, over }, as });
  return { id, title: title ?? name, span: span ?? (look === "number" ? 3 : 6), as: look, ask: { ...ask, ...(over && over !== "auto" && { over }) } };
}
/** As `panel()` of the SDK writes it. */
export function panelOf({ ask, as, title }: AskTile, span?: number): KeptPanel {
  const over = as === "lines" || as === "bars" || as === "area" || as === "spread" ? { over: ask.over ?? "auto" } : {};
  const { over: _, ...rest } = ask;
  return { title, ...(span && { span }), ask: { ...rest, ...over }, ...(as !== "top" && { as: as === "spread" ? ("heatmap" as const) : as }) };
}

// ── What was kept in rows ────────────────────────────────────────────────────────────────────────────────────────────

const WIDTH = 12;
/** One of a row: so many twelfths of it. */
export type InRow = Tile & { span: number };
export type Row = { /** Pixels, once someone had chosen. */ height?: number; tiles: InRow[] };

/** A row is a band split once, so nothing is lost: the same charts, as wide and as high. */
export function boardOf(rows: readonly Row[]): Board {
  const full = rows.filter(({ tiles }) => tiles.length > 0);
  return {
    sheet: full.map(({ height, tiles }) => ({
      id: `row-${tiles[0]!.id}`,
      h: height ?? (tiles.every(isFigure) ? HIGH.number : HIGH.chart),
      node: tidy({ dir: "row", kids: tiles.map(({ id, span }) => ({ size: span / WIDTH, node: id })) }),
    })),
    tiles: Object.fromEntries(full.flatMap(({ tiles }) => tiles.map(({ span: _, ...tile }) => [tile.id, tile as Tile]))),
  };
}
/** One after the other, in rows that are full. Figures side by side make a row of their own. */
export function rowsOf(tiles: readonly InRow[]): Row[] {
  const rows: InRow[][] = [];
  let open: InRow[] = [];
  const close = () => { if (open.length) rows.push(open); open = []; };
  for (const tile of tiles) {
    const alone = open.length > 0 && isFigure(open[0]) !== isFigure(tile);
    const taken = open.reduce((sum, { span }) => sum + span, 0);
    if (alone || (isFigure(tile) ? open.length === 6 : taken + tile.span > WIDTH)) close();
    open.push(tile);
  }
  close();
  return rows.map((row) => ({ tiles: row }));
}
/** Charts that nobody has placed yet, each with the room it asks for. */
export const laid = (tiles: readonly InRow[]): Board => boardOf(rowsOf(tiles));

type Before = { rows?: Row[]; widgets?: Widget[]; panels?: KeptPanel[] };
/** A definition as it is kept now, or in rows, or as V1 and the first questions kept from Explore were. */
export function readDefinition(text: string): Definition {
  const { rows, widgets, panels, sheet, tiles, ...rest } = JSON.parse(text) as Partial<Definition> & Before;
  return { ...rest, ...(sheet && tiles ? { sheet, tiles } : rows ? boardOf(rows) : boardBefore({ widgets, panels })) };
}
export const boardBefore = ({ widgets = [], panels = [] }: Before): Board => laid([...widgets.map((widget, i) => tileOfWidget(widget, `w${i}`)), ...panels.map((panel, i) => tileOfPanel(panel, `p${i}`))]);

/** The charts of `added` under those of `board`. */
export const under = (board: Board, added: Board): Board => ({ sheet: [...board.sheet, ...added.sheet], tiles: { ...board.tiles, ...added.tiles } });
/** Without some of its charts. */
export const without = ({ sheet, tiles }: Board, gone: (tile: Tile) => boolean): Board => {
  const ids = Object.values(tiles).filter(gone).map(({ id }) => id);
  return { sheet: remove(sheet, ids), tiles: Object.fromEntries(Object.entries(tiles).filter(([id]) => !ids.includes(id))) };
};

const isMeasure = (panel: PanelJson): panel is KeptPanel => "measure" in panel.ask;
/** The charts of a dashboard written in code, to draw it small. What is not a chart keeps its place. */
export function boardOfBlocks(blocks: readonly BlockJson[], nameOf: (from: string) => string): Board {
  let next = 0;
  const id = () => `b${next++}`;
  const rest = (title: string, span: number): InRow => ({ id: id(), title, span, as: "table", sql: "" });
  const tiles = (block: BlockJson, span: number): InRow[] => {
    if ("row" in block) return block.row.flatMap((inner) => tiles(inner, Math.max(3, Math.floor(WIDTH / block.row.length))));
    if ("group" in block) return block.items.flatMap((inner) => tiles(inner, span));
    if ("ask" in block) return isMeasure(block) ? [{ ...tileOfPanel(block, id(), nameOf(block.ask.from)), span: block.span ?? span }] : [rest(block.title ?? "", block.span ?? span)];
    return "facts" in block || "link" in block || "action" in block || "built" in block || "rest" in block ? [] : [rest("", span)];
  };
  return laid(blocks.flatMap((block) => tiles(block, WIDTH)));
}
/** The same for a page of V1. */
export function boardOfPage(blocks: readonly Block[]): Board {
  let next = 0;
  const tiles = (block: Block, span: number): InRow[] => {
    if (block.b === "row") return block.children.flatMap((inner) => tiles(inner, Math.max(3, Math.floor(WIDTH / block.children.length))));
    if (block.b === "state") return [];
    const named = { id: `v${next++}`, title: block.title };
    if (block.b === "stat") return [{ ...named, span: 3, as: "number", sql: block.sql }];
    if (block.b === "series") return [{ ...named, span: block.span ?? span, as: block.kind === "lines" ? "lines" : "bars", sql: block.sql }];
    return [{ ...named, span, as: "table", sql: block.b === "table" ? block.sql : "" }];
  };
  return laid(blocks.flatMap((block) => tiles(block, WIDTH)));
}

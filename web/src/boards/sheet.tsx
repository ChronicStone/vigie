import { type CSSProperties, type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Drawn } from "@server/boards/draw.ts";
import type { Board, Tile } from "../../../server/boards/board.ts";
import { draw, equally, fitTo, HIGH, type Rect, type Sheet, stacked } from "../../../server/boards/sheet.ts";
import { ChartGroup, type Kind } from "../kit/index.ts";
import css from "./board.module.css";
import { kindOf } from "./body.tsx";
import { Asked, Still, TileToCome } from "./tile.tsx";

export const at = ({ x, y }: { x: number; y: number }, more: CSSProperties = {}): CSSProperties => ({ transform: `translate(${x}px, ${y}px)`, ...more });
export const boxOf = ({ x, y, w, h }: Rect) => at({ x, y }, { width: w, height: h });

/** How wide the sheet is, in whole pixels. 0: not known yet. */
export function useWidth(surface: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setWidth(Math.round(surface.current!.getBoundingClientRect().width));
    const watch = new ResizeObserver(measure);
    watch.observe(surface.current!);
    measure();
    return () => watch.disconnect();
  }, [surface]);
  return width;
}

/** What changes the room of a chart: a figure is small, half a phone holds two lines of a name, about 34 letters, and the names of several lines stand over them. */
export type Shape = Pick<Tile, "as"> & { /** Its name and the kind of its icon. Left out: nobody saw it yet. */ name?: string; kind?: Kind; isLong?: true; isSplit?: true };
const shapeOf = (tile: Tile): Shape => ({ as: tile.as, name: tile.title, kind: kindOf(tile), ...(tile.title.length > 34 && { isLong: true as const }), ...("ask" in tile && tile.ask.by?.length && !["top", "table", "number"].includes(tile.as) && { isSplit: true as const }) });
const shapesOf = (tiles: Readonly<Record<string, Tile>>) => Object.fromEntries(Object.entries(tiles).map(([id, tile]) => [id, shapeOf(tile)]));
/** What is known of a dashboard before it comes: its charts, where they are and how they are drawn, never what they say. */
export type Plan = { sheet: Sheet; shapes: Record<string, Shape>; phone?: readonly string[] };
export const planOf = ({ sheet, tiles }: Board, phone?: readonly string[]): Plan => ({ sheet, shapes: shapesOf(tiles), ...(phone && { phone }) });

/** A sheet that is read: its charts in their places, and a small cross where lines meet. */
const PHONE = 600;
function Read({ plan: { sheet, shapes, phone }, children }: { plan: Plan; children: (id: string, box: Rect) => ReactNode }) {
  const surface = useRef<HTMLDivElement>(null);
  const width = useWidth(surface);
  const { rects, crosses, height } = useMemo(() => {
    const is = (what: "isLong" | "isSplit") => (id: string) => shapes[id]?.[what] === true;
    const isSmall = (id: string) => shapes[id]?.as === "number";
    return draw(width <= PHONE ? stacked(sheet, phone, isSmall, is("isLong"), is("isSplit")) : fitTo(sheet, width, isSmall), width);
  }, [sheet, shapes, phone, width]);
  return (
    <div ref={surface} className={css.sheet} style={{ height }}>
      {width > 0 && [...rects].map(([id, box]) => <div key={id} className={css.tile} style={boxOf(box)}>{children(id, box)}</div>)}
      {crosses.map((cross) => <span key={cross.id} className={css.cross} style={at(cross)} />)}
    </div>
  );
}

const NO_TAGS: ReadonlyMap<string, string> = new Map();
export function Reading({ board, phone, tags = NO_TAGS }: { board: Board; /** The order on a phone. */ phone?: readonly string[]; /** One word on some of its charts. */ tags?: ReadonlyMap<string, string> }) {
  const plan = useMemo(() => planOf(board, phone), [board, phone]);
  const { tiles } = board;
  return <Read plan={plan}>{(id, { w, h }) => tiles[id] && <Asked tile={tiles[id]} w={w} h={h} tag={tags.get(id)} />}</Read>;
}

/** Nothing is drawn yet, wherever this stands: its charts are in a group of their own, of no time. */
const NEVER = [0, 1] as const;
/** The same sheet before the dashboard has come. `still`: a shared copy, whose charts are drawn as they were shared whatever their room. */
export function ToCome({ plan, still }: { plan: Plan; still?: boolean }) {
  const tiles = useMemo(() => Object.fromEntries(Object.entries(plan.shapes).map(([id, { as, name = "" }]): [string, Tile] => [id, { id, title: name, as, sql: "" }])), [plan.shapes]);
  return <ChartGroup period={NEVER}><Read plan={plan}>{(id, { w, h }) => tiles[id] && <TileToCome tile={tiles[id]} kind={plan.shapes[id]!.kind} w={w} h={h} still={still} />}</Read></ChartGroup>;
}
/** A dashboard nobody opened here before. */
export const FIRST: Plan = {
  sheet: [{ id: "a", h: HIGH.number, node: equally(["1", "2", "3", "4"]) }, { id: "b", h: HIGH.chart, node: equally(["5", "6"]) }, { id: "c", h: HIGH.chart, node: equally(["7", "8"]) }],
  shapes: { 1: { as: "number" }, 2: { as: "number" }, 3: { as: "number" }, 4: { as: "number" }, 5: { as: "lines" }, 6: { as: "lines" }, 7: { as: "top" }, 8: { as: "lines" } },
};

export type StillCharts = { sheet: Sheet; charts: readonly { tile: Tile; drawn: Drawn }[] };
/** Where the charts of a shared copy stand. Not what they are called: the next copy that is opened here is another one. */
export const stillPlan = ({ sheet, charts }: StillCharts): Plan => ({ sheet, shapes: Object.fromEntries(charts.map(({ tile, drawn }) => { const { name: _, ...shape } = shapeOf(tile); return [tile.id, { ...shape, as: drawn.drawing.is === "number" ? "number" : tile.as === "number" ? "lines" : tile.as }]; })) });
/** A sheet as it was when someone shared it. */
export function StillSheet({ sheet, charts }: StillCharts) {
  const all = useMemo(() => new Map(charts.map((chart) => [chart.tile.id, chart])), [charts]);
  const plan = useMemo(() => stillPlan({ sheet, charts }), [sheet, charts]);
  return <Read plan={plan}>{(id, { w, h }) => all.has(id) && <Still {...all.get(id)!} w={w} h={h} />}</Read>;
}

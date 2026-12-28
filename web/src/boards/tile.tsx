import { memo } from "react";
import type { Drawn } from "@server/boards/draw.ts";
import type { Look, Tile } from "../../../server/boards/board.ts";
import { errorText } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import type { Address } from "@web/lib/subject.ts";
import { Answer, Block, DeedMenu, Hole, type Kind, PixelIcon, Tag } from "../kit/index.ts";
import { Figure, useDrawn } from "../question/drawn.tsx";
import css from "./board.module.css";
import { Body, BodyToCome } from "./body.tsx";
import { kindOf } from "./kind.ts";
import { useTells } from "../shell/silent.tsx";

/** The same question in Explore. Its period is the one of the page. */
export function exploreOf(tile: Tile): { to: string; search: Record<string, unknown> } | null {
  if ("sql" in tile) return tile.sql ? { to: "/explore/sql", search: { sql: tile.sql } } : null;
  const { over: _, ...ask } = tile.ask;
  return { to: "/explore", search: { ask, vs: tile.against } };
}
/** What can be done with a chart. Of one in SQL Explore knows no more than its lines. */
function deedsFor(tile: Tile): Parameters<typeof DeedMenu>[0]["to"] {
  const open = exploreOf(tile);
  if (!open) return {};
  const like = (more: Record<string, unknown>): Address => ({ ...open, search: { ...open.search, ...more } });
  return "sql" in tile ? { open, board: like({ save: true }) } : { open, compare: like({ vs: tile.against ?? "day" }), alert: { to: "/alerts/new", search: { ask: open.search.ask } }, board: like({ save: true }) };
}

/** A chart draws for the room it has: its figure over its curve, then the axes and the legend. Nobody picks a size. */
export function lookIn({ as }: Pick<Tile, "as">, w: number, h: number): Look {
  if (as === "top" || as === "table") return as;
  const small = h < 190 || w < (as === "number" ? 340 : 240);
  return small ? "number" : as === "number" ? "lines" : as;
}

/** Red over its name only when the one line it is about has gone up. A part that fails is red in the chart. */
const inTrouble = ({ drawing }: Drawn) => (drawing.is === "lines" && drawing.lines.length === 1 && drawing.lines[0]!.bad) || (drawing.is === "list" && Boolean(drawing.rows[0]?.bad));
/** A count of none is nothing too. */
const isNothing = ({ drawing }: Drawn) => drawing.is === "nothing" || (drawing.is === "number" && !drawing.value) || (drawing.is === "lines" && drawing.lines.every(({ values }) => !values.some(Boolean)));
/** The room of a figure for a long name. */
const ROOMY = 190;

type Placed = { tile: Tile; w: number; h: number; /** One word after its name. */ tag?: string; /** Its last change is of this agent. */ agent?: string };
/** One chart in its place. It is drawn again when its room or its question changes, not when it is moved. */
export const Asked = memo(function Asked({ tile, w, h, tag, agent, editing = false }: Placed & { editing?: boolean }) {
  const as = lookIn(tile, w, h);
  const seen: Tile = as === tile.as ? tile : { ...tile, as };
  const asked = useDrawn(seen);
  const { data, error } = asked;
  useTells("ask" in tile && /^(metric|gauge):/.test(tile.ask.from) ? null : data && !isNothing(data));
  const to = editing ? null : exploreOf(tile);
  const name = tile.title || "Chart";
  const more = editing ? undefined : <DeedMenu of={name} to={deedsFor(tile)} />;
  const mark = agent ? <Tag tone="quiet"><span className={css.agent}><PixelIcon kind="agent" plain size={12.6} />{agent}</span></Tag> : tag ? <Tag tone="quiet">{tag}</Tag> : undefined;
  if (as === "number") {
    const said = error && !data ? { drawing: { is: "wrong" as const, says: errorText(error) }, means: {}, mono: false } : data;
    return <Figure name={name} title={<>{to ? <Go {...to}>{name}</Go> : name}{mark && <span className={css.mark}>{mark}</span>}</>} drawn={said} w={w} room={h >= ROOMY} more={more} />;
  }
  return (
    <Block kind={kindOf(tile)} tone={data && inTrouble(data) ? "bad" : undefined} title={name} tag={mark} link={to ? <Go {...to} /> : undefined} more={more}>
      <div className={css.fill} inert={editing}>
        <Answer of={asked} waiting={<BodyToCome tile={seen} w={w} />}>{(drawn) => <Body tile={seen} drawn={drawn} w={w} still={editing} />}</Answer>
      </div>
    </Block>
  );
});

/** The place of a chart of a dashboard that is not read yet: its shape and its name are the ones of last time. */
export function TileToCome({ tile, kind, w, h, still }: Pick<Placed, "tile" | "w" | "h"> & { kind?: Kind; /** Drawn as it was shared, whatever its room. */ still?: boolean }) {
  const as = still ? tile.as : lookIn(tile, w, h);
  if (as === "number") return <Figure name={tile.title} drawn={undefined} w={w} room={h >= ROOMY} />;
  return <Block kind={kind ?? "chart"} title={tile.title || <Hole w={96} />}><div className={css.fill}><BodyToCome tile={{ ...tile, as }} w={w} /></div></Block>;
}

/** A chart as it was when someone shared it: nothing is asked, and nothing leads elsewhere. */
export function Still({ tile, drawn, w, h }: { tile: Tile; drawn: Drawn; w: number; h: number }) {
  if (drawn.drawing.is === "number") return <Figure name={tile.title || "Chart"} drawn={drawn} w={w} room={h >= ROOMY} />;
  return <Block kind={kindOf(tile)} tone={inTrouble(drawn) ? "bad" : undefined} title={tile.title || "Chart"}><div className={css.fill}><Body tile={tile} drawn={drawn} w={w} still /></div></Block>;
}

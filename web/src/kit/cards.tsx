import { useRender } from "@base-ui/react/use-render";
import { Fragment, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Hole, lastTime, Light, useArrival, useLastTime } from "./arrive.tsx";
import { Button } from "./button.tsx";
import css from "./cards.module.css";
import type { Tone } from "./chart/chart.tsx";
import { toneStyle } from "./chart/tone.ts";
import { nameIn } from "./ident.tsx";
import { Hidden } from "./kit.tsx";
import { Menu } from "./menu.tsx";
import { Meter } from "./meter.tsx";
import { PixelMore } from "./pixel.tsx";
import { Place } from "./place.ts";
import { useRefusal } from "./refusal.ts";
import { InTrouble } from "./states.tsx";
import { Amount, isAmount } from "./unit.tsx";

/** A figure with its unit, or a name. */
const said = (shown: ReactNode, bad?: boolean) => (typeof shown === "string" && isAmount(shown) ? <Amount bad={bad}>{shown}</Amount> : nameIn(shown));

/** The rows of a block of Settings: what is set, and what opens. */
export function Card({ size, children }: { /** Each of its rows is one line, a thing and its fact. */ size?: "fact"; children: ReactNode }) {
  return <div data-piece="card" className={css.card} data-size={size}>{children}</div>;
}

/** How much of its room a thing takes: its bar, what there is now at one end and the whole at the other. */
type Fill = { value?: number; of?: number; /** Of its series in the chart beside it. The row has its square. */ tone?: Tone; bad?: boolean; /** Each says its figure: "609 MB now", "1.3 GB when full". Undefined while they wait. */ now?: string; whole?: string };
/** A name, and the one control that changes it, always at the end. */
export function Value({ mark, name, side, wide, fill, children }: { /** Under both, over the whole row. */ fill?: Fill; mark?: ReactNode; /** A Hole while it waits. */ name: string | ReactElement; side?: ReactNode; /** Its values are longer than a word or two. */ wide?: boolean; children: ReactNode }) {
  return <div className={css.value} data-wide={wide || undefined} data-fill={fill && ""}>{fill?.tone ? <i className={css.square} style={toneStyle(fill.tone)} /> : mark !== undefined && <span className={css.mark}>{mark}</span>}<span className={css.words}><span className={css.name}>{name}</span>{side !== undefined && <span className={css.side}>{side}</span>}</span><span className={css.control}>{children}</span>{fill && <span className={css.fill}>{fill.value === undefined ? <Hole as="bar" w="100%" /> : <Meter value={fill.value} of={fill.of} tone={fill.tone} bad={fill.bad} label={fill.now ?? ""} />}<span>{fill.now === undefined ? <Hole w={72} /> : <Amount>{fill.now}</Amount>}</span><span>{fill.whole === undefined ? <Hole w={96} /> : <Amount>{fill.whole}</Amount>}</span></span>}</div>;
}

type Says = "quiet" | "lit" | "warn" | "bad";
/** Something that opens: what it is, and its state in a word. On, off, edit, test and remove are inside. `render`: the router's link, for what has a page of its own. */
export function Opens({ mark, time, name, side, under, state, tag, tone = "quiet", render, onOpen }: { mark?: ReactNode; /** When it happened, in place of a mark. */ time?: ReactNode; /** Undefined while it waits: what is known of the row stands, and nothing opens. */ name?: ReactNode; side?: ReactNode; /** On a line of its own under the name. */ under?: ReactNode; state?: ReactNode; /** Why, after the state: `<Tag>Answered 404</Tag>`. */ tag?: ReactNode; tone?: Says; render?: ReactElement; onOpen?: () => void }) {
  const says = state !== undefined && <span className={css.state} data-tone={tone} data-figure={(typeof state === "string" && isAmount(state)) || undefined}>{said(state, tone === "bad")}</span>;
  const inside = <>{time !== undefined && <time className={css.time}>{time}</time>}{mark !== undefined && <span className={css.mark}>{mark}</span>}<span className={css.words}><span className={css.name}>{name === undefined ? <Hole w={128} /> : nameIn(name)}</span>{side !== undefined && <span className={css.side}>{nameIn(side)}</span>}{under !== undefined && <small className={css.under}>{nameIn(under)}</small>}</span>{tag ? <span className={css.why}>{says}{tag}</span> : says}</>;
  return useRender({ render: name === undefined ? <div data-wait="" aria-hidden="true" /> : (render ?? <button type="button" onClick={onOpen} />), props: { className: css.opens, children: inside } });
}

export interface Column<T> {
  head: string;
  /** In place of the word: what the column is about can be chosen. */
  title?: ReactNode;
  /** Under its head: how many have the role it is about. */
  under?: ReactNode;
  /** Say it to a screen reader only: a menu, a tick. */
  isBare?: boolean;
  width: string;
  /** Its width where the card is narrow, or false: it leaves its room to the others. */
  mid?: string | false;
  /** The same on a phone. Left out, it follows `mid`. "under": on a line of its own, under the first cell. */
  slim?: string | false;
  align?: "end" | "center";
  cell: (row: T) => ReactNode;
  /** What stands there while the rows wait, when it is not a line of words: a Face, a tick. */
  waits?: ReactNode;
}
const template = <T,>(columns: readonly Column<T>[], of: (column: Column<T>) => string | false) => columns.map(of).filter((width) => width !== false).join(" ");
const midOf = <T,>({ width, mid = width }: Column<T>) => mid;
const slimOf = <T,>(column: Column<T>) => column.slim ?? midOf(column);
const isUnder = <T,>({ slim }: Column<T>) => slim === "under";

/** Under this many, a list is shown whole. */
const PAGE = 50;

/**
 * A table in a card. A choice in it is words and a caret. The whole row opens its thing: `open` gives what a press does, or the link, and the first cell holds it.
 * Its columns give way to the width of the card, not of the window.
 */
export function Rows<T>({ label, columns, rows, waiting, rowId, open, asks, band, stood = false, size = "row", bare = false, most = PAGE, first = 3 }: { /** How many rows the very first wait has, when nothing is known of the last time. */ first?: number; label: string; columns: readonly Column<T>[]; /** Undefined while loading: as many rows as last time. */ rows: readonly T[] | undefined; /** So many, when the page knows it better than the list. */ waiting?: number; /** Its names were there while it waited: they do not arrive a second time. */ stood?: boolean; rowId: (row: T) => string; open?: (row: T) => ReactElement | (() => void) | undefined; /** It waits for an answer: a blue ground. */ asks?: (row: T) => boolean; /** The name of the group a row is in: a band stands over the first of each. */ band?: (row: T) => string | undefined; /** `check`: forty of them, each a line of words. `choice`: it holds choices laid out. `name`: a name and a word or two, among other blocks. `fact`: a thing and its facts, each read for itself. `line`: one of thirty, read across a grid whose heads stay in sight. */ size?: "row" | "check" | "choice" | "name" | "fact" | "line"; /** Its cells say what they are: the heads are only said to a screen reader. */ bare?: boolean; most?: number }) {
  const [whole, setWhole] = useState(false);
  const table = useRef<HTMLDivElement>(null);
  useArrival(table, { waiting: rows === undefined });
  useLastTime(`card ${label}`, rows && Math.min(rows.length, most));
  const shown = whole ? rows : rows?.slice(0, most);
  const style = { "--wide": template(columns, ({ width }) => width), "--mid": template(columns, midOf), "--slim": template(columns.filter((column) => !isUnder(column)), slimOf) } as CSSProperties;
  const hides = (column: Column<T>) => ({ "data-align": column.align, "data-mid": midOf(column) === false || undefined, "data-slim": slimOf(column) === false || undefined, "data-under": isUnder(column) || undefined });
  return (
    <div data-piece="card" className={css.card}>
      <div ref={table} role="table" aria-label={label} aria-busy={!rows || undefined} className={css.table} data-size={size} style={style}>
        <div role="row" className={css.heads} data-bare={bare || undefined}>{columns.map((column) => <span key={column.head} role="columnheader" {...hides(column)}>{column.title ?? (column.isBare ? <Hidden>{column.head}</Hidden> : column.head)}{column.under !== undefined && <small>{column.under}</small>}</span>)}</div>
        {!shown && <Light rank={1} top={bare ? 0 : "var(--k-row-head)"} />}
        {!shown && Array.from({ length: Math.max(1, waiting ?? lastTime(`card ${label}`) ?? first) }, (_, row) => (
          <div key={row} className={css.row} data-wait="" data-opens={open && ""} aria-hidden="true">
            {columns.map((column, index) => <span key={column.head} {...hides(column)}>{column.waits !== undefined ? column.waits : column.isBare ? null : <Hole w={index ? 48 + ((row * 23 + index * 31) % 25) : 120 + ((row * 37) % 61)} />}</span>)}
          </div>
        ))}
        {shown?.map((row, nth) => (
          <Fragment key={rowId(row)}>
            {band?.(row) !== undefined && (nth === 0 || band(row) !== band(shown[nth - 1]!)) && <div role="row" className={css.band}><span role="cell">{band(row)}</span></div>}
            <div role="row" className={css.row} data-comes={stood ? undefined : ""} style={{ "--turn": Math.min(nth, 10) } as CSSProperties} data-asks={asks?.(row) || undefined}>
              {columns.map((column, index) => <span key={column.head} role="cell" {...hides(column)}>{index === 0 && open ? <Whole render={open(row)}>{nameIn(column.cell(row))}</Whole> : said(column.cell(row))}</span>)}
            </div>
          </Fragment>
        ))}
      </div>
      {rows && shown && shown.length < rows.length && <div className={css.more}><Button kind="quiet" onClick={() => setWhole(true)}>{`Show all ${rows.length.toLocaleString("en-GB")}`}</Button></div>}
    </div>
  );
}
/** The first cell, whose button or link lies under the whole row. One that opens nothing is as high as its neighbours. */
function Whole({ render, children }: { render: ReactElement | (() => void) | undefined; children: ReactNode }) {
  return useRender({ render: typeof render === "function" ? <button type="button" onClick={render} /> : (render ?? <span />), props: { className: render ? css.whole : css.still, children } });
}

/** Read, not pressed: a blue square, or a dash. */
export const Has = ({ on, children }: { on: boolean; /** Said, not drawn: "Owner may write SQL". */ children?: string }) => <span className={css.has} data-on={on || undefined}><Hidden>{children ?? (on ? "Yes" : "No")}</Hidden></span>;

/** Who it is: two letters in a round, a name, and a line under it. */
export function Face({ name, under, asks }: { /** Undefined while it waits. */ name: string | undefined; under?: ReactNode; asks?: boolean }) {
  return <span className={css.face}><i aria-hidden="true" data-asks={asks || undefined}>{name && lettersOf(name)}</i><span><b>{name === undefined ? <Hole w={112} /> : nameIn(name)}</b>{under !== undefined && <small>{nameIn(under)}</small>}</span></span>;
}
const lettersOf = (name: string) => name.split(/\s+/).map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase();

/** The top of a page about a person, in one block: their letters, their name, what is done to the account as a whole, then its first rows. */
export function Head({ name, under, actions, children }: { /** Undefined while it waits. */ name: string | undefined; under?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  const [refusal, place] = useRefusal();
  return (
    <section ref={place} data-piece="head" className={css.head} aria-label={name}>
      {refusal && <Place value="block"><InTrouble of={refusal} /></Place>}
      <header><i aria-hidden="true">{name && lettersOf(name)}</i><div><h2>{name === undefined ? <Hole w={168} /> : nameIn(name)}</h2>{under !== undefined && <p>{nameIn(under)}</p>}</div>{actions && <span>{actions}</span>}</header>
      {children}
    </section>
  );
}

/** What is done to one thing as a whole. The children are MenuItems. */
export function Dots({ label, children }: { label: string; children: ReactNode }) {
  return <Menu align="end" trigger={<button type="button" className={css.dots} aria-label={label}><PixelMore /></button>}>{children}</Menu>;
}

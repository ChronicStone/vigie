import { useRender } from "@base-ui/react/use-render";
import { useEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Hole, keepTime, lastTime, Light, useArrival, useLastTime } from "./arrive.tsx";
import { Button } from "./button.tsx";
import css from "./cards.module.css";
import { nameIn } from "./ident.tsx";
import { Hidden } from "./kit.tsx";
import { Menu } from "./menu.tsx";
import { PixelArrow, PixelMore } from "./pixel.tsx";
import { isAmount } from "./unit.tsx";

/** A name, read as what it is. A figure is no name. */
const said = (shown: ReactNode) => (typeof shown === "string" && isAmount(shown) ? shown : nameIn(shown));

/**
 * A page of Settings: its sections one under the other, from the left edge of the canvas.
 * `grows`: how long a section is depends on the answer. The first time on this machine nobody knows it, so what is under the one that waits comes with it, and never moves. After that it waits as it stood.
 */
export function Cards({ grows = false, children }: { grows?: boolean; children: ReactNode }) {
  const node = useRef<HTMLDivElement>(null);
  const what = `sections ${typeof location === "undefined" ? "" : location.pathname}`;
  const isNew = grows && !lastTime<boolean>(what);
  useEffect(() => { if (grows && !node.current!.querySelector("[data-wait]")) keepTime(what, true); });
  return <div ref={node} className={css.sections} data-new={isNew || undefined}>{children}</div>;
}

/** One section: its title, how many are wrong and the way to add one, over its card. */
export function CardPart({ title, count, side, wrong, act, children }: { /** A Hole while it waits, like its count and its side. */ title: string | ReactElement; count?: number | ReactElement; /** One fact beside the title. */ side?: string | ReactElement; /** A Button of the kind "wrong". */ wrong?: ReactNode; /** A Button of the kind "act". */ act?: ReactNode; children: ReactNode }) {
  return (
    <section data-piece="part" className={css.section} aria-label={typeof title === "string" ? title : undefined}>
      <header className={css.title}><h2>{title}</h2>{count !== undefined && <span>{typeof count === "number" ? count.toLocaleString("en-GB") : count}</span>}{side && <span>{side}</span>}<i />{wrong}{act}</header>
      {children}
    </section>
  );
}

/** Holds one kind of row: values, or things that open. Never both. */
export function Card({ children }: { children: ReactNode }) {
  return <div data-piece="card" className={css.card}>{children}</div>;
}

/** A name, and the one control that changes it, always at the end: `<Select quiet>`, whose caret stands under the arrows of what opens. */
export function Value({ name, side, children }: { /** A Hole while it waits. */ name: string | ReactElement; side?: ReactNode; children: ReactNode }) {
  return <div className={css.value}><span className={css.words}><span className={css.name}>{name}</span>{side !== undefined && <span className={css.side}>{side}</span>}</span><span className={css.control}>{children}</span></div>;
}

type Tone = "quiet" | "lit" | "warn" | "bad";
/** Something that opens: what it is, its state in a word, the arrow. On, off, edit, test and remove are inside. `render`: the router's link, for what has a page of its own. */
export function Opens({ mark, time, name, side, state, tone = "quiet", render, onOpen }: { mark?: ReactNode; /** When it happened, in place of a mark. */ time?: ReactNode; /** Undefined while it waits: what is known of the row stands, and nothing opens. */ name?: ReactNode; side?: ReactNode; state?: ReactNode; tone?: Tone; render?: ReactElement; onOpen?: () => void }) {
  const inside = <>{time !== undefined && <time className={css.time}>{time}</time>}{mark !== undefined && <span className={css.mark}>{mark}</span>}<span className={css.words}><span className={css.name}>{name === undefined ? <Hole w={128} /> : nameIn(name)}</span>{side !== undefined && <span className={css.side}>{nameIn(side)}</span>}</span><span className={css.state} data-tone={tone}>{said(state)}</span><span className={css.arrow}><PixelArrow /></span></>;
  return useRender({ render: name === undefined ? <div data-wait="" aria-hidden="true" /> : (render ?? <button type="button" onClick={onOpen} />), props: { className: css.opens, children: inside } });
}

/** What a card says when there is nothing to put in it. */
export function Nothing({ children, action }: { /** A Hole while it waits. */ children: string | ReactElement; action?: ReactNode }) {
  return <div data-piece="card" className={css.card}><div className={css.nothing}><span>{children}</span>{action}</div></div>;
}

/** What the disk holds, each kind in its own blue. */
type Held = "traces" | "logs" | "metrics" | "totals";
const blueOf = (kind: Held) => ({ "--part": `var(--k-kept-${kind})` }) as CSSProperties;
/** The one figure of a card. `side`: what is said of it, at the other end. `parts`: what it is made of, on what it `may` become. */
export function Total({ value, unit, side, wrong, parts, may = 1, children }: { /** A Hole while it waits. */ value: ReactNode; unit?: ReactNode; side?: ReactNode; /** The side says something wrong. */ wrong?: boolean; parts?: readonly { kind: Held; value: number }[]; may?: number; children?: ReactNode }) {
  return (
    <div className={css.total}>
      <p>{value !== undefined && <b>{value}</b>}{unit}{side !== undefined && <span className={wrong ? css.bad : undefined}>{side}</span>}</p>
      {parts && <div className={css.held} aria-hidden="true">{parts.filter((part) => part.value > 0).map((part) => <i key={part.kind} style={{ ...blueOf(part.kind), width: `${(part.value / may) * 100}%` }} />)}</div>}
      {children}
    </div>
  );
}
/** The name of one of its parts, beside its blue. */
export const PartName = ({ kind, children }: { kind: Held; children: string }) => <span className={css.part}><i style={blueOf(kind)} aria-hidden="true" />{children}</span>;

export interface Column<T> {
  head: string;
  /** In place of the word: what the column is about can be chosen. */
  title?: ReactNode;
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
export function Rows<T>({ label, columns, rows, waiting, rowId, open, asks, stood = false, size = "row", bare = false, most = PAGE }: { label: string; columns: readonly Column<T>[]; /** Undefined while loading: as many rows as last time. */ rows: readonly T[] | undefined; /** So many, when the page knows it better than the list. */ waiting?: number; /** Its names were there while it waited: they do not arrive a second time. */ stood?: boolean; rowId: (row: T) => string; open?: (row: T) => ReactElement | (() => void) | undefined; /** It waits for an answer: a blue ground. */ asks?: (row: T) => boolean; size?: "row" | "face" | "check"; /** Its cells say what they are: the heads are only said to a screen reader. */ bare?: boolean; most?: number }) {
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
        <div role="row" className={css.heads} data-bare={bare || undefined}>{columns.map((column) => <span key={column.head} role="columnheader" {...hides(column)}>{column.title ?? (column.isBare ? <Hidden>{column.head}</Hidden> : column.head)}</span>)}</div>
        {!shown && <Light rank={1} top={bare ? 0 : "var(--k-row)"} />}
        {!shown && Array.from({ length: Math.max(1, waiting ?? lastTime(`card ${label}`) ?? 3) }, (_, row) => (
          <div key={row} className={css.row} data-wait="" data-opens={open && ""} aria-hidden="true">
            {columns.map((column, index) => <span key={column.head} {...hides(column)}>{column.waits !== undefined ? column.waits : column.isBare ? null : <Hole w={index ? 48 + ((row * 23 + index * 31) % 25) : 120 + ((row * 37) % 61)} />}</span>)}
          </div>
        ))}
        {shown?.map((row, nth) => (
          <div key={rowId(row)} role="row" className={css.row} data-comes={stood ? undefined : ""} style={{ "--turn": Math.min(nth, 10) } as CSSProperties} data-asks={asks?.(row) || undefined}>
            {columns.map((column, index) => <span key={column.head} role="cell" {...hides(column)}>{index === 0 && open ? <Whole render={open(row)}>{nameIn(column.cell(row))}</Whole> : said(column.cell(row))}</span>)}
          </div>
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

/** Who it is: two letters in a round, a name, and a line under it. */
export function Face({ name, under, asks }: { /** Undefined while it waits. */ name: string | undefined; under?: ReactNode; asks?: boolean }) {
  return <span className={css.face}><i aria-hidden="true" data-asks={asks || undefined}>{name && lettersOf(name)}</i><span><b>{name === undefined ? <Hole w={112} /> : nameIn(name)}</b>{under !== undefined && <small>{nameIn(under)}</small>}</span></span>;
}
const lettersOf = (name: string) => name.split(/\s+/).map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase();

/** The one thing a page is about, and at the end what is done to it as a whole. */
export function Head({ face, name, under, children }: { /** Its two letters. */ face?: boolean; /** Undefined while it waits. */ name: string | undefined; under?: ReactNode; children?: ReactNode }) {
  return <header data-piece="head" className={css.head}>{face && <i aria-hidden="true">{name && lettersOf(name)}</i>}<div><h2>{name === undefined ? <Hole w={168} /> : nameIn(name)}</h2>{under !== undefined && <p>{nameIn(under)}</p>}</div>{children && <span>{children}</span>}</header>;
}

/** What is searched and chosen over a table, and the white button at the end. */
export function Tools({ children, end }: { children?: ReactNode; end?: ReactNode }) {
  return <div className={css.tools}>{children}<i />{end}</div>;
}

/** What is done to one thing as a whole. The children are MenuItems. */
export function Dots({ label, children }: { label: string; children: ReactNode }) {
  return <Menu align="end" trigger={<button type="button" className={css.dots} aria-label={label}><PixelMore /></button>}>{children}</Menu>;
}

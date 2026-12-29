import { useRender } from "@base-ui/react/use-render";
import { createContext, use, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Hushed } from "./hushed.tsx";
import { block } from "./blocks.ts";
import type { Tone } from "./chart/chart.tsx";
import { hueOf } from "./chart/tone.ts";
import { Icon } from "./icon.tsx";
import { Line, nameIn, Read } from "./ident.tsx";
import { asOf, type NameOf } from "./names.ts";
import { PixelIcon, tinted, type Kind } from "./pixel.tsx";
import { useNarrow } from "./media.ts";
import { Page } from "./page-head.ts";
import { Apart, Place } from "./place.ts";
import { useRefusal } from "./refusal.ts";
import { Awaited, Quiet, Tell, type Trouble } from "./answer.ts";
import { Hole, keepTime, lastTime, Light, onPage, useSameRoom } from "./arrive.tsx";
import css from "./sheet.module.css";
import { Idle, InTrouble, QuietBand } from "./states.tsx";
import { withUnit } from "./unit.tsx";

export type Span = 3 | 4 | 5 | 6 | 7 | 8 | 9 | 12;

/** The page: 12 columns of blocks on the canvas, the same room between all of them. A block never holds another. */
export function Sheet({ fills, beside, name, count, children }: { /** Two <Parts>, the second one in a column of its own width beside the first, or under it where there is no room. They end on one line. */ beside?: boolean; /** It has the height that is left, and its blocks end on one line. "window": all of it, so that its last row is whole at the fold, and what follows is under it. */ fills?: boolean | "window"; /** Over it, where a page has several: "Last changed". */ name?: string; count?: number; children: ReactNode }) {
  const sheet = <div className={css.sheet} data-fills={fills || undefined} data-beside={beside || undefined}>{children}</div>;
  return name ? <section data-piece="named" className={css.named}><h2>{name}{count !== undefined && <span>{count}</span>}</h2>{sheet}</section> : sheet;
}

/** Blocks one under the other, each as high as what it says: a page of Settings, or with a `span` one side of a sheet. */
export function Parts({ span, children }: { span?: Span; children: ReactNode }) {
  return <div className={css.parts} data-span={span}>{children}</div>;
}

const Aside = createContext<HTMLElement | null>(null);
/** The right side of the header, where a chart puts its legend. null outside a block. */
export const useBlockAside = () => use(Aside);

/** What fills a block that has nothing in the period: its drawing, still, with its axis and its hours. The end of its header says it, once. `says`: "No data" */
export function AtRest({ says, children }: { says: string; children: ReactNode }) {
  const aside = useBlockAside();
  return <Idle says={says}>{aside && createPortal(<span className={css.none}>{says}</span>, aside)}{children}</Idle>;
}

export interface BlockProps {
  /** Its width on the sheet, out of 12. In a rail it is left out. */
  span?: Span;
  /** What it is about: the shape of its icon. */
  kind?: Kind;
  /** A square of a colour in place of its icon, where that colour stands for it in a drawing beside. main: the environment where a mistake is felt. */
  mark?: Tone | "main";
  /** It is wrong now: a tinted header, and its icon, its tag and its curve in the red. Never for a slow or a late thing: say it with a word. */
  tone?: "bad";
  /** A name of one to three words. Never a sentence. */
  title: ReactNode;
  /** `<Tabs>` drawn in place of the name, for two to five lists in one block. The title is then only said. */
  tabs?: ReactNode;
  /** The page of the thing it names, `<Link to="/queue">`, or what opens it here. */
  link?: ReactElement | (() => void);
  /** Its name when `title` is not words, or still waits: what is read out, and what did not load. */
  called?: string;
  /** All of its header is pressed, and goes there: a chevron ends it. It has no button. */
  opens?: boolean;
  /** It holds one figure or two lines: its name stands on its own ground, without a band. */
  plain?: boolean;
  /** `<Tag>Blocked 41 min</Tag>` */
  tag?: ReactNode;
  /** A count or a short fact, muted. */
  meta?: ReactNode;
  /** Its `meta` is a name, which is read whole: where it has no room beside the title it has the line under it. */
  under?: boolean;
  /** On the right: buttons, a Segmented, a Field. */
  actions?: ReactNode;
  /** The menu of what it shows, on the last edge: seen when the block is under the pointer, always under a finger. */
  more?: ReactNode;
  /** Under what it shows, for the buttons that solve it. A <StepArea> stays on the bottom edge, below them. */
  footer?: ReactNode;
  /** A line above the footer, when what is over it scrolls or is a list. */
  ruled?: boolean;
  /** Goes first on a phone, for what needs a person, and its rail with it. */
  first?: boolean;
  /** A list whose names would be cut in a third: on a tablet it has the whole line. */
  names?: boolean;
  /** Its title is a sentence somebody wrote, to be answered: it takes a second line before it is cut. */
  asks?: boolean;
  /** A list that takes the height there is and scrolls inside: a <Bar>, its <Tabs> or a header with something at its end open it, a <Table> fills it. Without such a header, or a `kind`, its title is only said. */
  list?: boolean;
  /** In a rail, it takes the height the others leave: its chart or its runs grow with it, so that the column ends where the list does. "window": a drawing over its rows, in one column with others: it is never taller than that column, and its last row is whole. */
  fills?: boolean | "window";
  children?: ReactNode;
}

/** One part of the sheet, of a column or of a rail: a header that names it, then its content, tables and drawings to its edges. */
export function Block({ span, kind, mark, tone, title, tabs, link, called, opens, tag, meta, under, actions, more, footer, ruled, first, names, asks, list, fills, plain, children }: BlockProps) {
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const [ends, setEnds] = useState<HTMLElement | null>(null);
  const named = called ?? (typeof title === "string" ? title : undefined);
  useSameRoom(aside, named, `aside of ${kind}`);
  useSameRoom(ends, named, `actions of ${kind}`);
  // Nothing came for it: its header says so. Its tabs stay, and what is wrong is said under them.
  const [missing, tell] = useState<Trouble | null>(null);
  const [refusal, place] = useRefusal();
  const trouble = missing ?? refusal;
  const { isPage } = use(Awaited);
  const bad = tone === "bad";
  const isApart = useNarrow() && Boolean(list && !kind && (tabs || !actions));
  const read = typeof title === "string" ? <Line as={asOf(kind)}>{title}</Line> : title;
  return (
    <section ref={place} data-piece="block" className={css.block} data-span={span} data-tone={tone} data-first={first || undefined} data-names={names || undefined} data-asks={asks || undefined} data-list={list || undefined} data-apart={isApart || undefined} data-fills={fills || undefined} data-plain={plain || undefined} data-under={under || undefined} data-more-in={more ? "" : undefined} aria-label={named} style={tinted(bad)}>
      {(!list || kind || tabs || actions) && <header className={css.head} data-opens={opens || undefined} hidden={trouble !== null && !tabs}>
        {kind && !tabs && <PixelIcon kind={kind} head bad={bad} />}
        {mark && <svg width={10} height={10} fill={mark === "main" ? "var(--k-ok)" : hueOf(mark)} aria-hidden="true"><path d={block(0, 0, 10, 10)} /></svg>}
        {tabs ?? <h2 title={named}>{link ? <Named link={link}>{read}</Named> : read}</h2>}
        {tag}
        {meta !== undefined && <span className={css.meta}>{nameIn(meta)}</span>}
        <span ref={setAside} className={css.aside} data-aside="" />
        {actions && <span ref={setEnds} className={css.actions}>{actions}</span>}
        {opens && <Icon name="chevron" size={12} />}
        {more && <Hushed>{more}</Hushed>}
      </header>}
      {trouble && <Place value="block"><InTrouble of={trouble} title={named} /></Place>}
      <Tell value={tell}><Place value="block"><Apart value={isApart}><Aside value={aside}>{children}</Aside></Apart>{isPage && <Light rank={2} top="var(--k-block-head)" />}</Place></Tell>
      {footer && <footer className={css.footer} data-ruled={ruled || undefined}>{footer}</footer>}
    </section>
  );
}

/** A part of a block, under what it opens on: its name on the ground of the block, and at its end what a chart says of itself. */
export function Within({ title, meta, actions, children }: { title: string; /** Over which time, of what. */ meta?: ReactNode; /** Links, at its end: "Show all", "Copy". */ actions?: ReactNode; children: ReactNode }) {
  const [aside, setAside] = useState<HTMLElement | null>(null);
  useSameRoom(aside, title, "aside of a part");
  return (
    <section className={css.within} aria-label={title}>
      <header><h3>{nameIn(title)}</h3>{meta && <span className={css.meta}>{nameIn(meta)}</span>}<span ref={setAside} className={css.aside} data-aside="" />{actions && <span className={css.actions}>{actions}</span>}</header>
      <Aside value={aside}>{children}</Aside>
    </section>
  );
}

function Named({ link, children }: { link: ReactElement | (() => void); children: ReactNode }) {
  return useRender({ render: typeof link === "function" ? <button type="button" onClick={link} /> : link, props: { className: css.link, children } });
}

/** The figure a block opens on: how much, of what, and since when or against what. Without a value it waits for it, and says no more: its words stand after a figure whose length is not known. */
export function Measure({ value, unit, label, also, aside, bad, main, small }: { /** The one a page opens on, over its chart. */ main?: boolean; /** Over a low chart, beside blocks that say as much. */ small?: boolean; /** Another one after it, where there is room for the two. */ also?: { value: ReactNode; unit?: string; label: ReactNode; bad?: boolean }; value?: ReactNode; unit?: string; label?: ReactNode; /** At the end of the line. An amount in it stands out in a <strong>. */ aside?: ReactNode; /** It counts what is wrong now. */ bad?: boolean }) {
  const isQuiet = use(Quiet) !== null;
  if (value === undefined && !isQuiet) return <p data-piece="measure" className={css.measure} data-main={main || undefined} data-small={small || undefined} data-wait=""><b><Hole w={72} as="figure" /></b></p>;
  return <p data-piece="measure" className={css.measure} data-main={main || undefined} data-small={small || undefined} data-bad={bad || undefined}><b>{value === undefined ? "–" : withUnit(value, unit)}</b>{label && <span>{label}</span>}{also && <span data-also="" data-bad={also.bad || undefined}><b>{withUnit(also.value, also.unit)}</b><span>{also.label}</span></span>}{aside && <i>{aside}</i>}</p>;
}

/** Words or controls inside a block, on its margins. Text alone, never a drawing or a table: those go to the edges. */
export function Pad({ of, children }: { /** What its words are, when their length is known only with the answer: without them it waits with as many lines as the last time. */ of?: string; children?: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  const isHere = Boolean(children);
  useEffect(() => {
    if (!of || !isHere) return;
    const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(place.current!);
    keepTime(`words ${of}`, Math.max(1, Math.round((place.current!.offsetHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)) / parseFloat(lineHeight))));
  });
  const lines = of && !isHere ? (lastTime(`words ${of}`) ?? 1) : 0;
  return <div ref={place} className={css.pad}>{lines ? Array.from({ length: lines }, (_, i) => <p key={i}><Hole w={i + 1 < lines ? "92%" : "56%"} /></p>) : children}</div>;
}

/** The top of a page about one thing, in one block: what it is, its state, who has it, what can be done, then its facts, then the pages it has. Its name is never cut: it takes a second line, and what is said of it goes under. */
export function ObjectHeader({ kind, as = asOf(kind), tone, name, whole, mono, tag, owner, menu, actions, facts, over, tabs, children }: { kind: Kind; /** How its name is read, when its icon says something else: "text" for words. */ as?: NameOf; tone?: "bad"; /** Left out while it is not known. What waits with it is given as a <Hole>: `tag={<Hole w={90} />}`, `actions={<Hole w={96} as="control" />}`. */ name?: string; /** What a short name stands for, under the pointer. */ whole?: string; /** The name is an id, a route, a path. */ mono?: boolean; tag?: ReactNode; /** An Avatar and a name. */ owner?: ReactNode; /** Its More menu: "waits" while what it offers is not known. On a small screen it stands at the end of the top bar, never alone under the name. */ menu?: ReactNode; /** What is done with it, as buttons with words. */ actions?: ReactNode; /** `<Figures>`: what is known of it, side by side. */ facts?: ReactNode; /** Over it, `<Tabs>` of those like it, and the way to all of them. */ over?: ReactNode; /** `<Tabs>`: its overview, its activity, its record. */ tabs?: ReactNode; /** After the tag, muted: "worker-2, since 14:02". */ children?: ReactNode }) {
  const called = useRef<HTMLDivElement>(null);
  const [ends, setEnds] = useState<HTMLElement | null>(null);
  useSameRoom(ends, name, `actions of the ${kind}`);
  const wide = onPage(`name of the ${kind}`);
  const page = use(Page);
  const [refusal, place] = useRefusal();
  // While nothing of it is known there is nothing to keep of its header: that is where it says that nothing answers. Its name may be known already, and is in the bar too.
  const [missing, tell] = useState<Trouble | null>(null);
  const waits = name === undefined || menu === "waits";
  const isLost = waits && missing !== null;
  const narrow = useNarrow();
  useLayoutEffect(() => {
    if (!page || !narrow) return;
    page.setNamed(true);
    const seen = new IntersectionObserver(([entry]) => page.setNamed(entry!.isIntersecting));
    seen.observe(called.current!);
    return () => { seen.disconnect(); page.setNamed(false); };
  }, [page, narrow]);
  const more = menu === "waits" ? <Hole w="var(--k-control)" as="control" /> : menu;
  // A long name takes two lines, and what is under the header must not move when it comes.
  useEffect(() => {
    if (name === undefined) return;
    const keep = () => { if (called.current) { keepTime(`object ${kind}`, called.current.offsetHeight); keepTime(wide, called.current.firstElementChild!.clientWidth); } };
    keep();
    // Its letters may still be those of the system, which are not as wide.
    if (document.fonts.status === "loading") void document.fonts.ready.then(keep);
  });
  return (
    <header ref={place} data-piece="object" className={css.object} data-tone={tone} style={tinted(tone === "bad")}>
      {over && <div className={css.over}>{over}</div>}
      {refusal && <Place value="block"><InTrouble of={refusal} /></Place>}
      {isLost && <Place value="block"><InTrouble of={missing} /></Place>}
      <div className={css.top} hidden={isLost}>
        <PixelIcon kind={kind} head size={18} bad={tone === "bad"} />
        <div ref={called} className={css.called} style={name === undefined ? { minHeight: lastTime(`object ${kind}`) } : undefined}>
          <h2 data-mono={mono || undefined} title={whole === name ? undefined : whole}>{name === undefined ? <Hole w={lastTime(wide) ?? "min(240px, 48vw)"} as="figure" /> : <Read as={as} wraps>{name}</Read>}</h2>
          {tag}
          {children && <span className={css.meta}>{nameIn(children)}</span>}
        </div>
        <span ref={setEnds} className={css.actions}>{owner && <span className={css.owner}>{owner}</span>}{menu && (page ? <page.Menu waits={menu === "waits"}>{more}</page.Menu> : more)}{actions}</span>
      </div>
      {waits ? <Tell value={tell}>{facts}<Light rank={2} top="var(--k-block-head)" /></Tell> : facts}
      <QuietBand />
      {tabs}
    </header>
  );
}

/** Over a table: find on the left, filters and views after it. `end` goes to the right. */
export function Bar({ children, end }: { children?: ReactNode; end?: ReactNode }) {
  return <div className={css.bar}>{children}{end && <span className={css.actions}>{end}</span>}</div>;
}

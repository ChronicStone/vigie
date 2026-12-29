import { useRender } from "@base-ui/react/use-render";
import { createColumnHelper, createSortedRowModel, metaHelper, rowSortingFeature, tableFeatures, useTable, type Column, type ColumnDef, type Row, type SortingState } from "@tanstack/react-table";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { use, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useImperativeHandle, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode, type Ref, type RefObject } from "react";
import { type Fresh, LIT } from "./arriving.ts";
import { Awaited } from "./answer.ts";
import { Hole, keepTime, lastTime, Light, onPage, useArrival, useLastTime } from "./arrive.tsx";
import { Bars } from "./bars.tsx";
import { headIn, Line } from "./ident.tsx";
import { OneLine } from "./lines.tsx";
import { GroupBand, type GroupHead } from "./group.tsx";
import { Icon } from "./icon.tsx";
import { Hidden } from "./kit.tsx";
import { useNarrow, useWide, watchTouch } from "./media.ts";
import { PickAll, PickBox, type Picks } from "./picks.tsx";
import { Apart, Place } from "./place.ts";
import { Answer, Empty, EmptyToCome, type Asked } from "./states.tsx";
import css from "./table.module.css";
import { ComparedToCome, Amount } from "./unit.tsx";

type Layout = {
  /** A CSS grid track: "120px", "minmax(160px, 2fr)". Below its minimum the table scrolls sideways. Never sized from the content: rows come and go. */
  width?: string;
  align?: "end";
  /** On a phone, and wherever the columns have no room: another width, or false to leave the room to the columns that matter more. "under": on a second line of its own, and every row then has two. "below": the same from the second column on, where the first one is a time, and a row that has nothing to say there is as high, its words in the middle. "over": on the first one, for the name that everything else in the row is about. */
  phone?: string | false;
  /** Its width in a row that has no value there, so no bar either: the rest goes to the name. For the last column. */
  without?: string;
  /** Only where the window has room for a full list beside its rail: what the rail says too. */
  roomy?: boolean;
  /** The first to leave where the columns have no room: the row says it once it is unfolded. */
  spare?: boolean;
  /** Read after the others: its words are grey, until its row is the one you are on. */
  quiet?: boolean;
  /** It says that its row opens something: the name in the ink of a link, and at the end a chevron. */
  opens?: boolean;
  /** What will fill it, for the row that waits. Left out: a name first, a figure where it is aligned to the end, a word elsewhere. */
  waits?: "name" | "pair" | "drawn" | "call" | "word" | "bar" | "figure" | "compared" | "nothing";
};
const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), columnMeta: metaHelper<Layout>() });
type Features = typeof features;

/** `columnsOf<Run>().accessor("kind", { header: "Job", meta: { width: "2fr" } })`. Keep the list outside the component. */
export const columnsOf = <T extends object>() => createColumnHelper<Features, T>();
// A column's own value type differs from one column to the next, so the list can only be typed loosely.
// oxlint-disable-next-line typescript/no-explicit-any
export type Columns<T extends object> = ColumnDef<Features, T, any>[];

/** Rows are placed by hand: their height comes from the tokens, which change with the width and the pointer. */
function heightOf(token: string) {
  const kit = document.querySelector("[data-kit]");
  return kit ? Number.parseFloat(getComputedStyle(kit).getPropertyValue(token)) : 0;
}
const heights = { row: () => heightOf("--k-row"), tall: () => heightOf("--k-row-tall"), bar: () => heightOf("--k-row-bar"), snug: () => heightOf("--k-row-snug"), dense: () => heightOf("--k-row-dense"), line: () => heightOf("--k-row-line"), two: () => heightOf("--k-row-two"), drawn: () => heightOf("--k-row-drawn"), head: () => heightOf("--k-row-head"), between: () => heightOf("--k-between") };

/** A tint tells rows apart: on a screen full of them it says nothing. */
const tells = (bad: readonly boolean[]) => { const n = bad.filter(Boolean).length; return n <= 8 && (n < bad.length || n < 3); };

/** The last rows known, before the period that has none. `says`: "Before 17:13". */
export interface Before<T> { rows: T[]; says: string; /** Opens one of them, where it was. Left out, a press does what it does in the list. */ onOpen?: (id: string) => void }

export interface TableHandle { focus: () => void; /** Back to the first row. */ top: () => void; /** From the row you are on, to one further down or up. */ step: (by: number) => void; /** To the row you are on, when it is out of sight. */ here: () => void }

/** What a list is made of, in order: a row by its index, the name of a group, or the day of the rows that follow. */
type Item = number | string | { is: "day"; says: string };

/**
 * Rows, from none to a hundred thousand, one height for all. The heads stay in view. The row you are on is blue.
 * The rows are one stop for the Tab key: arrows, J and K, Page, Home and End move it, Enter opens it, Space picks it. Tab goes on to the sorts, then to that row's actions.
 */
export function Table<T extends object>({ ref, label, columns, rows: found, before, rowId, selected: chosen = null, onSelect: select, onPoint, onOpen: enter, isBad: wrong, share, group: groupOf, heads: said, most, first = 7, tall = false, bars = false, snug = false, low = false, pair = false, dense = false, dayOf, fit = false, bare: isBare = false, picks: picking, fresh, onEnd: more, onAway, actions, of, empty, defaultSort, sort, onSort }: {
  ref?: Ref<TableHandle>;
  /** Said, not drawn. */
  label: string;
  columns: Columns<T>;
  /** Undefined while loading. */
  rows: T[] | undefined;
  /** When there are none: the last ones known, from `useBefore`. They stand under what is said, in a group of their own, and are only read, or opened where they were. */
  before?: Before<T>;
  rowId: (row: T) => string;
  selected?: string | null;
  /** The rail shows this row. Left out, the rows are only read, or opened. */
  onSelect?: (id: string) => void;
  /** The mouse is on this row, or on none: a drawing beside the list shows which one it is. */
  onPoint?: (id: string | null) => void;
  /** Goes to its page: a click, or Enter. With `onSelect` a click selects, and a double click or Enter opens. */
  onOpen?: (id: string) => void;
  /** This row is wrong now: its ground takes the tint. For a few rows among good ones: when they are many no row takes it, <State tone="bad"> is enough. */
  isBad?: (row: T) => boolean | "warn";
  /** The pale bar behind a row, from 0 to 1: its share of the largest. It follows the sorted column when you give it the sort. */
  share?: (row: T, sort: string | undefined) => number;
  /** Names the group of a row: "Firing". The groups stand in the order their first rows come. Each opens with its head, which folds it, and a sort is one inside each. */
  group?: (row: T) => string;
  /** By the name of the group: `{ Firing: { tone: "bad" }, Quiet: { tone: "good", isFolded: true } }`. */
  heads?: Readonly<Record<string, GroupHead>>;
  /** Only the first ones, once sorted: the top of a longer list whose page is a link away. */
  most?: number;
  /** How many rows the very first wait has, when nothing is known of the last time. */
  first?: number;
  /** Rows of 51 px, when they hold a drawing. */
  tall?: boolean;
  /** Rows of 44 px, when a bar in each compares them. */
  bars?: boolean;
  /** Rows of 35 px, for a list whose blocks under it are to be seen as well. */
  snug?: boolean;
  /** Rows of 30 px, for a long list under a drawing that has most of the page. */
  low?: boolean;
  /** Its first cell says two things of each row, one under the other. `drawn`: a line of words over a drawing, `<OneLine>`. */
  pair?: boolean | "drawn";
  /** Rows of one line and 24 px, in mono, with a hairline between them: logs. A wrong one has no ground: its level says it. */
  dense?: boolean;
  /** The day of a row. Where it changes a quiet line says it. */
  dayOf?: (row: T) => string;
  /** As tall as its rows, for a short list in a block. Otherwise it fills its container and scrolls. */
  fit?: boolean;
  /** Without heads, for two or three columns that speak for themselves. */
  bare?: boolean;
  /** Several rows can be picked, for what is done to all of them at once: a box in the margin of each. `usePicks`. Not on a phone. */
  picks?: Picks<T>;
  /** Those that have just arrived, from `useArriving`: the ground of each is lit in the colour of its state, and goes out. */
  fresh?: Fresh;
  /** The last row is near: time to ask for more. */
  onEnd?: () => void;
  /** The reader went down the list, or is back at its top: `isReading` of `useArriving`. */
  onAway?: (isAway: boolean) => void;
  /** For the row under the pointer and the one you are on: two quiet IconButtons at most, the second being More. */
  actions?: (row: T) => ReactNode;
  /** The question its rows are the answer of: when none comes, it says so in their place. */
  of?: Asked<unknown>;
  /** What to say when there is nothing: "No run in this period", or an <Empty> with its button. */
  empty: ReactNode;
  defaultSort?: { column: string; desc: boolean };
  /** The rows are only the first of many, and whoever sends them sorts them: what the heads say, and what a press on one asks. */
  sort?: { column: string; desc: boolean };
  onSort?: (next: { column: string; desc: boolean } | undefined) => void;
}) {
  const isEmpty = found?.length === 0;
  const past = isEmpty && !fit && before?.rows.length ? before : undefined;
  const rows = past ? past.rows : found;
  const says = past?.says;
  const group = useMemo(() => (says === undefined ? groupOf : () => says), [says, groupOf]);
  const [shownRow, onSelect, onOpen, isBad, picks, onEnd] = past ? ([past.onOpen ? null : chosen, past.onOpen ? undefined : select, past.onOpen ?? enter, undefined, undefined, undefined] as const) : ([chosen, select, enter, wrong, picking, more] as const);
  const base = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const [sorting, setSorting] = useState<SortingState>(defaultSort ? [{ id: defaultSort.column, desc: defaultSort.desc }] : []);
  const asked = sort ? [{ id: sort.column, desc: sort.desc }] : [];
  const [hovered, setHeld] = useState<string | null>(null);
  const setHovered = (id: string | null) => { setHeld(id); onPoint?.(id); };
  // Without a rail to follow, the row the keyboard is on is the business of the table alone.
  // Back from what a row opened: it is still the row you are on, and the keys go on from there.
  const [reached, setReached] = useState(() => (onSelect ? null : leftOn(label)));
  const returned = useRef(reached !== null);
  const placed = useRef(false);
  const isAway = useRef(false);
  const open = onOpen && ((id: string) => { leave(label, id); onOpen(id); });
  const selected = onSelect ? shownRow : (reached ?? shownRow);
  const reach = onSelect ?? (onOpen && setReached);
  const [phone, wide, room] = [useNarrow(), useWide(), useRoom(scroller)];
  const { shown, tight } = useMemo(() => (phone ? { shown: columns.filter(({ meta }) => meta?.phone !== false), tight: true } : fitting(columns.filter(({ meta }) => wide || !meta?.roomy), room)), [columns, phone, wide, room]);
  const table = useTable({ features, columns: shown, data: rows ?? NOTHING, getRowId: rowId, manualSorting: onSort !== undefined, state: { sorting: onSort ? asked : sorting }, onSortingChange: (next) => {
    if (!onSort) return setSorting(next);
    const [first] = typeof next === "function" ? next(asked) : next;
    onSort(first && { column: first.id, desc: first.desc });
  } });
  const sorted = table.getRowModel().rows;
  const all = useMemo(() => (most === undefined ? sorted : sorted.slice(0, most)), [sorted, most]);
  // Folded or opened by a hand, for as long as the page is here.
  const [turned, setTurned] = useState<readonly string[]>([]);
  const isFolded = useCallback((name: string) => (said?.[name]?.isFolded ?? false) !== turned.includes(name), [said, turned]);
  /** What is drawn, in order. The rows of a folded group are not there, for the keys either. */
  const { model, lines, counts } = useMemo(() => {
    const drawn: { model: typeof all; lines: Item[]; counts: Record<string, number> } = { model: [], lines: [], counts: {} };
    let day: string | undefined;
    const add = (row: (typeof all)[number]) => {
      const its = dayOf?.(row.original);
      if (day !== undefined && its !== day) drawn.lines.push({ is: "day", says: its! });
      day = its;
      drawn.lines.push(drawn.model.length);
      drawn.model.push(row);
    };
    if (!group) { all.forEach(add); return drawn; }
    // A sort is one inside each group: they keep their order, and their rows.
    const under = new Map((rows ?? []).map((row) => [group(row), [] as typeof all]));
    for (const row of all) under.get(group(row.original))?.push(row);
    for (const [name, its] of under) {
      if (!its.length) continue;
      drawn.lines.push(name);
      drawn.counts[name] = its.length;
      if (!isFolded(name)) its.forEach(add);
    }
    return drawn;
  }, [all, rows, group, isFolded, dayOf]);
  /** How many are in it, when it is known: what is here may be the first of many. */
  const countOf = (name: string) => said?.[name]?.count ?? (past || onEnd || most !== undefined ? undefined : counts[name]);
  const tints = useMemo(() => isBad !== undefined && (dense || tells(model.map(({ original }) => isBad(original) === true))), [model, isBad, dense]);
  const at = model.findIndex((row) => row.id === selected);
  // Too narrow for its columns, a rail beside it or a small window: laid as on a phone, the second line too.
  const two = !dense && tight && shown.some(({ meta }) => isAcross(meta?.phone));
  const height = useSyncExternalStore(watchTouch, dense ? heights.line : pair === "drawn" ? heights.drawn : two || (pair && !tall) ? heights.two : tall ? heights.tall : bars ? heights.bar : snug ? heights.snug : low ? heights.dense : heights.row, () => 0) || 36;
  /** Its second line would be empty. */
  const isSingle = (row: Row<Features, T>) => two && row.getAllCells().every((cell) => { const { phone: place } = layoutOf(cell.column); return !isAcross(place) || (place === "below" && !cell.getValue()); });
  const headed = useSyncExternalStore(watchTouch, heights.head, () => 0) || 32;
  const named = useSyncExternalStore(watchTouch, heights.dense, () => 0) || 30;
  const isCards = use(Apart) && Boolean(group);
  // The names of the columns would stand alone over the first group.
  const bare = isBare || isCards;
  const between = useSyncExternalStore(watchTouch, isCards ? heights.between : () => 0, () => 0);
  // The heads are inside what scrolls, above the first row: a row that is brought into view must count them.
  const above = bare ? 0 : headed;
  // Where the names of the groups stand among the rows: the next wait keeps their places.
  const opened = useMemo(() => lines.flatMap((one, index) => (typeof one === "string" ? [index] : [])).filter((index) => index < 40), [lines]);
  const line = at < 0 ? -1 : lines.indexOf(at);
  const virtual = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => { const one = lines[index]; return typeof one === "string" ? named + (index ? between : 0) : height; },
    getItemKey: (index) => { const one = lines[index]; return typeof one === "number" ? (model[one]?.id ?? index) : typeof one === "object" ? `day ${one.says}` : `group ${one}`; },
    overscan: 12,
    scrollMargin: above,
    scrollPaddingStart: above,
    // The row you are on stays in the page even out of view: a screen reader and the Tab key still find it.
    rangeExtractor: (range) => (line < 0 ? defaultRangeExtractor(range) : [...new Set([...defaultRangeExtractor(range), line])].toSorted((a, b) => a - b)),
  });

  /** To the middle, from a whole line on: none is cut in two under the heads. */
  const toMiddle = useCallback((index: number) => {
    const [[middle = 0] = [], [lowest = 0] = []] = [virtual.getOffsetForIndex(index, "center"), virtual.getOffsetForIndex(index, "end")];
    const first = virtual.getVirtualItemForOffset(middle + above);
    // The last ones have less than a line of room under them.
    if (first && first.start - above >= lowest) virtual.scrollToIndex(first.index, { align: "start" });
    else virtual.scrollToIndex(index, { align: "end" });
  }, [virtual, above]);

  // The first time there are rows, the one that was chosen is in view: by a link, or on the way back.
  useEffect(() => {
    if (placed.current || !lines.length) return;
    // One that was asked for and is not here yet may come with other rows.
    if (line < 0) return void (placed.current = shownRow === null);
    placed.current = true;
    if (returned.current) scroller.current?.focus({ preventScroll: true });
    if (!fit && above + (line + 1) * height > (scroller.current?.clientHeight ?? 0)) toMiddle(line);
  }, [lines, line, fit, toMiddle, shownRow, above, height]);

  const items = virtual.getVirtualItems();
  /** The last of its group. */
  const endsAt = (index: number) => typeof lines[index + 1] === "string" || index === lines.length - 1 || undefined;
  const last = items.findLast(({ index }) => index !== line)?.index ?? 0;
  // More of a group that is folded would change nothing, and be asked for without end.
  const isLastFolded = typeof lines.at(-1) === "string";
  useEffect(() => { if (lines.length > 0 && !isLastFolded && last >= lines.length - 60) onEnd?.(); }, [last, lines.length, isLastFolded, onEnd]);

  const isInView = (index: number) => { const { scrollTop = 0, clientHeight = 0 } = scroller.current ?? {}; const top = index * height; return top >= scrollTop && top + height + above <= scrollTop + clientHeight; };
  const order = () => model.map(({ original }) => original);
  const move = (to: number) => {
    const index = Math.max(0, Math.min(model.length - 1, to));
    const row = model[index];
    if (!row || !reach) return;
    reach(row.id);
    virtual.scrollToIndex(lines.indexOf(index));
  };
  useImperativeHandle(ref, () => ({ focus: () => scroller.current?.focus({ preventScroll: true }), top: () => { if (scroller.current) scroller.current.scrollTop = 0; }, step: (by) => move(at + by), here: () => { if (line >= 0 && !isInView(line)) toMiddle(line); } }));
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
    if (picks?.press(event, at < 0 ? undefined : model[at]!.original, order)) return event.preventDefault();
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 0) / height) - 2);
    const steps: Record<string, () => void> = {
      ArrowDown: () => move(at + 1),
      ArrowUp: () => move(at - 1),
      j: () => move(at + 1),
      k: () => move(at - 1),
      PageDown: () => move(at + page),
      PageUp: () => move(at - page),
      Home: () => move(0),
      End: () => move(model.length - 1),
      Enter: () => at >= 0 && open?.(model[at]!.id),
    };
    const step = steps[event.key];
    if (!step) return;
    event.preventDefault();
    step();
  };

  useArrival(scroller, { waiting: rows === undefined });
  // Nothing found is no shape to wait in, but for a block of a page: it stays as low as it was.
  useLastTime(onPage(`rows ${label}`), past ? undefined : model.length ? Math.min(model.length, 40) : fit && rows ? 0 : undefined);
  useEffect(() => { if (model.length && !past) keepTime(onPage(`groups ${label}`), opened); }, [label, model.length, opened, past]);
  const known = lastTime(onPage(`rows ${label}`)) ?? first;
  /** Nothing will come: it is a picture of the list. */
  const { rests } = use(Awaited);
  const awaited = Math.max(1, Math.min(most ?? 40, known));

  const heads = table.getHeaderGroups()[0]?.headers ?? [];
  const isUnder = (layout: Layout) => (two && isAcross(layout.phone) ? layout.phone : undefined);
  const widths = heads.filter((head) => !isUnder(layoutOf(head.column))).map((head) => {
    const layout = layoutOf(head.column);
    return tight ? (layout.phone || (layout.width ?? "minmax(0, 1fr)")) : trackOf(layout);
  });
  // The widths of a phone are said for its margins: those of a block are 4 px wider.
  if (tight && !phone) for (const end of new Set([0, widths.length - 1])) widths[end] = widths[end]!.replace(/^(\d+)px$/, (_, px: string) => `${Number(px) + 4}px`);
  const tracks = { gridTemplateColumns: widths.join(" ") };
  /** On a phone no bar is drawn, and there is nothing to give. */
  const tracksOf = (row: Row<Features, T>) => (tight || !heads.some((head) => layoutOf(head.column).without) ? tracks : { gridTemplateColumns: heads.map((head, column) => (row.getValue(head.column.id) == null && layoutOf(head.column).without) || widths[column]).join(" ") });
  const layouts = heads.map((head) => ({ ...layoutOf(head.column), under: isUnder(layoutOf(head.column)) }));
  const isPicking = picks !== undefined && picks.picked.size > 0;
  const toCome = !rows && (fit && known === 0 ? <EmptyToCome /> : <Loading lines={awaited} groups={lastTime<number[]>(onPage(`groups ${label}`)) ?? (group ? [0] : [])} columns={layouts} tracks={tracks} />);
  const none = isEmpty && <Place value="block">{typeof empty === "string" ? <Empty>{empty}</Empty> : empty}</Place>;
  return (
    <>
    {/* A short list is as high as what it says. A long one keeps the height of the page, under it. */}
    {!fit && none}
    <div ref={scroller} data-piece="table" className={css.table} data-fit={fit || undefined} data-tall={tall || undefined} data-bars={bars || undefined} data-snug={snug || undefined} data-low={low || undefined} data-pair={pair || undefined} data-dense={dense || undefined} data-two={two || undefined} data-tight={tight || undefined} data-cards={isCards || undefined} data-picks={picks?.on ? (isPicking ? "some" : "") : undefined} data-press={onSelect || onOpen ? "" : undefined} role="grid" aria-label={label} aria-rowcount={rows ? model.length + 1 : -1} aria-busy={!rows && !rests} aria-activedescendant={at < 0 ? undefined : `${base}${selected}`} tabIndex={0} onKeyDown={onKeyDown} onBlur={({ currentTarget, relatedTarget }) => { if (!currentTarget.contains(relatedTarget)) setReached(null); }} onScroll={onAway && (({ currentTarget }) => { const now = currentTarget.scrollTop > 4; if (now !== isAway.current) { isAway.current = now; onAway(now); } })}>
      <div className={css.sheet} role="presentation">
        <div className={css.head} role="row" aria-rowindex={1} data-bare={bare || undefined} hidden={fit && (isEmpty || (!rows && known === 0))} style={tracks}>
          {heads.map((head, column) => {
            const sorted = head.column.getIsSorted();
            const { header } = head.column.columnDef;
            const said = typeof header === "string" ? headIn(header) : <table.FlexRender header={head} />;
            // A head that is only heard is no place to stop at with the Tab key.
            const sortable = !bare && head.column.getCanSort() && header !== "";
            return (
              <div key={head.id} role="columnheader" className={css.cell} data-under={isUnder(layoutOf(head.column))} data-align={layoutOf(head.column).align} aria-sort={sortable ? (sorted ? (sorted === "asc" ? "ascending" : "descending") : "none") : undefined}>
                {column === 0 && picks && <PickAll of={picks} />}
                {sortable ? (
                  <button type="button" className={css.sort} data-sorted={sorted || undefined} onClick={head.column.getToggleSortingHandler()}>
                    {said}
                    {sorted && <Icon name="chevron" size={12} />}
                  </button>
                ) : bare && header !== "" ? (
                  <Hidden>{said}</Hidden>
                ) : header === "" ? (
                  // Nothing is written over a drawing or a tag. Who cannot see it hears what the column is.
                  <Hidden>{`${head.column.id.charAt(0).toUpperCase()}${head.column.id.slice(1)}`}</Hidden>
                ) : (
                  said
                )}
              </div>
            );
          })}
        </div>
        {of ? <Answer of={of} waiting={toCome}>{() => toCome}</Answer> : toCome}
        <div className={css.body} role="rowgroup" style={{ height: virtual.getTotalSize() }} onPointerLeave={() => setHovered(null)}>
          {items.map((item, nth) => {
            const one = lines[item.index];
            const place = `translateY(${item.start - above}px)`;
            if (typeof one === "string") return (
              <div key={item.key} className={css.group} role="row" data-comes="" data-first={item.index === 0 || undefined} data-ends={endsAt(item.index)} style={{ "--turn": Math.min(nth, 10), transform: place } as CSSProperties}>
                <span role="gridcell"><GroupBand name={one} count={countOf(one)} tone={past ? "quiet" : said?.[one]?.tone} note={said?.[one]?.note} act={said?.[one]?.act} isOpen={!isFolded(one)} onPress={() => setTurned((now) => (now.includes(one) ? now.filter((name) => name !== one) : [...now, one]))} /></span>
              </div>
            );
            if (typeof one === "object") return <div key={item.key} className={css.day} role="row" style={{ transform: place }}><span role="gridcell">{one.says}</span></div>;
            const row = one === undefined ? undefined : model[one];
            if (!row) return null;
            const here = row.id === selected;
            const bad = isBad?.(row.original);
            const arrived = fresh?.get(row.id);
            const isLit = arrived !== undefined && performance.now() - arrived < LIT;
            return (
              <div
                key={item.key}
                id={`${base}${row.id}`}
                className={css.row}
                role="row"
                data-comes=""
                aria-rowindex={(one ?? 0) + 2}
                aria-selected={here}
                data-single={isSingle(row) || undefined}
                data-last={item.index === lines.length - 1 || undefined}
                data-ends={endsAt(item.index)}
                data-bad={(tints && bad) || undefined}
                data-fresh={isLit ? (bad === true ? "bad" : bad || "") : undefined}
                style={{ ...tracksOf(row), "--share": share && `${share(row.original, sorting[0]?.id) * 100}%`, "--turn": Math.min(nth, 10), transform: place } as CSSProperties}
                onPointerEnter={(event) => event.pointerType === "mouse" && setHovered(row.id)}
                // Words that were just selected in it are to be copied.
                onClick={() => { if (!getSelection()?.toString()) (onSelect ?? open)?.(row.id); }}
                onDoubleClick={() => onSelect && open?.(row.id)}
              >
                {isLit && <Lit at={arrived} />}
                <Cells row={row} layouts={layouts} box={picks && <PickBox of={picks} row={row.original} order={order} />} />
                {/* Over the end of the row that is pointed at or reached: every row ends where its header does. */}
                {actions && <div role="gridcell" className={css.actions} onClick={(event) => event.stopPropagation()}>{(here || row.id === hovered) && actions(row.original)}</div>}
              </div>
            );
          })}
        </div>
      </div>
      {fit && none && <div role="row"><span className={css.none} role="gridcell">{none}</span></div>}
    </div>
    </>
  );
}

/** The light under a row that has just arrived. Drawn again after a scroll, it goes on from where it was. */
function Lit({ at }: { at: number }) {
  const [since] = useState(() => performance.now() - at);
  return <i className={css.lit} aria-hidden="true" style={{ animationDelay: `-${since}ms` }} />;
}

const NOTHING: never[] = [];
type Across = "under" | "below" | "over";
const isAcross = (phone: Layout["phone"]): phone is Across => phone === "under" || phone === "below" || phone === "over";

/** The row that was opened from each step of the browser's history, for the way back. */
const left = new Map<string, string>();
const stepAt = (label: string) => `${(history.state as { __TSR_key?: string } | null)?.__TSR_key ?? ""} ${label}`;
const leave = (label: string, id: string) => { left.set(stepAt(label), id); };
const leftOn = (label: string) => left.get(stepAt(label)) ?? null;

/** The width of its place, as it changes. 0 until it is known. */
function useRoom(scroller: RefObject<HTMLDivElement | null>) {
  const [room, setRoom] = useState(0);
  // Known before the first image: a column there is no room for is never drawn, and never leaves.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    setRoom(box.clientWidth);
    const seen = new ResizeObserver(() => setRoom(box.clientWidth));
    seen.observe(box);
    return () => seen.disconnect();
  }, [scroller]);
  return room;
}

/** The least a column takes: the first length of its track. A name that could shrink to nothing keeps a few letters. */
const trackOf = ({ width = "minmax(0, 1fr)" }: Layout) => width.replace("minmax(0,", "minmax(96px,");
const leastOf = (layout: Layout) => Number.parseFloat(/[\d.]+(?=px)/.exec(trackOf(layout))?.[0] ?? "96");

/** The columns there is room for: those a phone does without go one by one, the last first. */
export function fitting<C extends { meta?: Layout }>(columns: C[], room: number): { shown: C[]; tight: boolean } {
  const least = (some: C[]) => some.reduce((sum, { meta }) => sum + leastOf(meta ?? {}), 0);
  let shown = columns;
  while (room > 0 && least(shown) > room) {
    const last = shown.find(({ meta }) => meta?.spare) ?? shown.findLast(({ meta }) => meta?.phone === false);
    if (!last) return { shown, tight: true };
    shown = shown.filter((one) => one !== last);
  }
  return { shown, tight: false };
}

const layoutOf = <T extends object>(column: Column<Features, T, unknown>): Layout => column.columnDef.meta ?? {};

/** What a column draws. A figure that comes as text, "409 ms", has its unit in grey, and a name of code its inks. */
function Drawn<T extends object>({ cell }: { cell: ReturnType<Row<Features, T>["getAllCells"]>[number] }) {
  const draw = cell.column.columnDef.cell;
  const drawn = (typeof draw === "function" ? draw(cell.getContext()) : draw) as ReactNode;
  if (typeof drawn !== "string") return drawn;
  return layoutOf(cell.column).align === "end" ? <Amount>{drawn}</Amount> : <Line>{drawn}</Line>;
}

type Placed = Layout & { under?: Across };
/** The last cell of a row that opens: a chevron, and what it opens on the row you are on. The keys have Enter for it, so it is no stop of its own. */
export function RowEnd({ render, children }: { /** The router's link: a new tab too. */ render: ReactElement; children: ReactNode }) {
  return useRender({ render, props: { className: css.end, tabIndex: -1, onClick: (event: MouseEvent) => event.stopPropagation(), children: <><span>{children}</span><Icon name="chevron" size={16} /></> } });
}

function Cells<T extends object>({ row, layouts, box }: { row: Row<Features, T>; layouts: readonly Placed[]; box?: ReactNode }) {
  return row.getAllCells().map((cell, column) => (
    <div key={cell.id} role="gridcell" className={css.cell} data-under={layouts[column]?.under} data-align={layoutOf(cell.column).align} data-quiet={layoutOf(cell.column).quiet} data-opens={layoutOf(cell.column).opens}>
      {column === 0 && box}
      <Drawn cell={cell} />
    </div>
  ));
}

/** The rows to come, in the real columns, as many as last time. Never one figure or one name that is not true: only their places. */
function Loading({ lines, groups = [], columns, tracks }: { lines: number; /** Which of the lines are the names of groups. */ groups?: readonly number[]; columns: readonly Placed[]; tracks: { gridTemplateColumns: string } }) {
  return (
    <div className={css.toCome} aria-hidden="true" data-wait="">
      {Array.from({ length: lines + groups.filter((at) => at < lines + groups.length).length }, (_, row) => groups.includes(row) ? <div key={row} className={css.group} data-to-come="" data-first={row === 0 || undefined}><Hole w={72} /></div> : (
        <div key={row} className={css.waiting} data-ends={groups.includes(row + 1) || undefined} style={tracks}>
          {columns.map(({ align, waits, under }, column) => <span key={column} className={css.cell} data-under={under} data-align={align}>{placeOf(waits ?? (align === "end" ? "figure" : column === 0 ? "name" : "word"), row * 23 + column * 31)}</span>)}
        </div>
      ))}
      <Light rank={1} />
    </div>
  );
}

/** `n` only makes two rows differ, the same way every time. */
function placeOf(waits: NonNullable<Layout["waits"]>, n: number) {
  if (waits === "nothing") return null;
  if (waits === "drawn") return <OneLine name={<Hole w={90 + (n % 60)} />} count={<Hole w={36} />} figure={<Hole w={44} />}><Bars waiting /></OneLine>;
  if (waits === "pair") return <span className={css.pair}><Hole w={150 + (n % 90)} /><Hole w={90 + (n % 60)} /></span>;
  if (waits === "bar") return <Hole w="100%" as="bar" />;
  if (waits === "figure") return <Hole w={40} />;
  if (waits === "compared") return <ComparedToCome />;
  if (waits === "word") return <Hole w={48 + (n % 25)} />;
  const name = <Hole w={`${38 + (n % 37)}%`} />;
  return waits === "call" ? <span className={css.call}><Hole w={30} />{name}</span> : name;
}

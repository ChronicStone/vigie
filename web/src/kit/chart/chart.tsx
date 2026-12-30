import { use, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Read } from "../ident.tsx";
import { writeAmount } from "../unit.tsx";
import { Hole, keepTime, lastTime, markOf, onPage, useArrival, whenNear, Wire } from "../arrive.tsx";
import { Hidden } from "../kit.tsx";
import { readName } from "../names.ts";
import { Quiet } from "../answer.ts";
import { useBlockAside } from "../sheet.tsx";
import { bucketAt, bucketize, highest, isCounted, touching, untilOver, type Buckets, type Combine, type Values } from "./buckets.ts";
import css from "./chart.module.css";
import { compact, compactTick, moment } from "./format.ts";
import { sayEvent, useChartGroup } from "./group.tsx";
import { courseOf, drawnOf, layOut, Marks, NUMBER, peakOf, Scale, stacked, type Layout, type Size } from "./marks.tsx";
import { bucketSize, type Span } from "./scale.ts";
import { toneStyle } from "./tone.ts";

/** 1: what the chart is about. 2: beside it. 3: in the background. 4: a part of a count. 5 to 8: more lines side by side. warn: to be seen, and not a failure. bad: what went wrong. Never a colour, always a meaning. */
export type Tone = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | "warn" | "bad";

export interface ChartSeries {
  id: string;
  label: string;
  tone: Tone;
  values: Values;
  /** Shades down to the baseline. For the one line the chart is about. */
  fill?: boolean;
  /** Over the whole period, for what cannot be added up, such as a p95: its legend says it until a moment is read. */
  whole?: number | null;
  /** Only its figure, until its legend is pointed at or pressed: one p99 of thirty seconds would flatten the other lines. */
  aside?: boolean;
  /** The parts are all of it: they are drawn in dots under its line, the last of them on the ground, and the legend names them from there, without their figures and without the whole. */
  sum?: boolean;
  /** Its figure is the one its block opens on: the legend does not say it again. */
  told?: boolean;
  /** Beside bars: how many there are, not how many came. A line over them, on their scale: what waits, over what went through. */
  level?: boolean;
}

export interface ChartProps {
  /** Said, not drawn: the header of its block has the name. */
  title: string;
  /**
   * Every line is stepped. line: a duration, the average of what one step covers. steps: a level, the last of it, like a queue.
   * count: what adds up. Its first series is the whole, the others are parts of it, one over the other, the last on the ground.
   * bars: what adds up, one bar for each length of time, with the parts on top: sent and refused, under a limit.
   */
  kind?: "line" | "steps" | "count" | "bars";
  series: readonly ChartSeries[];
  /** Time of the first value, then one value every `step` milliseconds. */
  start: number;
  step: number;
  /** How several values become one mark when there is no room for each. */
  combine?: Combine;
  /** bars: no series is the whole. They are parts of it, the first on the ground. */
  parts?: boolean;
  /** bars: how long each one is, when the page says it: "Runs per hour". */
  every?: number;
  /** The same hours of another day, on the same steps: one line, the whole for a count. `name` says which day. */
  before?: { name: string; values: Values };
  format?: (value: number) => string;
  /** The value axis, where a unit fits. */
  formatTick?: (value: number) => string;
  /** Fixes the top of the axis, for a percentage. */
  max?: number;
  /** Each line of the axis is ten times the one under it: for lines that have no common size, such as the time of a page and of a report. */
  tens?: boolean;
  /** `passed`: it is over it now, and this is what is wrong. `onMove`: a hand pulls it, or the arrow keys, and `round` keeps it readable. `was`: where it still is, while it is being moved. */
  limit?: { value: number; label: string; was?: number; passed?: boolean; onMove?: (value: number) => void; round?: (value: number) => number };
  /** When it was wrong: the curve is red there. With a limit only what is past it is, and the two furthest are said. */
  wrong?: readonly Span[];
  /** The period that was asked, where the chart is of a longer one: a frame stands around it. */
  framed?: Span;
  /** The least height of the plot. It grows with its container, and a legend that has no room in the header takes its lines from it: how many there are is known only with the answer. */
  height?: number;
  /** count, in a few pixels: the highest touches the top with its words beside it, its parts are blocks on the ground, and dots stand only where there is more than usual. */
  low?: boolean;
  /** false: under a figure that says how much, from edge to edge: its highest touches the first of four lines. */
  axes?: boolean;
  /** Its figure is already above it: the header does not say it again. */
  quiet?: boolean;
  /** It ends where the text of its block does, not on its edge: it is about the period itself, and is read to its last step. */
  inset?: boolean;
  /** Which events are drawn, each as a dashed line with its name: what went wrong. "all": each of them, where the page is about them. The others are said under the cursor only. */
  names?: boolean | "all";
  /**
   * Several lines on one plot are a hedge: this one is read, in full and over the others, which stand behind it, in 42 steps at most, and its highest is said.
   * `onPoint`: the mouse is on a line, or has left them all.
   */
  lead?: { id: string; onPoint?: (id: string | null) => void };
  /** A click on a moment, or Enter: open what is behind it. */
  onOpen?: (span: Span) => void;
  waiting?: false;
}

/** What is known of a chart before its answer: enough to stand at its size, with its hours, its lines and the names of its series. */
interface ChartToCome extends Pick<ChartProps, "title" | "kind" | "height" | "low" | "axes" | "quiet" | "inset" | "names"> {
  waiting: true;
  before?: Pick<NonNullable<ChartProps["before"]>, "name">;
  series?: readonly Pick<ChartSeries, "id" | "label" | "tone">[];
}
const ONE: ChartToCome["series"] = [{ id: "one", label: "", tone: 1 }];
const NOTHING: Values = [];

const COMBINE = { line: "mean", steps: "last", count: "sum", bars: "sum" } as const;
/** Under this a curve says nothing more. */
const LEAST = 120;
/** Lines that cross can be followed up to so many steps. */
const FOLLOWED = 42;
/** How near a line the mouse is on it. */
const NEAR = 16;
/** Pixels one mark needs before it can be told from the next. */
const ROOM = { line: 8, steps: 4, count: 5, bars: 9 } as const;

export function Chart(props: ChartProps | ChartToCome) {
  const lines = props.waiting ? (props.series ?? ONE) : null;
  const empty = useMemo(() => lines?.map((one) => ({ ...one, values: NOTHING })), [lines]);
  return <Plot {...(props.waiting ? { ...props, before: props.before && { ...props.before, values: NOTHING }, series: empty!, start: 0, step: 60_000 } : props)} waiting={props.waiting ?? false} />;
}

function Plot({ waiting, ...props }: Omit<ChartProps, "waiting"> & { waiting: boolean }) {
  // The thing did nothing in the period: its axis stands with its hours and its zero, and no dots say that more comes.
  const isComing = use(Quiet) === null && waiting;
  const { title, kind = "line", series, start, step, before, format = compact, formatTick = props.format ?? compactTick, height = 200, low = false, axes = true, names = false, quiet = false, inset = false, limit, wrong, framed, tens = false, parts = false, every = 0, lead, onOpen } = props;
  const combine = props.combine ?? COMBINE[kind];
  const { clock, period: [asked, until], guessed, events, now, zoomed, zoom } = useChartGroup();
  const frame = useSyncExternalStore(clock.onFrame, () => clock.frame, () => clock.frame);
  const aside = useBlockAside();
  const adds = kind === "count" || kind === "bars";
  const isLed = lead !== undefined && !adds;
  const id = useId();
  const [size, setSize] = useState<Size | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const alone = series.length > 1 || lead ? (lead?.id ?? hovered ?? pinned) : null;

  // While the limit is held the scale stays still, or the line would run away from the hand.
  const [still, setStill] = useState<number>();
  const max = still ?? props.max;

  const plot = useRef<HTMLDivElement>(null);
  const legendRef = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    const node = plot.current!;
    const measure = () => {
      const { width, height } = node.getBoundingClientRect();
      if (width > 0) setSize((was) => (was?.width === width && was.height === height ? was : sizeOf(node, width, height)));
    };
    const observer = new ResizeObserver(measure);
    const away = whenNear(node, () => {
      observer.observe(node);
      measure();
      void document.fonts.ready.then(() => setSize((was) => was && { ...was }));
    });
    return () => { away(); observer.disconnect(); };
  }, []);

  // Several lines over each other need more of it, a bare one under a figure less.
  const room = adds ? ROOM[kind] : !axes ? 4 : series.length > 1 && !lead ? ROOM.line : ROOM[kind];
  const length = every || bucketSize(step, (frame.to[1] - frame.to[0]) * Math.max(room / Math.max(80, size?.width ?? 600), lead && !framed ? 1 / FOLLOWED : 0));
  const isCut = start < asked;
  const over = Math.min(now ?? Infinity, until);
  const buckets = useMemo(() => {
    const all = bucketize(untilOver(series.map((one) => one.values), start, step, combine, combine === "most" && now !== undefined ? undefined : over, isCut), start, step, length, combine);
    levelled(all, series, start, step);
    if (isCounted(combine) && now !== undefined) all.partial = all.partial.map((part, i) => part || all.origin + (i + 1) * length > Math.max(now, start + step));
    // A line through a count that misses some of its points would fall at the edge. A bar says it is incomplete instead.
    return isCounted(combine) && !adds ? { ...all, values: all.values.map((values) => values.map((value, i) => (all.partial[i] ? null : value))) } : all;
  }, [series, start, step, length, combine, adds, now, over, isCut]);
  const past = useMemo(() => (before ? bucketize([before.values], start, step, length, combine) : null), [before, start, step, length, combine]);

  const shown = alone === null ? null : series.findIndex((one) => one.id === alone);
  const isDrawn = (i: number) => !series[i]?.aside || shown === i;
  const top = (span: Span) => {
    const on = touching(buckets, span);
    const seen = buckets.values.map((values, i) => (isDrawn(i) ? values : []));
    const tall = parts ? stacked(seen, series) : seen;
    const own = Math.max(highest(tall, on), (limit?.value ?? 0) * (limit?.onMove ? 1.15 : 1));
    // What it is compared with is drawn whole too.
    return past ? Math.max(own, highest(past.values, on)) : own;
  };
  // Where something else is read, a limit or what went wrong, the highest says nothing more.
  const readAt = isLed ? shown : series[0]?.tone === 1 && (kind === "count" || series.length === 1) && !shown ? 0 : null;
  const range = drawnOf(buckets, frame.view, size?.width ?? 600);
  const most = readAt !== null && !limit && !wrong?.length ? peakOf(buckets.values[readAt] ?? NOTHING, range, isLed) : null;
  const peakAt = buckets.origin + (most?.index ?? 0) * length;
  const peak = most && { ...most, from: peakAt, to: peakAt + length, when: moment(peakAt, length, frame.view, false), much: format(most.value), near: (from: number, to: number) => highest([buckets.values[readAt ?? 0]!], touching(buckets, [from, to])) };
  // Orders cannot be cut, dollars can.
  const inOnes = buckets.values.every((values) => values.every((value) => value == null || Number.isInteger(value)));
  const lowest = tens ? Math.min(...buckets.values.flatMap((values) => values.filter((value) => value != null && value > 0) as number[])) : undefined;
  // Its wait keeps as much room for the numbers as they had the last time.
  const numbered = `numbers ${title}`;
  const rowed = `rows ${title}`;
  const layout = size && layOut({ lowest: lowest !== undefined && Number.isFinite(lowest) ? lowest : undefined, size, inset, frame, low, axes, names, room: isComing ? (lastTime(numbered) ?? NUMBER) : undefined, rows: isComing ? (lastTime(rowed) ?? 0) : undefined, peak: waiting || isLed ? null : peak, waits: series.some(({ level }) => level), whole: kind !== "line" && inOnes, events, max, formatTick, now, highest: [top(frame.from), top(frame.to)] });
  const taken = axes && !waiting && layout ? layout.left - size.edge - 8 : 0;
  // Until the font is here its letters have another width: that one is not kept. It comes without anything else changing, so each image is looked at.
  useEffect(() => { if (document.fonts.status === "loaded" && (taken > NUMBER || (taken && lastTime(numbered)))) keepTime(numbered, taken); });

  const named = waiting ? undefined : layout?.named;
  useEffect(() => { if (named || (named === 0 && lastTime(rowed))) keepTime(rowed, named); });

  const figure = useRef<HTMLElement>(null);
  const main = Math.max(0, series.findIndex((_, i) => isDrawn(i)));
  const drawn = useRef<HTMLDivElement>(null);
  useArrival(figure, { waiting, ready: layout !== null, course: kind === "bars" ? undefined : () => courseOf(buckets.values[main] ?? NOTHING, buckets, layout!, size!, touching(buckets, frame.view)), on: drawn });

  /* The cursor layer. It is moved by hand on every frame of the pointer, never rendered. */
  const hair = useRef<SVGLineElement>(null);
  const column = useRef<SVGRectElement>(null);
  const picked = useRef<SVGRectElement>(null);
  const edges = useRef<SVGPathElement>(null);
  const points = useRef<(SVGRectElement | null)[]>([]);
  const figures = useRef<(HTMLElement | null)[]>([]);
  const tooltip = useRef<HTMLDivElement>(null);
  const paint = useRef(() => {});
  useLayoutEffect(() => {
    paint.current = () => {
      if (!layout || waiting) return;
      const { x, y, base, plotTop, left, right } = layout;
      const { cursor, drag } = clock;
      const [first, last] = touching(buckets, frame.view);
      const index = cursor ? bucketAt(buckets, cursor.at, frame.view) : -1;
      const mine = cursor?.owner === id;
      const at = buckets.origin + index * length;
      const middle = x(at + length / 2);
      const on = index >= 0;

      show(hair.current, on && !adds, { x1: middle, x2: middle, y1: axes ? plotTop : 0, y2: base, "data-mine": mine ? "" : null });
      const edge = Math.max(left, x(at));
      show(column.current, on && adds, { x: edge, y: plotTop, width: Math.max(2, Math.min(right, x(at + length)) - edge), height: base - plotTop, "data-mine": mine ? "" : null });
      const held = drag?.owner === id ? [drag.from, drag.to].toSorted((a, b) => a - b).map(x) : null;
      show(picked.current, held !== null, held && { x: held[0]!, y: plotTop, width: held[1]! - held[0]!, height: base - plotTop });
      show(edges.current, held !== null, held && { d: held.map((side) => `M${side} ${plotTop}V${base}`).join("") });

      const whole: string[] = [];
      buckets.values.forEach((values, i) => {
        let point = index;
        if (!on) for (point = last; point > first && values[point] == null; ) point--;
        const value = values[point];
        const seen = !adds && value != null && on && (shown === null || shown === i) && isDrawn(i);
        show(points.current[i], seen, seen ? { x: Math.round(middle) - 4, y: Math.round(y(value)) - 4 } : null);
        const known = values.slice(first, last + 1).filter((one) => one != null);
        const figure = figures.current[i];
        const said = !on && series[i]!.whole !== undefined ? read(series[i]!.whole) : on || combine !== "sum" || series[i]!.level ? read(value) : known.length ? format(known.reduce((sum, one) => sum + one, 0)) : "No data";
        if (figure) writeAmount(figure, said);
        whole.push(`${series[i]!.label} ${said}`);
      });

      // Before a moment is read it says what the header says. Not while one is on it: with Live it would speak at every tick.
      if (!on && document.activeElement !== plot.current) {
        plot.current!.setAttribute("aria-valuenow", String(frame.to[1]));
        plot.current!.setAttribute("aria-valuetext", whole.join(", "));
      }
      const tip = tooltip.current;
      if (!tip) return;
      const visible = on && mine && !(drag && drag.from !== drag.to);
      tip.toggleAttribute("data-on", visible);
      if (!visible) return;
      const event = events.findLast((one) => Math.abs(one.at - cursor!.at) < Math.max(length, ((frame.view[1] - frame.view[0]) * 6) / (right - left)));
      const label = moment(at, length, frame.view, adds && length > 60_000);
      const facts = series.map((one, i) => `${one.label} ${read(buckets.values[i]![index])}`);
      put(tip, "time", label);
      const note = event ? sayEvent(event) : (isCounted(combine) && buckets.partial[index] ? "Incomplete" : "");
      write(tip, "event", note);
      series.forEach((one, i) => put(tip, one.id, read(buckets.values[i]![index]), lead !== undefined || shown === null || shown === i));
      if (past) put(tip, "before", read(past.values[0]![index]));
      plot.current!.setAttribute("aria-valuenow", String(at));
      plot.current!.setAttribute("aria-valuetext", [label, note, ...facts].filter(Boolean).join(", "));
      const { offsetWidth: width, offsetHeight: tall } = tip;
      const after = adds ? x(at + length) : middle;
      const from = after + 16 + width > size!.width - 8 ? Math.max(8, (adds ? x(at) : middle) - 16 - width) : after + 16;
      const heights = series.map((_, i) => isDrawn(i) && buckets.values[i]![index]).filter((value) => typeof value === "number");
      const beside = heights.length > 0 ? y(Math.max(...heights)) : plotTop;
      tip.style.translate = `${Math.round(from)}px ${Math.round(axes ? Math.max(-4, Math.min(base - tall, beside - tall / 2)) : -tall - 8)}px`;

      function read(value: number | null | undefined) {
        return value == null ? "No data" : format(value);
      }
    };
    paint.current();
  });
  useEffect(() => clock.onCursor(() => paint.current()), [clock]);
  // The legend belongs in the header. It is measured when the width or the lines change, not at every figure, or it would jump under the cursor: once more when the answer comes, whose figures are not as wide as their wait.
  const said = series.map((one) => one.label).join();
  useLayoutEffect(() => {
    const head = aside?.parentElement;
    if (!head || !size || !legendRef.current) return;
    const measure = () => {
      const { paddingLeft, columnGap } = getComputedStyle(head);
      const taken = [...head.children].filter((child) => child !== aside).reduce((sum, child) => sum + child.scrollWidth + parseFloat(getComputedStyle(child).marginRight) + parseFloat(columnGap), 0);
      const names = [...legendRef.current!.children] as HTMLElement[];
      const wanted = names.reduce((sum, name) => sum + name.offsetWidth, (names.length - 1) * parseFloat(getComputedStyle(legendRef.current!).columnGap));
      // It ends as far from the edge of the block as the title begins.
      setFits(head.clientWidth - 2 * parseFloat(paddingLeft) - taken >= wanted);
    };
    measure();
    // What stands beside the title may come later, from another question: a release, a chip.
    const joined = new MutationObserver(measure);
    joined.observe(head, { childList: true });
    return () => joined.disconnect();
  }, [aside, size, said, waiting]);

  // The next wait gives each figure the room it has now.
  const worn = onPage(`legend ${markOf(title)}`);
  const isRead = layout !== null && !waiting;
  useEffect(() => { if (isRead) keepTime(worn, figures.current.map((node) => Math.round(node?.getBoundingClientRect().width ?? 0))); }, [isRead, worn, said]);
  const last = waiting ? lastTime<number[]>(worn) : undefined;

  /* Pointer, touch, keys. */
  const press = useRef<{ x: number; at: number; pull: boolean; hold: number } | null>(null);
  const timeAt = (event: PointerEvent) => layout!.time(event.clientX - plot.current!.getBoundingClientRect().left);
  const lineAt = (event: PointerEvent, at: number) => {
    const [index, high] = [bucketAt(buckets, at, frame.view), event.clientY - plot.current!.getBoundingClientRect().top];
    const near = series.map((one, i) => ({ id: one.id, off: Math.abs((buckets.values[i]![index] == null ? Infinity : layout!.y(buckets.values[i]![index]!)) - high) }));
    return near.filter(({ off }) => off <= NEAR).toSorted((a, b) => a.off - b.off)[0]?.id ?? null;
  };
  const zoomTo = (from: number, to: number) => {
    const [a, b] = [Math.min(from, to), Math.max(from, to)];
    clock.point(null);
    if (b - a >= Math.max(step * 2, (frame.to[1] - frame.to[0]) * 0.02)) zoom([a, b]);
  };
  const open = (at: number) => {
    const index = bucketAt(buckets, at, frame.view);
    if (index >= 0) onOpen?.([buckets.origin + index * length, buckets.origin + (index + 1) * length]);
  };
  const pointer = {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (event.button !== 0 || !layout) return;
      const at = timeAt(event);
      const touch = event.pointerType === "touch";
      // A finger reads the chart. Held still first, it pulls a selection, as the mouse does at once.
      const hold = touch ? window.setTimeout(() => {
        if (!press.current) return;
        press.current.pull = true;
        clock.point(clock.cursor, { from: at, to: at, owner: id });
      }, 380) : 0;
      press.current = { x: event.clientX, at, pull: !touch, hold };
      event.currentTarget.setPointerCapture(event.pointerId);
      clock.point({ at, owner: id });
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      if (!layout) return;
      const at = timeAt(event);
      const held = press.current;
      if (event.pointerType === "mouse" && !held) lead?.onPoint?.(lineAt(event, at));
      const moved = held && Math.abs(event.clientX - held.x) > 4;
      if (moved) clearTimeout(held.hold);
      clock.point({ at, owner: id }, held?.pull && (moved || clock.drag) ? { from: held.at, to: at, owner: id } : null);
    },
    onPointerUp() {
      const held = press.current;
      const { drag, cursor } = clock;
      press.current = null;
      clearTimeout(held?.hold);
      if (drag) zoomTo(drag.from, drag.to);
      else if (held?.pull && cursor) open(cursor.at);
    },
    onPointerCancel() {
      clearTimeout(press.current?.hold);
      press.current = null;
      clock.point(null);
    },
    onPointerLeave(event: PointerEvent<HTMLDivElement>) {
      lead?.onPoint?.(null);
      if (event.pointerType !== "touch" && !press.current) clock.point(null);
    },
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const { cursor, drag } = clock;
    const [from, to] = frame.to;
    const way = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[event.key];
    if (way !== undefined) {
      event.preventDefault();
      const here = cursor?.at ?? to;
      const at = Math.min(to, Math.max(from, buckets.origin + (Math.floor((here - buckets.origin) / length) + 0.5) * length + (Number.isFinite(way) ? way * length : way)));
      clock.point({ at, owner: id }, event.shiftKey ? { from: drag?.from ?? here, to: at, owner: id } : null);
    } else if (event.key === "Enter" && cursor) {
      event.preventDefault();
      if (drag) zoomTo(drag.from, drag.to);
      else open(cursor.at);
    } else if (event.key === "Escape" && (drag || cursor || zoomed)) {
      event.stopPropagation();
      if (!drag && !cursor) zoom(null);
      clock.point(null);
    }
  };

  // What has no figure in the whole period is not named: its name would say "No data".
  const told = series.map((one) => !one.told && !one.sum && (waiting || series.length === 1 || one.whole != null || one.values.some((value) => value != null)));
  const isAll = series[0]?.sum === true;
  // One line beside another day: which is which, and no figure, that stands over the drawing.
  const legend = series.every(({ told }) => told) ? null : before && series.length === 1 ? (
    <div ref={legendRef} className={css.legend} style={toneStyle(series[0]!.tone)}><span><i /><Read>{series[0]!.label}</Read></span><Past>{before.name}</Past></div>
  ) : (
    <div ref={legendRef} inert={waiting} className={css.legend} data-one={series.length === 1 || undefined} onPointerLeave={() => setHovered(null)}>
      {(isAll ? series.toReversed() : series).map((one) => {
        const i = series.indexOf(one);
        return !told[i] ? null : series.length === 1 ? <b key={`${one.id}${waiting}`} ref={(node) => void (figures.current[i] = node)}>{isComing && <Empty w={last?.[i]} />}</b> : (
          <button key={one.id} type="button" style={toneStyle(one.tone)} aria-pressed={pinned === one.id} onPointerEnter={(event) => event.pointerType === "mouse" && setHovered(one.id)} onClick={() => setPinned(pinned === one.id ? null : one.id)}>
            <i data-level={one.level || undefined} />
            <span><Read>{one.label}</Read></span>
            {!isAll && <b key={String(waiting)} ref={(node) => void (figures.current[i] = node)}>{isComing && <Empty w={last?.[i]} />}</b>}
          </button>
        );
      })}
    </div>
  );
  return (
    <figure ref={figure} data-piece="chart" className={css.chart} style={{ minHeight: height + (low ? 12 : axes ? 24 : 0) }} data-axes={axes || undefined} data-low={low || undefined} aria-label={title}>
      {/* Over the plot when the header has no room. One line needs no name: only its figure, and only where there is a header. */}
      {axes && !quiet && (aside && fits ? createPortal(legend, aside) : (aside || series.length > 1 || before) && legend)}
      <div className={css.held}>
      <div ref={plot} className={css.plot} style={{ minHeight: Math.min(height, LEAST) }} {...(waiting ? { "aria-busy": isComing || undefined } : { tabIndex: 0, role: "slider", "aria-label": `${title}, moment read`, "aria-valuemin": frame.to[0], "aria-valuemax": frame.to[1], "aria-valuenow": frame.to[1], "data-open": onOpen ? "" : undefined, ...pointer, onKeyDown, onBlur: () => clock.point(null) })}>
        {layout && <svg className={css.layer} aria-hidden="true"><Scale layout={layout} waiting={isComing} guessed={guessed} /></svg>}
        {layout && isComing && <Wire left={layout.left} right={size.width - layout.right} bottom={size.height - layout.base - 1} tall={layout.base - layout.plotTop} />}
        {layout && !waiting && (
          <>
            <div ref={drawn} className={css.drawn}><svg className={css.layer} data-comes={kind === "bars" ? undefined : "curve"} data-lead={isLed ? "" : undefined} aria-hidden="true">
              <Marks {...{ id, kind, series, range, buckets: { ...buckets, values: buckets.values.map((values, i) => (isDrawn(i) ? values : [])) }, past, layout, shown, limit, wrong, framed, isMin: combine === "min", frame, format, parts, peak, low, leads: isLed }} />
            </svg></div>
            <svg className={css.layer} aria-hidden="true">
              <rect ref={column} className={css.column} />
              <rect ref={picked} className={css.picked} />
              <path ref={edges} className={css.edges} />
              <line ref={hair} className={css.hair} />
              {!adds && series.map((one, i) => <rect key={one.id} ref={(node) => void (points.current[i] = node)} className={css.dot} width={8} height={8} />)}
            </svg>
            <div ref={tooltip} className={css.tip} aria-hidden="true">
              <p><b data-part="time" /><span data-part="event" /></p>
              {series.toReversed().map((one) => <p key={one.id} data-lead={one.id === lead?.id || undefined} style={one.sum ? undefined : toneStyle(one.tone)}>{series.length > 1 && <i />}<Read>{one.label}</Read><b data-part={one.id} /></p>)}
              {past && <p className={css.faint}>{before!.name}<b data-part="before" /></p>}
            </div>
          </>
        )}
      </div>
      {layout && !waiting && limit?.onMove && <Pull limit={limit} onMove={limit.onMove} layout={layout} say={format} onHold={(isHeld) => setStill(isHeld ? layout.top : undefined)} />}
      </div>
      {!waiting && size && <Table {...{ title, series, before, start, step, combine, format }} span={frame.to} />}
    </figure>
  );
}

/** The hours of another day, by the mark they are drawn with. */
export const Past = ({ children }: { children: ReactNode }) => <span className={css.past}><i />{children}</span>;

/** A limit that is set where it is seen. */
function Pull({ limit: { value, round = (next) => Number(next.toPrecision(2)) }, onMove, layout: { base, top, y, valueAt }, say, onHold }: { limit: NonNullable<ChartProps["limit"]>; onMove: (value: number) => void; layout: Layout; say: (value: number) => string; onHold: (isHeld: boolean) => void }) {
  const set = (next: number) => onMove(round(Math.max(top / 500, Math.min(top, next))));
  const onKeyDown = (event: KeyboardEvent) => {
    const way = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 }[event.key];
    if (!way) return;
    event.preventDefault();
    event.stopPropagation();
    // One step of its second digit: 800 to 810, 1,100 to 1,200.
    set(value + way * 10 ** (Math.floor(Math.log10(Math.max(value, top / 500))) - 1));
  };
  const isHeld = (event: PointerEvent) => event.currentTarget.hasPointerCapture(event.pointerId);
  return (
    <button
      type="button" role="slider" aria-label="Limit" aria-orientation="vertical" aria-valuemin={0} aria-valuemax={top} aria-valuenow={value} aria-valuetext={say(value)}
      className={css.pull} style={{ top: Math.min(base, y(value)) }} onKeyDown={onKeyDown}
      onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); onHold(true); }}
      onPointerMove={(event) => { event.stopPropagation(); if (isHeld(event)) set(valueAt(event.clientY - event.currentTarget.parentElement!.getBoundingClientRect().top)); }}
      onPointerUp={(event) => { event.stopPropagation(); onHold(false); }} onPointerCancel={() => onHold(false)}
    ><i><svg width={6} height={11} aria-hidden="true"><path d="M0 0h2v2h-2zM4 0h2v2h-2zM0 4.5h2v2h-2zM4 4.5h2v2h-2zM0 9h2v2h-2zM4 9h2v2h-2z" /></svg>{say(value)}</i></button>
  );
}

function show(node: SVGElement | null | undefined, on: boolean, attributes: Record<string, string | number | null> | null) {
  if (!node) return;
  node.style.visibility = on ? "visible" : "hidden";
  if (!on || !attributes) return;
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null) node.removeAttribute(name);
    else node.setAttribute(name, String(value));
  }
}

/** The name of what happened then, in its inks. It changes with the cursor, so React is not asked. */
function write(tip: HTMLElement, part: string, text: string) {
  const node = tip.querySelector<HTMLElement>(`[data-part="${CSS.escape(part)}"]`);
  if (!node || node.textContent === text) return;
  node.replaceChildren(...(readName(text) ?? [{ text, ink: undefined }]).map((piece) => { const span = document.createElement("span"); span.textContent = piece.text; if (piece.ink) span.dataset.ink = piece.ink; return span; }));
}

function put(tip: HTMLElement, part: string, text: string, seen = true) {
  // Compared as they are: a selector cannot say every id an app may give.
  const node = [...tip.querySelectorAll<HTMLElement>("[data-part]")].find(({ dataset }) => dataset.part === part);
  if (!node) return;
  if (part === "time") node.textContent = text;
  else writeAmount(node, text);
  if (part !== "time") node.closest("p")!.hidden = part !== "event" && !seen;
}

/** What waits at the end of an hour, and not what waited in each of its minutes put together. */
const levelled = (all: Buckets, series: readonly ChartSeries[], start: number, step: number) => series.forEach((one, i) => { if (one.level) all.values[i] = bucketize([one.values], start, step, all.size, "last").values[0]!; });

/** `font` in one word is empty where digits have one width, so it is put together. */
export const sizeOf = (node: HTMLElement, width: number, height: number): Size => { const style = getComputedStyle(node); return { width, height, font: `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`, edge: Number.parseFloat(style.getPropertyValue("--k-edge")) || 20 }; };
const Empty = ({ w }: { w?: number }) => <span data-wait=""><Hole w={w || 36} /></span>;

const ROWS = 24;

/** The same figures for a screen reader, in at most 24 lines. One series is read as a text, where a table would be 75 parts of a page that has five charts. It follows a zoom once the zoom has landed. */
function Table({ title, series, before, start, step, combine, format, span }: Pick<ChartProps, "title" | "series" | "before" | "start" | "step"> & { combine: Combine; format: (value: number) => string; span: Span }) {
  return useMemo(() => {
    const size = bucketSize(step, (span[1] - span[0]) / ROWS);
    const lists = [...series.map((one) => one.values), ...(before ? [before.values] : [])];
    const buckets = bucketize(lists, start, step, size, combine);
    levelled(buckets, series, start, step);
    const [first, last] = touching(buckets, span);
    const rows = Array.from({ length: Math.max(0, last - first + 1) }, (_, row) => first + row);
    const when = (i: number) => moment(buckets.origin + i * size, size, span, true);
    const said = (value: number | null | undefined, i: number) => (value == null ? "No data" : `${format(value)}${isCounted(combine) && buckets.partial[i] ? ", incomplete" : ""}`);
    if (lists.length === 1) return <Hidden>{`${title}. ${rows.map((i) => `${when(i)}: ${said(buckets.values[0]![i], i)}.`).join(" ")}`}</Hidden>;
    return (
      <Hidden>
        <table>
          <caption>{title}</caption>
          <thead><tr><th scope="col">Time</th>{series.map((one) => <th key={one.id} scope="col">{one.label}</th>)}{before && <th scope="col">{before.name}</th>}</tr></thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i}>
                <th scope="row">{when(i)}</th>
                {buckets.values.map((values, column) => <td key={column}>{said(values[i], i)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </Hidden>
    );
  }, [title, series, before, start, step, combine, format, span]);
}

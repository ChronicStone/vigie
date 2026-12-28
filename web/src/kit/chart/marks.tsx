import { Fragment, type CSSProperties } from "react";
import type { Course } from "../arrive.tsx";
import { isSentence, readName } from "../names.ts";
import type { Buckets } from "./buckets.ts";
import { touching } from "./buckets.ts";
import type { ChartProps, ChartSeries } from "./chart.tsx";
import css from "./chart.module.css";
import { Framed } from "./framed.tsx";
import type { Frame } from "./clock.ts";
import { moment, tickLabel } from "./format.ts";
import { Fringe, Ground } from "./ground.tsx";
import { sayEvent, type ChartEvent } from "./group.tsx";
import { placeLabels, type Placed } from "./labels.ts";
import { Blocks, Few, Whole } from "./low.tsx";
import { runs, stepped, under, type Point } from "./path.ts";
import { cleanTop, tensOf, ticksUnder, timeTicks } from "./scale.ts";
import { toneStyle } from "./tone.ts";

export interface Size { width: number; height: number; font: string; /** From the line of the block to its words. */ edge: number }

let pen: CanvasRenderingContext2D | null = null;
function widthOf(text: string, font: string) {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return text.length * 7;
  pen.font = font;
  return pen.measureText(text).width;
}

/** The first row of words over the plot, and from one to the next. */
const [WORDS_AT, NAME_ROW] = [14, 20];
/** The least the numbers of the scale take: most charts then begin at one place, and share their hours one over the other. */
export const NUMBER = 32;

interface Input extends Pick<ChartProps, "low" | "max"> {
  size: Size;
  frame: Frame;
  axes: boolean;
  names: boolean | "all";
  /** While it waits: how wide its numbers were the last time. */
  room?: number;
  whole: boolean;
  inset?: boolean;
  events: readonly ChartEvent[];
  formatTick: (value: number) => string;
  now?: number;
  /** The highest value before the zoom and after it. */
  highest: [number, number];
  /** The lowest, when each step up is ten times more. */
  lowest?: number;
  /** The highest step that is said over the plot. */
  peak?: Peak | null;
  /** What waits is drawn over it, most often from the event on: a name goes before. */
  waits?: boolean;
  /** While it waits: how many rows of names it had the last time. */
  rows?: number;
  /** Another number in the column of the scale: a limit, on its own height. */
  beside?: string;
}

const short = new Intl.NumberFormat("en", { maximumSignificantDigits: 3 });
/** How much one of a unit is: a power of ten, a kilobyte or a gigabyte, a minute, an hour. Anything else and the top was rounded: its half would be wrong. */
const isUnit = (much: number) => much === 60_000 || much === 3_600_000 || Number.isInteger(Math.log10(much)) || Number.isInteger(Math.log2(much) / 10);
/** The numbers of a scale are of one unit, that its top alone says: 6 s, 3, 0. What has no unit apart, 50% or 1 min 30 s, is said as it is. */
export function inOneUnit(top: number, format: (value: number) => string) {
  const [, much, unit] = /^([\d,.]+) (\S+)$/.exec(format(top)) ?? [];
  const most = Number(much?.replaceAll(",", ""));
  if (!unit || !(most > 0) || !isUnit(Number((top / most).toPrecision(9)))) return format;
  return (value: number) => (value === top ? `${short.format(most)} ${unit}` : short.format((most * value) / top));
}

/** Where everything stands: the plot inside its axes, both scales, the ticks and the event names. */
export function layOut({ size, inset, frame, low, axes, names, room, whole, events, max, formatTick, now, highest, lowest, peak, waits, rows, beside }: Input) {
  const { width, height, font } = size;
  // How far what is said stands from the end of the plot.
  const edge = inset ? 0 : size.edge;
  const { view, to, done } = frame;
  const tens = lowest === undefined ? null : tensOf(lowest, highest[1]);
  const [was, is] = highest.map((value) => tens?.top ?? max ?? (low || !axes ? value || 2 : cleanTop(value, whole)));
  const top = was! + (is! - was!) * done;
  // Four lines to follow, three numbers to read.
  const lines = height < 170 ? 2 : 4;
  // Nothing is nothing in every unit, and so is what its unit is too large to say.
  const say = tens ? formatTick : inOneUnit(axes && low ? ticksUnder(is!, whole).at(-1)! : is!, formatTick);
  const mark = (value: number) => { const label = say(value); return label === formatTick(0) ? "0" : label; };
  const ticks = axes && low ? ticksUnder(is!, whole).map((value) => ({ value, label: value === 0 || highest[1] > 0 || room !== undefined ? mark(value) : null })) : axes && tens ? tens.ticks.map((value) => ({ value, label: mark(value) })) : axes ? Array.from({ length: lines + 1 }, (_, i) => ({ value: (is! * i) / lines, label: i % (lines / 2) === 0 && (i === 0 || highest[1] > 0 || room !== undefined) ? mark((is! * i) / lines) : null })) : low ? [] : [1, 2, 3, 4].map((i) => ({ value: (is! * i) / 4, label: null }));
  // Two marks never say the same: half of a second is no second one.
  const ends = [ticks[0]?.label, ticks.at(-1)?.label];
  ticks.forEach((tick, i) => { if (i > 0 && i < ticks.length - 1 && ends.includes(tick.label)) tick.label = null; });

  // The numbers have their own column. What is drawn begins after it, and runs to the edge of the block.
  const left = axes ? size.edge + Math.max(NUMBER, room ?? 0, beside ? Math.ceil(widthOf(beside, font) * 1.08) : 0, ...ticks.map(({ label }) => (label === null || room !== undefined ? 0 : Math.ceil(widthOf(label, font))))) + 8 : 0;
  const right = width - size.edge + edge;
  // Without an axis it stands on the edge of its block, which the line of what was nothing follows.
  const base = Math.round(height) - (axes ? 26 : low ? 2 : 1);
  const x = (at: number) => left + ((at - view[0]) / (view[1] - view[0])) * (right - left);
  const timeAt = (px: number) => view[0] + ((px - left) / (right - left)) * (view[1] - view[0]);
  const marks = axes && names ? events.filter((event) => event.at >= view[0] && event.at <= view[1] && (names === "all" || event.tone === "bad")).toReversed() : [];
  const said = peak && (low || axes) ? saidAt(peak, { x, left, end: right - edge, font, free: low ? (from, to) => peak.near(timeAt(from), timeAt(to)) / top < 1 - NAME_ROW / base : undefined }) : null;
  const placed = placeLabels(marks.map((event) => ({ x: x(event.at), width: widthOf(sayEvent(event), font) * 1.08 })), left, right - 8, { said: said ? [said] : [], first: waits ? "before" : "after" });
  const named = rows ?? Math.max(0, ...placed.map((place) => place?.row ?? 0));
  const plotTop = low ? (said && !said.isBeside ? NAME_ROW : 1) : axes ? 24 + named * NAME_ROW : low ? 4 : 20;
  const y = (value: number) => base - (tens ? Math.log(Math.max(value, tens.low) / tens.low) / Math.log(tens.top / tens.low) : value / top) * (base - plotTop);

  const last = now !== undefined && to[1] >= now - 1000 ? "Now" : null;
  // A chart that waits for its page has no period yet.
  const hours = axes && to[0] > 0 ? timeTicks(to, Math.max(2, Math.floor((right - left) / (width < 420 ? 72 : 86)))) : { step: 0, ticks: [] };
  const end = right - edge - (last ? 50 : 16);
  return {
    said, named, left, right, edge, base, plotTop, top, x, y, ticks, last,
    valueAt: (py: number) => { const share = (base - py) / (base - plotTop); return tens ? tens.low * (tens.top / tens.low) ** share : share * top; },
    time: (px: number) => Math.min(view[1], Math.max(view[0], timeAt(px))),
    hours: hours.ticks.map((at) => ({ at, label: tickLabel(at, hours.step) })).filter(({ at }) => x(at) >= left && x(at) <= end),
    // A line without its name is a riddle: it is not drawn.
    events: marks.flatMap((event, i) => (placed[i] ? [{ event, place: placed[i] }] : [])),
  };
}
export type Layout = ReturnType<typeof layOut>;

interface MarksProps extends Pick<ChartProps, "limit" | "wrong" | "framed" | "parts" | "low"> {
  range: readonly [number, number];
  format: (value: number) => string;
  id: string;
  kind: NonNullable<ChartProps["kind"]>;
  series: readonly ChartSeries[];
  buckets: Buckets;
  past: Buckets | null;
  layout: Layout;
  /** Index of the only series being read. */
  shown: number | null;
  frame: Frame;
  peak: Peak | null;
  /** The one being read stands over the others, with its highest step said on it. */
  leads: boolean;
  /** What is wrong of it is what is too low. */
  isMin: boolean;
}

const crisp = (n: number) => Math.round(n) + 0.5;

/** What is known before anything has come: the lines of the scale and the hours. Its numbers are known with the answer: until then their places are empty. */
export function Scale({ layout, waiting, guessed }: { layout: Layout; waiting: boolean; /** Its hours are not known either. */ guessed?: boolean }) {
  const { left, right, edge, base, plotTop, x, y, ticks, hours, last } = layout;
  return (
    <>
      {ticks.map(({ value, label }) => {
        const at = y(value);
        if (at < plotTop - 6 || at > base + 1) return null;
        const isBase = at > base - 1;
        return (
          <Fragment key={value}>
            {!(waiting && isBase) && <path className={isBase ? css.axis : css.grid} d={`M${left} ${crisp(at)}H${right}`} />}
            {label !== null && (waiting ? <path className={css.hole} data-wait="" d={Array.from({ length: 4 }, (_, i) => `M${left - 11 - i * 6} ${Math.round(at) - 1}h3v3h-3z`).join("")} /> : <text x={left - 8} y={at + 4} textAnchor="end">{label}</text>)}
          </Fragment>
        );
      })}
      {hours.map(({ at, label }) => guessed ? <path key={at} className={css.hole} data-wait="" d={Array.from({ length: 6 }, (_, i) => `M${Math.round(x(at)) + (x(at) - left < 16 ? 0 : -16) + i * 6} ${base + 15}h3v3h-3z`).join("")} /> : <text key={at} x={x(at)} y={base + 21} textAnchor={x(at) - left < 16 ? "start" : "middle"}>{label}</text>)}
      {last && <text className={css.strong} x={right - edge} y={base + 21} textAnchor="end">{last}</text>}
    </>
  );
}

/** The highest step, when it stands out from the others: white, and said. `always`: of a line that is read, unless it is flat. */
export function peakOf(values: readonly (number | null)[], [first, last]: readonly [number, number], always = false) {
  const seen = values.slice(first, last + 1).filter((value) => value !== null);
  const most = Math.max(...seen);
  const isAlone = seen.length > 2 && seen.indexOf(most) === seen.lastIndexOf(most) && most > (seen.reduce((sum, value) => sum + value, 0) / seen.length) * 1.25;
  return isAlone || (always && seen.some((value) => value < most)) ? { index: values.indexOf(most, first), value: most } : null;
}

/** That step, and what is said of it. */
interface Peak { index: number; value: number; from: number; to: number; when: string; much: string; /** The highest between two moments. */ near: (from: number, to: number) => number }
/** Over it, or from its left side where there is no room before it. Never out of the block. `free`: beside it, where nothing drawn is in their way. */
function saidAt({ from, to, when, much }: Peak, { x, left, end, font, free }: { x: (at: number) => number; left: number; end: number; font: string; free?: (from: number, to: number) => boolean }) {
  const wide = widthOf(`${when} ${much}`, font) * 1.08;
  const beside = [{ from: x(from) - 8 - wide, to: x(from) - 8, isFirst: false }, { from: x(to) + 8, to: x(to) + 8 + wide, isFirst: true }].find((place) => free && place.from >= left && place.to <= end && free(place.from, place.to));
  if (beside) return { ...beside, isBeside: true };
  const last = Math.min(end, x(to));
  const isFirst = last - left < wide;
  return { ...(isFirst ? { from: x(from), to: x(from) + wide } : { from: last - wide, to: last }), isFirst, isBeside: false };
}

/** The static layer: drawn when the data, the size, the zoom or the series being read change. A cursor never touches it. */
export function Marks({ id, kind, series, buckets, past, layout, shown, limit, wrong = [], framed, frame, format, parts, peak, low, leads, isMin, range: [first, end] }: MarksProps) {
  const { said, left, right, edge, base, plotTop, x, y, events, ticks } = layout;
  const Series = low ? Whole : kind === "count" ? Counts : kind === "bars" ? Bars : Levels;
  const wide = x(buckets.size) - x(0);
  // A step still filling would make last week seem to fall at the edge. What is over the scale is closed at its top, or its two sides would be two lines.
  const beforeAt = (i: number): Point | null => (past?.values[0]![i] == null || ((kind === "count" || kind === "bars") && past.partial[i]) ? null : [x(buckets.origin + i * buckets.size), y(past.values[0]![i]!)]);
  // Over a scale that ends under the highest, what goes out stops at its top, clear of the words there.
  const roof = Math.max(0, plotTop - 2);
  const high = peak ? Math.max(roof, Math.round(y(peak.value)) - 1) : 0;
  const level = kind === "bars" ? series.findIndex((one) => one.level) : -1;
  const words = level < 0 ? null : wordsAt(level, series, buckets, layout, Math.min(buckets.count - 1, end + 1));
  /** The name of an event that would run into the words of the level goes under them. */
  const nameAt = (at: number, { side, row }: Placed) => { const high = WORDS_AT + row * NAME_ROW; return words && at + (side === "before" ? 0 : WORDS) > right - edge - WORDS && Math.abs(words.y - high) < NAME_ROW ? words.y + NAME_ROW : high; };
  // A mark is wrong or it is not, never half of it.
  const snap = (at: number, round: (n: number) => number) => x(buckets.origin + round((at - buckets.origin) / buckets.size) * buckets.size);
  const isPast = limit !== undefined && kind === "line" && !low && !limit.passed;
  const bands = wrong.map(([from, to]) => ({ from: snap(from, Math.floor), to: snap(to, Math.ceil) })).map(({ from, to }) => ({ from, wide: to - from })).filter(({ from, wide }) => from < right && from + wide > left);
  return (
    <>
      <clipPath id={`${id}clip`}><rect x={left} y={roof} width={Math.max(0, right - left)} height={base + 1 - roof} /></clipPath>
      {bands.length > 0 && <clipPath id={`${id}wrong`}>{bands.map(({ from, wide }, i) => <rect key={i} x={Math.max(left, from)} y={0} width={Math.min(right, from + wide) - Math.max(left, from)} height={base + 1} />)}</clipPath>}
      {events.map(({ event, place }) => {
        const at = crisp(x(event.at));
        return (
          <path key={`${event.at}${event.label}`} className={css.event} data-bad={event.tone === "bad" || undefined} d={`M${at} ${nameAt(x(event.at), place) - 10}V${base}`} />
        );
      })}
      <g clipPath={`url(#${id}clip)`}><g data-comes={kind === "bars" ? "up" : undefined} style={{ "--base": `${base}px` } as CSSProperties}>
        {past && <path className={css.before} d={runs(Array.from({ length: Math.max(0, end - first + 1) }, (_, i) => beforeAt(first + i))).map((run) => stepped(run, wide)).join("")} />}
        <Series {...{ id, series, buckets, layout, shown, parts, leads }} range={[first, end]} />
        {kind === "bars" && series.some(({ level }) => level) && <Levels {...{ id, buckets, layout, shown }} series={series} only range={[first, end]} />}
        {peak && !leads && <rect className={css.peak} x={Math.round(x(buckets.origin + peak.index * buckets.size)) - (kind === "bars" ? 0 : 1)} y={high} width={Math.max(4, Math.round(wide) + (kind === "bars" ? -2 : 2))} height={base - high} />}
        {low && <Blocks {...{ series, buckets, layout, shown }} range={[first, end]} />}
        {bands.length > 0 && isPast && <PastLimit {...{ id, buckets, layout, isMin }} limit={limit.value} range={[first, end]} />}
        {bands.length > 0 && !isPast && <g clipPath={`url(#${id}wrong)`}><rect className={css.wrong} x={left} y={0} width={right - left} height={base} /><Series {...{ buckets, layout, shown }} id={`${id}red`} series={series.map((one) => ({ ...one, tone: "bad" as const }))} range={[first, end]} /></g>}
      </g></g>
      {peak && leads && <Summit peak={peak} layout={layout} />}
      {peak && said && <text className={css.said} x={said.isFirst ? said.from : said.to} y={WORDS_AT} textAnchor={said.isFirst ? "start" : "end"}><tspan>{peak.when}</tspan>{` ${peak.much}`}</text>}
      {low && shown === null && <Few {...{ series, buckets, layout, format }} range={[first, end]} />}
      {words && (shown === null || shown === level) && <text className={css.name} data-bad={series[level]!.tone === "bad" || undefined} x={right - edge} y={words.y} textAnchor="end">{`${format(words.now)} ${series[level]!.label.toLowerCase()}`}</text>}
      {isPast && shown === null && ticks.length > 0 && <Furthest {...{ wrong, buckets, layout, format, isMin }} view={frame.view} />}
      {framed && <Framed layout={layout} of={framed} />}
      {limit && (
        <>
          {limit.was !== undefined && <path className={css.limit} data-was="" d={`M${left} ${crisp(y(limit.was))}H${right}`} />}
          <path className={css.limit} data-bad={limit.passed || undefined} d={`M${left} ${crisp(y(limit.value))}H${right}`} />
          {!limit.onMove && <text className={css.name} data-limit="" data-bad={limit.passed || undefined} x={right - edge} y={y(limit.value) - 7} textAnchor="end">{limit.label}</text>}
        </>
      )}
      {events.map(({ event, place }) => <EventName key={`${event.at}${event.label}`} {...{ event, place }} x={x(event.at)} y={nameAt(x(event.at), place)} />)}
    </>
  );
}

/** The least that is read as a column. */
const COLUMN = 8;
/** The first step that is drawn and the last. What there is of the one still filling is a column, or it is not drawn: a sliver of it is a speck over the last one. */
export function drawnOf(buckets: Buckets, view: readonly [number, number], width: number): readonly [number, number] {
  const [first, last] = touching(buckets, view);
  const wide = ((view[1] - buckets.origin - last * buckets.size) / (view[1] - view[0])) * width;
  return [first, last > first && buckets.partial[last] && wide < COLUMN ? last - 1 : last];
}

/** What happened, beside its line: a commit in the face of code. */
export function EventName({ event, place, x, y }: { event: ChartEvent; place: Placed; x: number; y: number }) {
  const name = readName(event.label);
  return <text className={css.name} data-event="" data-bad={event.tone === "bad" || undefined} data-code={(name && !isSentence(name)) || undefined} x={x + (place.side === "before" ? -9 : 9)} y={y} textAnchor={place.side === "before" ? "end" : "start"}>{name?.map((piece, i) => <tspan key={i} data-ink={piece.ink}>{piece.text}</tspan>) ?? event.label}{event.says && <tspan className={css.strong}>{` ${event.says}`}</tspan>}</text>;
}

/** Each time it was past its limit: what is past it in red, and what leads there from the ground. */
function PastLimit({ id, buckets, layout: { x, y, left, right, base }, limit, isMin, range: [first, last] }: Pick<MarksProps, "id" | "buckets" | "layout" | "isMin"> & { limit: number; range: [number, number] }) {
  const [wide, line] = [x(buckets.size) - x(0), Math.round(y(limit))];
  const drawn = runs(Array.from({ length: Math.max(0, last - first + 1) }, (_, n): Point | null => { const value = buckets.values[0]![first + n]; return value == null ? null : [x(buckets.origin + (first + n) * buckets.size), y(value)]; }));
  const down = (to: number) => drawn.map((run) => under(stepped(run, wide), run[0]![0], run.at(-1)![0] + wide, to)).join("");
  return (
    <g clipPath={`url(#${id}wrong)`}>
      <clipPath id={`${id}past`}><rect x={left} y={isMin ? line : 0} width={Math.max(0, right - left)} height={isMin ? Math.max(0, base - line) : line} /></clipPath>
      {!isMin && <path className={css.leading} d={down(base)} />}
      <path className={css.over} clipPath={`url(#${id}past)`} d={down(line)} />
    </g>
  );
}

/** The two that went furthest past the limit: when, and how far. One that has no room beside it is not said. */
function Furthest({ wrong, buckets, layout: { x, y, left, right, edge, base }, format, isMin, view }: Pick<MarksProps, "buckets" | "layout" | "format" | "isMin"> & { wrong: readonly (readonly [number, number])[]; view: readonly [number, number] }) {
  const font = pen?.font ?? "13px sans-serif";
  const values = buckets.values[0]!;
  const stepAt = (at: number) => Math.floor((at - buckets.origin) / buckets.size);
  const further = (a: number, b: number) => (isMin ? a - b : b - a);
  const all = wrong.flatMap(([from, to]) => {
    const steps = Array.from({ length: Math.max(1, Math.ceil((to - buckets.origin) / buckets.size) - stepAt(from)) }, (_, n) => stepAt(from) + n).filter((i) => values[i] != null);
    const most = steps.toSorted((a, b) => further(values[a]!, values[b]!))[0];
    return most === undefined || from < view[0] || from > view[1] ? [] : [{ from: most === stepAt(from) ? from : buckets.origin + most * buckets.size, most, value: values[most]! }];
  });
  const said: { from: number; to: number; y: number }[] = [];
  return all.toSorted((a, b) => further(a.value, b.value)).slice(0, 2).map(({ from, most, value }) => {
    const [when, much] = [moment(from, 60_000, view, false), format(value)];
    const [high, wide] = [Math.min(base - 8, Math.round(y(value)) + 13), widthOf(`${when} ${much}`, font) * 1.08];
    const [start, end] = [x(buckets.origin + most * buckets.size), x(buckets.origin + (most + 1) * buckets.size)];
    const place = [{ from: end + 8, to: end + 8 + wide, isFirst: true }, { from: start - 8 - wide, to: start - 8, isFirst: false }].find((place) => place.from >= left && place.to <= right - edge
      && values.every((one, i) => one == null || i === most || x(buckets.origin + (i + 1) * buckets.size) < place.from || x(buckets.origin + i * buckets.size) > place.to || y(one) > high + 4)
      && said.every((one) => place.from > one.to || place.to < one.from || Math.abs(one.y - high) > NAME_ROW));
    if (!place) return null;
    said.push({ ...place, y: high });
    return <text key={from} className={css.name} x={place.isFirst ? place.from : place.to} y={high} textAnchor={place.isFirst ? "start" : "end"}>{when}<tspan className={css.strong}>{` ${much}`}</tspan></text>;
  });
}

/** The highest step of the line being read: a lit pixel on it, and its figure beside it. */
function Summit({ peak: { value, from, to, when, much }, layout: { x, y, left, right, edge } }: { peak: Peak; layout: Layout }) {
  const [middle, high] = [Math.round((Math.max(left, x(from)) + x(to)) / 2), Math.round(y(value))];
  const isAfter = right - edge - x(to) > SUMMIT;
  return (
    <>
      <rect className={css.peak} x={middle - 4} y={high - 4} width={8} height={8} />
      <text className={css.name} data-summit="" x={isAfter ? Math.max(middle + 4, x(to)) + 12 : Math.min(middle - 4, x(from)) - 12} y={high + 5} textAnchor={isAfter ? "start" : "end"}><tspan className={css.strong}>{much}</tspan><tspan dx={8}>{when}</tspan></text>
    </>
  );
}
/** The room of "1.2 s 23 Dec 11:40". */
const SUMMIT = 150;

/** The corners of the first line, as shares of the plot: its lit pixel goes that way. */
export function courseOf(values: readonly (number | null)[], buckets: Buckets, { x, y, left, right, base }: Layout, { width, height }: Size, [first, end]: readonly [number, number]): Course {
  const [from, to] = [left / width, right / width];
  const inside = (at: number) => Math.min(to, Math.max(from, at / width));
  const all: Course[number][] = [];
  for (let i = first; i <= end; i++) {
    const at = buckets.origin + i * buckets.size;
    const high = (values[i] == null ? base : y(values[i]!)) / height;
    all.push([inside(x(at)), high], [inside(x(at + buckets.size)), high]);
  }
  return all;
}

export interface SeriesProps extends Pick<MarksProps, "id" | "series" | "buckets" | "layout" | "shown" | "parts"> {
  leads?: boolean;
  range: [first: number, last: number];
}

/** The parts of a bar stand one over the other, a level stands alone. */
export const stacked = (values: Buckets["values"], series: readonly Pick<ChartSeries, "level">[]) => {
  const parts = values.filter((_, i) => !series[i]!.level);
  return [...values.filter((_, i) => series[i]!.level), Array.from({ length: Math.max(0, ...parts.map(({ length }) => length)) }, (_, at) => parts.reduce((sum, one) => sum + (one[at] ?? 0), 0))];
};
/** The room of "39 waiting" at the end of its line. */
const WORDS = 110;
/** Where these words stand: over the end of the line, clear of the bars beside it. */
function wordsAt(i: number, series: readonly ChartSeries[], buckets: Buckets, { x, y }: Layout, last: number) {
  const now = buckets.values[i]!.slice(0, last + 1).findLast((value) => value !== null);
  const wide = x(buckets.size) - x(0);
  return now ? { now, y: y(Math.max(now, ...stacked(buckets.values, series).at(-1)!.slice(-Math.ceil(WORDS / wide)).map(Number))) - 8 } : null;
}

/** Lines side by side jump at the same moments: each has its own place there, as far as the next step leaves room. */
const ASIDE = [0, 4, -4, 8, -8];
/** Durations, levels, queues: a line. `only`: over bars, those that are one. `leads`: the one that is read is over the others, on its dots, and each is clear of those under it. */
function Levels({ id, series, buckets, layout, shown, only, leads = false, range: [first, last] }: SeriesProps & { only?: boolean }) {
  const { base, x, y, left, right } = layout;
  const width = x(buckets.size) - x(0);
  // One mark past each edge, so a line leaves the plot instead of stopping in it.
  const from = Math.max(0, first - 1);
  const to = Math.min(buckets.count - 1, last + 1);
  const order = [...series.keys()];
  const drawn = leads ? order.toReversed().toSorted((a, b) => Number(a === shown) - Number(b === shown)) : order;
  return drawn.map((i) => {
    const one = series[i]!;
    // Nothing went wrong: a line in the red along the ground would say that something did.
    if ((only && !one.level) || (one.tone === "bad" && !buckets.values[i]!.some(Boolean))) return null;
    const points = Array.from({ length: Math.max(0, to - from + 1) }, (_, n): Point | null => {
      const value = buckets.values[i]![from + n];
      return value == null ? null : [x(buckets.origin + (from + n) * buckets.size), y(value)];
    });
    const parts = runs(points).map((run) => ({ run, path: stepped(run, width, leads && width > 20 ? ASIDE[i % ASIDE.length] : 0) }));
    const line = parts.map(({ path }) => path).join("");
    return (
      <g key={one.id} style={toneStyle(one.tone)} className={css.series} data-dim={shown !== null && shown !== i ? "" : undefined}>
        {one.fill && (
          <>
            <Ground id={`${id}ground${i}`} left={layout.left} base={layout.base} />
            <path fill={`url(#${id}ground${i})`} d={parts.map(({ run, path }) => under(path, run[0]![0], run.at(-1)![0] + width, base)).join("")} />
          </>
        )}
        {leads && i === shown && <Fringe id={`${id}fringe`} steps={points.filter((point) => point !== null)} wide={width} {...{ left, right, base }} />}
        {leads && (width > 20 || i === shown) && <path className={css.clear} d={line} />}
        <path className={css.line} d={line} />
      </g>
    );
  });
}

/** A part in dots of its own tone. The one drawn first is under them all, and has the wash. */
const dotsOf = (i: number) => ({ "--dots": "var(--tone)", "--soft": i === 1 ? "var(--k-blue-soft)" : "none" }) as CSSProperties;
/** Counts: steps as wide as the time they add up. The first is the whole. The others are parts of it, solid, one over the other: each is drawn from the ground, under those after it. When they are all of it they are its dots, and the whole is their edge. */
function Counts({ id, series, buckets, layout, shown, range: [first, last] }: SeriesProps) {
  const { base, x, y } = layout;
  const width = x(buckets.size) - x(0);
  const isAll = series[0]?.sum === true;
  const order = [...series.keys()];
  return (isAll ? [...order.slice(1), 0] : order).map((i) => {
    const one = series[i]!;
    // The step still filling, and those beside a hole, are fainter: their count is smaller than the truth.
    const draw = (part: boolean) => runs(Array.from({ length: Math.max(0, last - first + 1) }, (_, n): Point | null => {
      const value = buckets.values[i]![first + n];
      if (value == null || buckets.partial[first + n] !== part) return null;
      const height = value === 0 ? 0 : base - y(i === 0 ? value : buckets.values.slice(i).reduce((sum, part) => sum + (part[first + n] ?? 0), 0));
      // A few among thousands still show. Next to nothing is nothing.
      return [x(buckets.origin + (first + n) * buckets.size), i === 0 ? base - height : height < 0.45 ? base : Math.min(base - 2, base - height)];
    })).map((run) => { const path = stepped(run, width); return { path, area: under(path, run[0]![0], run.at(-1)![0] + width, base) }; });
    return (
      <g key={one.id} style={toneStyle(one.tone)} className={css.series} data-dim={shown !== null && shown !== i ? "" : undefined}>
        {(i === 0) !== isAll && <g style={isAll ? dotsOf(i) : undefined}><Ground id={`${id}ground${i}`} left={layout.left} base={layout.base} /></g>}
        {[false, true].map((part) => {
          const drawn = draw(part);
          return drawn.length === 0 ? null : (
            <g key={String(part)} data-part={part ? "" : undefined}>
              {!(isAll && i === 0) && <path className={i > 0 && !isAll ? css.solid : undefined} fill={i > 0 && !isAll ? undefined : `url(#${id}ground${i})`} d={drawn.map(({ area }) => area).join("")} />}
              {i === 0 && <path className={css.line} d={drawn.map(({ path }) => path).join("")} />}
            </g>
          );
        })}
      </g>
    );
  });
}

/** One bar for each length of time: its parts from the ground up, then what remains of the whole. One path for each series, however many bars there are. */
function Bars({ series, buckets, layout, shown, parts, range: [first, last] }: SeriesProps) {
  const { base, x, y } = layout;
  const wide = x(buckets.size) - x(0);
  const drawn = series.map(() => ["", ""]);
  // Where the parts are all of it, what a sum of theirs leaves is a rounding, and no bar.
  const stood = [...series.keys()].filter((i) => !series[i]!.level && !series[i]!.sum);
  const order = parts || series[0]!.sum ? stood : stood.slice(1).concat(0);
  for (let index = first; index <= last; index++) {
    const whole = parts ? Infinity : buckets.values[0]![index];
    if (whole == null) continue;
    const from = Math.round(x(buckets.origin + index * buckets.size));
    const width = Math.max(2, Math.round(x(buckets.origin + (index + 1) * buckets.size)) - from - (wide < 8 ? 1 : 2));
    let foot = base;
    let left = whole;
    for (const i of order) {
      const value = i === 0 && !parts ? left : Math.min(left, buckets.values[i]![index] ?? 0);
      left -= value;
      if (value <= 0) continue;
      const height = Math.max(2, Math.round(base - y(value)));
      drawn[i]![Number(buckets.partial[index])] += `M${from} ${foot}v-${height}h${width}v${height}z`;
      foot -= height;
    }
  }
  return series.map((one, i) => <g key={one.id} style={toneStyle(one.tone)} className={css.series} data-dim={shown !== null && shown !== i ? "" : undefined}>{drawn[i]!.map((path, part) => path && <path key={part} className={css.solid} data-part={part || undefined} d={path} />)}</g>);
}

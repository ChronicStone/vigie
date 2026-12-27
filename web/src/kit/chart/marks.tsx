import type { CSSProperties } from "react";
import type { Course } from "../arrive.tsx";
import { isSentence, readName } from "../names.ts";
import type { Buckets } from "./buckets.ts";
import { touching } from "./buckets.ts";
import type { ChartProps, ChartSeries } from "./chart.tsx";
import css from "./chart.module.css";
import type { Frame } from "./clock.ts";
import { tickLabel } from "./format.ts";
import type { ChartEvent } from "./group.tsx";
import { placeLabels } from "./labels.ts";
import { runs, stepped, under, type Point } from "./path.ts";
import { cleanTop, tensOf, timeTicks } from "./scale.ts";

export interface Size { width: number; height: number; font: string; /** From the line of the block to its words. */ edge: number }

let pen: CanvasRenderingContext2D | null = null;
function widthOf(text: string, font: string) {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return text.length * 7;
  pen.font = font;
  return pen.measureText(text).width;
}

const NAME_ROW = 20;
/** The least a number of the scale takes, and the place of one that has not come. */
export const NUMBER = 28;

interface Input extends Pick<ChartProps, "max"> {
  size: Size;
  frame: Frame;
  axes: boolean;
  names: boolean | "all";
  /** Bars have gaps, and no digit is read through them: they begin after the numbers. Steps and curves go under them, from one edge to the other. */
  bars?: boolean;
  /** While it waits: how wide its numbers were the last time. */
  room?: number;
  whole: boolean;
  events: readonly ChartEvent[];
  formatTick: (value: number) => string;
  now?: number;
  /** The highest value before the zoom and after it. */
  highest: [number, number];
  /** The lowest, when each step up is ten times more. */
  lowest?: number;
}

/** Where everything stands: the plot inside its axes, both scales, the ticks and the event names. */
export function layOut({ size, frame, axes, names, bars, room, whole, events, max, formatTick, now, highest, lowest }: Input) {
  const { width, height, font, edge } = size;
  const { view, to, done } = frame;
  const tens = lowest === undefined ? null : tensOf(lowest, highest[1]);
  const [was, is] = highest.map((value) => tens?.top ?? max ?? cleanTop(value, whole));
  const top = was! + (is! - was!) * done;
  // Four lines to follow, three numbers to read.
  const lines = height < 170 ? 2 : 4;
  const ticks = axes && tens ? tens.ticks.map((value) => ({ value, label: formatTick(value) })) : axes ? Array.from({ length: lines + 1 }, (_, i) => ({ value: (is! * i) / lines, label: i % (lines / 2) === 0 ? formatTick((is! * i) / lines) : null })) : [];

  // The lines go from one edge of the block to the other: two charts one over the other share their hours, however long their numbers are.
  const rim = axes ? 0 : 4;
  const numbers = Math.max(rim, ...ticks.map(({ label }) => (label === null ? 0 : edge + (room ?? Math.max(NUMBER, Math.ceil(widthOf(label, font)))) + 8)));
  const left = bars ? numbers : rim;
  const right = width - rim;
  const base = height - (axes ? 26 : 2);
  const plotTop = !axes ? 4 : names ? 30 : 24;
  const x = (at: number) => left + ((at - view[0]) / (view[1] - view[0])) * (right - left);
  const y = (value: number) => base - (tens ? Math.log(Math.max(value, tens.low) / tens.low) / Math.log(tens.top / tens.low) : value / top) * (base - plotTop);

  const marks = axes ? events.filter((event) => event.at >= view[0] && event.at <= view[1]).toReversed() : [];
  // A name never covers a number of the scale.
  const placed = placeLabels(marks.map((event) => ({ x: x(event.at), width: names && (names === "all" || event.tone === "bad") ? widthOf(event.label, font) * 1.08 : null })), numbers, right - (axes ? 8 : 0));

  const last = now !== undefined && to[1] >= now - 1000 ? "Now" : null;
  const hours = axes ? timeTicks(to, Math.max(2, Math.floor((right - left) / (width < 420 ? 72 : 86)))) : { step: 0, ticks: [] };
  const end = right - edge - (last ? 50 : 16);
  return {
    numbers, rim, left, right, edge, base, plotTop, top, x, y, ticks, last,
    valueAt: (py: number) => { const share = (base - py) / (base - plotTop); return tens ? tens.low * (tens.top / tens.low) ** share : share * top; },
    marker: width < 420 ? 2.5 : 3.5,
    time: (px: number) => Math.min(view[1], Math.max(view[0], view[0] + ((px - left) / (right - left)) * (view[1] - view[0]))),
    hours: hours.ticks.map((at) => ({ at, label: tickLabel(at, hours.step) })).filter(({ at }) => x(at) >= Math.max(left, edge) + 16 && x(at) <= end),
    events: marks.map((event, i) => ({ event, place: placed[i]! })),
  };
}
export type Layout = ReturnType<typeof layOut>;

interface MarksProps extends Pick<ChartProps, "limit" | "wrong"> {
  id: string;
  kind: NonNullable<ChartProps["kind"]>;
  series: readonly ChartSeries[];
  buckets: Buckets;
  past: Buckets | null;
  layout: Layout;
  /** Index of the only series being read. */
  shown: number | null;
  frame: Frame;
}

const inkOf = (tone: ChartSeries["tone"]) => (tone === "bad" ? "var(--k-bad)" : `var(--k-data-${tone})`);
const fillOf = (tone: ChartSeries["tone"]) => (tone === "bad" ? "var(--k-fill-bad)" : tone === 1 ? "var(--k-fill)" : `color-mix(in srgb, var(--k-data-${tone}) var(--k-chart-solid), var(--k-ground))`);
export const toneStyle = (tone: ChartSeries["tone"]) => ({ "--tone": inkOf(tone), "--fill": fillOf(tone) }) as CSSProperties;
/** For a name beside its square: the colour the mark has in this kind of chart. */
export const legendStyle = (tone: ChartSeries["tone"], kind: ChartProps["kind"]) => ({ "--tone": kind === "count" && tone === "bad" ? fillOf(tone) : inkOf(tone) }) as CSSProperties;
const crisp = (n: number) => Math.round(n) + 0.5;

/** What is known before anything has come: the lines of the scale and the hours. Its numbers are known with the answer: until then their places are empty. */
export function Scale({ layout, waiting }: { layout: Layout; waiting: boolean }) {
  const { rim, right, edge, base, plotTop, x, y, ticks, hours, last } = layout;
  return (
    <>
      {ticks.map(({ value }) => {
        const at = y(value);
        return at < plotTop - 6 || at > base + 1 || (waiting && value === 0) ? null : <path key={value} className={value === 0 ? css.axis : css.grid} d={`M${rim} ${crisp(at)}H${right}`} />;
      })}
      {waiting && <Numbers layout={layout} waiting />}
      {hours.map(({ at, label }) => <text key={at} x={x(at)} y={base + 21} textAnchor="middle">{label}</text>)}
      {last && <text className={css.strong} x={right - edge} y={base + 21} textAnchor="end">{last}</text>}
    </>
  );
}

/** The numbers of the scale, each just over its line. Over the curve too, which never crosses a digit. The ground is zero: it is not written. */
export function Numbers({ layout: { base, plotTop, edge, y, ticks }, waiting = false }: { layout: Layout; waiting?: boolean }) {
  return ticks.map(({ value, label }) => {
    const at = y(value);
    if (label === null || at < plotTop - 6 || at > base - 16) return null;
    return waiting ? <rect key={value} className={css.hole} data-wait="" x={edge} y={at - 15} width={NUMBER} height={8} /> : <text key={value} className={css.number} x={edge} y={at - 7}>{label}</text>;
  });
}

/** The heads of what happened, over the numbers: the ground of a digit would eat a corner of one that is beside it. */
export const Heads = ({ layout: { events, marker, plotTop, x } }: { layout: Layout }) => events.map(({ event }) => <rect key={`${event.at}${event.label}`} className={css.solid} style={toneStyle(event.tone ?? 2)} x={crisp(x(event.at)) - marker} y={plotTop - 8} width={marker * 2} height={marker * 2} />);

/** The static layer: drawn when the data, the size, the zoom or the series being read change. A cursor never touches it. */
export function Marks({ id, kind, series, buckets, past, layout, shown, limit, wrong = [], frame }: MarksProps) {
  const { left, right, edge, base, plotTop, x, y, events } = layout;
  const Series = kind === "count" ? Counts : kind === "bars" ? Bars : Levels;
  const [first, end] = touching(buckets, frame.view);
  // A step still filling would make last week seem to fall at the edge.
  const beforeAt = (i: number): Point | null => (past?.values[0]![i] == null || ((kind === "count" || kind === "bars") && past.partial[i]) ? null : [x(buckets.origin + i * buckets.size), y(past.values[0]![i]!)]);
  // A mark is wrong or it is not, never half of it.
  const snap = (at: number, round: (n: number) => number) => x(buckets.origin + round((at - buckets.origin) / buckets.size) * buckets.size);
  const bands = wrong.map(([from, to]) => ({ from: snap(from, Math.floor), to: snap(to, Math.ceil) })).map(({ from, to }) => ({ from, wide: to - from })).filter(({ from, wide }) => from < right && from + wide > left);
  return (
    <>
      <clipPath id={`${id}clip`}><rect x={left} y={0} width={Math.max(0, right - left)} height={base + 1} /></clipPath>
      {bands.length > 0 && <clipPath id={`${id}wrong`}>{bands.map(({ from, wide }, i) => <rect key={i} x={Math.max(left, from)} y={0} width={Math.min(right, from + wide) - Math.max(left, from)} height={base + 1} />)}</clipPath>}
      {bands.length > 0 && <rect className={css.wrong} x={left} y={0} width={right - left} height={base} clipPath={`url(#${id}wrong)`} />}
      {events.map(({ event }) => {
        const at = crisp(x(event.at));
        return (
          <g key={`${event.at}${event.label}`} style={toneStyle(event.tone ?? 2)}>
            <path className={css.event} d={`M${at} ${plotTop - 4}V${base}`} />
          </g>
        );
      })}
      <g clipPath={`url(#${id}clip)`}><g data-comes={kind === "bars" ? "up" : undefined} style={{ "--base": `${base}px` } as CSSProperties}>
        {past && <path className={css.before} d={runs(Array.from({ length: Math.max(0, end - first + 1) }, (_, i) => beforeAt(first + i))).map((run) => stepped(run, x(buckets.size) - x(0))).join("")} />}
        <Series {...{ id, series, buckets, layout, shown }} range={[first, end]} />
        {bands.length > 0 && <g clipPath={`url(#${id}wrong)`}><Series {...{ buckets, layout, shown }} id={`${id}red`} series={series.map((one) => ({ ...one, tone: "bad" as const }))} range={[first, end]} /></g>}
      </g></g>
      {limit && (
        <>
          <path className={css.limit} data-over={kind === "bars" || undefined} data-pulled={limit.onMove && ""} data-bad={limit.passed || undefined} d={`M${left} ${crisp(y(limit.value))}H${right}`} />
          {/* Bars run behind the words. */}
          {kind === "bars" && limit.label !== "" && !limit.onMove && <rect className={css.plate} x={right - edge - limit.label.length * 6.3 - 6} y={y(limit.value) - 22} width={limit.label.length * 6.3 + 12} height={20} />}
          <text className={css.name} data-pulled={limit.onMove && ""} data-bad={limit.passed || undefined} {...(limit.onMove ? { x: (left + right) / 2 + 22, y: y(limit.value) - 9 } : { x: right - edge, y: y(limit.value) - 7, textAnchor: "end" as const })}>{limit.label}</text>
        </>
      )}
      {events.map(({ event, place }) => { const name = readName(event.label); return place && (
        <text key={`${event.at}${event.label}`} className={css.name} data-event="" data-code={(name && !isSentence(name)) || undefined} x={x(event.at) + (place.side === "before" ? -9 : 9)} y={plotTop + place.row * NAME_ROW} textAnchor={place.side === "before" ? "end" : "start"}>{name?.map((piece, i) => <tspan key={i} data-ink={piece.ink}>{piece.text}</tspan>) ?? event.label}</text>
      ); })}
    </>
  );
}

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

interface SeriesProps extends Pick<MarksProps, "id" | "series" | "buckets" | "layout" | "shown"> {
  range: [first: number, last: number];
}

/** Durations, levels, queues: a line. */
function Levels({ id, series, buckets, layout, shown, range: [first, last] }: SeriesProps) {
  const { base, x, y } = layout;
  const width = x(buckets.size) - x(0);
  // One mark past each edge, so a line leaves the plot instead of stopping in it.
  const from = Math.max(0, first - 1);
  const to = Math.min(buckets.count - 1, last + 1);
  return series.map((one, i) => {
    const points = Array.from({ length: Math.max(0, to - from + 1) }, (_, n): Point | null => {
      const value = buckets.values[i]![from + n];
      return value == null ? null : [x(buckets.origin + (from + n) * buckets.size), y(value)];
    });
    const parts = runs(points).map((run) => ({ run, path: stepped(run, width) }));
    return (
      <g key={one.id} style={toneStyle(one.tone)} className={css.series} data-bad={one.tone === "bad" ? "" : undefined} data-dim={shown !== null && shown !== i ? "" : undefined}>
        {one.fill && (
          <>
            <linearGradient id={`${id}shade${i}`} x2="0" y2="1"><stop className={css.shade} /><stop offset="1" className={css.shade} data-end="" /></linearGradient>
            <path fill={`url(#${id}shade${i})`} d={parts.map(({ run, path }) => under(path, run[0]![0], run.at(-1)![0] + width, base)).join("")} />
          </>
        )}
        <path className={css.line} d={parts.map(({ path }) => path).join("")} />
      </g>
    );
  });
}

/** Counts: each one stands on the baseline, in steps as wide as the time it adds up. What went wrong is solid. */
function Counts({ series, buckets, layout, shown, range: [first, last] }: SeriesProps) {
  const { base, x, y } = layout;
  const width = x(buckets.size) - x(0);
  return series.map((one, i) => {
    const bad = one.tone === "bad";
    // The step still filling, and those beside a hole, are fainter: their count is smaller than the truth.
    const draw = (part: boolean) => runs(Array.from({ length: Math.max(0, last - first + 1) }, (_, n): Point | null => {
      const value = buckets.values[i]![first + n];
      if (value == null || buckets.partial[first + n] !== part) return null;
      const height = base - y(value);
      // A few among thousands still show, as a line no thinner than any other. Next to nothing is nothing.
      return [x(buckets.origin + (first + n) * buckets.size), i === 0 ? base - height : height < 0.45 ? base : Math.min(base - 1.5, base - height)];
    })).map((run) => {
      const path = stepped(run, width);
      return { path, area: under(path, run[0]![0], run.at(-1)![0] + width, base) };
    });
    return (
      <g key={one.id} style={toneStyle(one.tone)} className={css.series} data-dim={shown !== null && shown !== i ? "" : undefined}>
        {[false, true].map((part) => {
          const drawn = draw(part);
          return drawn.length === 0 ? null : (
            <g key={String(part)} className={css.count} data-part={part ? "" : undefined}>
              <path className={bad ? css.solid : css.area} d={drawn.map(({ area }) => area).join("")} />
              {!bad && <path className={css.line} d={drawn.map(({ path }) => path).join("")} />}
            </g>
          );
        })}
      </g>
    );
  });
}

/** How thick the top of a bar is: as the line of a curve. */
const CAP = 2;
/** One bar for each length of time: the whole, with its parts taken from the top. Drawn as every curve is: a soft ground, and its bright line on top. */
function Bars({ series, buckets, layout, shown, range: [first, last] }: SeriesProps) {
  const { x, y } = layout;
  const wide = x(buckets.size) - x(0);
  const width = Math.max(1.5, wide - Math.max(1.5, wide * 0.18));
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, n) => {
    const index = first + n;
    const whole = buckets.values[0]![index];
    if (whole == null) return null;
    const from = x(buckets.origin + index * buckets.size) + (wide - width) / 2;
    let left = whole;
    // The parts from the top down, then what remains.
    const pieces = [...series.keys()].slice(1).map((i) => {
      const top = left;
      left = Math.max(0, left - (buckets.values[i]![index] ?? 0));
      return { i, top, bottom: left };
    });
    return (
      <g key={index} className={css.count} data-part={buckets.partial[index] ? "" : undefined}>
        {[{ i: 0, top: left, bottom: 0 }, ...pieces].map(({ i, top, bottom }) => {
          if (top <= bottom) return null;
          const height = Math.max(CAP, y(bottom) - y(top) - (bottom > 0 ? 1.5 : 0));
          const place = { x: from, y: y(bottom) - (bottom > 0 ? 1.5 : 0) - height, width };
          return <g key={i} className={css.series} style={toneStyle(series[i]!.tone)} data-dim={shown !== null && shown !== i ? "" : undefined}>{height > CAP && <rect className={css.area} {...place} y={place.y + CAP} height={height - CAP} />}<rect className={css.cap} {...place} height={CAP} /></g>;
        })}
      </g>
    );
  });
}

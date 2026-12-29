import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { keepTime, lastTime, useArrival, usePlan, Wire } from "../arrive.tsx";
import { sizeOf } from "./chart.tsx";
import css from "./chart.module.css";
import { compactTick } from "./format.ts";
import { Framed } from "./framed.tsx";
import { useChartGroup } from "./group.tsx";
import { EventName, layOut, NUMBER, Scale, type Size } from "./marks.tsx";
import type { Span } from "./scale.ts";

/** One thing where it stands: when, how much, and what it is of. 2: what is read. 1: like it, without what is read. 0: all the others. */
export type Dotted = readonly [at: number, value: number, of: 0 | 1 | 2];
/** The square of a dot, and how large it is in it. */
const [CELL, DOT] = [5, 4];
/** Past this many times the middle one, a value is read by its order: a second beside a minute. */
const SPREAD = 60;
const NONE: readonly Dotted[] = [];

/** From nothing up, or each line ten times the one under it when the largest leaves no room to the others. */
function reachOf(dots: readonly Dotted[], limit: number) {
  const values = dots.map(([, value]) => value).toSorted((a, b) => a - b);
  const [middle, highest] = [values[Math.floor(values.length / 2)] ?? 0, Math.max(values.at(-1) ?? 0, limit)];
  const least = values.find((value) => value > 0) ?? highest;
  return { highest, lowest: middle > 0 && highest > middle * SPREAD ? Math.max(least, middle / 1000) : null };
}

/** Thousands of things, each a dot at its moment and its height, on the squares of one grid: where two fall on one, the one that is read is seen. What they were chosen by is a line across, its value in the scale. */
export function Scatter({ title, dots = NONE, limit, format = compactTick, framed, waiting = false }: { title: string; dots?: readonly Dotted[]; limit?: number; format?: (value: number) => string; /** The period that was asked, where the drawing is of a longer one. */ framed?: Span; waiting?: boolean }) {
  const { clock, events, now } = useChartGroup();
  const frame = useSyncExternalStore(clock.onFrame, () => clock.frame, () => clock.frame);
  const plot = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const node = plot.current!;
    const seen = new ResizeObserver(() => { const { width, height } = node.getBoundingClientRect(); if (width > 0) setSize(sizeOf(node, width, height)); });
    seen.observe(node);
    return () => seen.disconnect();
  }, []);
  useArrival(plot, { waiting, ready: size !== null });
  const { highest, lowest } = usePlan(`reach ${title}`, useMemo(() => (waiting ? undefined : reachOf(dots, limit ?? 0)), [waiting, dots, limit]), { highest: 1000, lowest: 1 });
  const numbered = `numbers ${title}`;
  const said = limit === undefined ? undefined : format(limit);
  const layout = size && layOut({ size, frame, axes: true, names: "all", inset: true, whole: false, events, formatTick: format, now, highest: [highest, highest], lowest: lowest ?? undefined, beside: said, room: waiting ? (lastTime(numbered) ?? NUMBER) : undefined });
  const taken = waiting || !layout ? 0 : layout.left - size.edge - 8;
  useEffect(() => { if (taken && document.fonts.status === "loaded") keepTime(numbered, taken); });
  const at = layout && limit !== undefined ? Math.round(layout.y(limit)) : null;
  // The value of the limit takes the place of a number it would touch.
  const scale = layout && { ...layout, ticks: at === null ? layout.ticks : layout.ticks.map((tick) => (Math.abs(layout.y(tick.value) - at) < 18 ? { ...tick, label: null } : tick)) };
  return (
    <div ref={plot} data-piece="chart" className={css.scatter} role="img" aria-label={title} aria-busy={waiting || undefined}>
      {scale && (
        <svg className={css.layer} aria-hidden="true">
          <Scale layout={scale} waiting={waiting} />
          {!waiting && (
            <>
              {scale.events.map(({ event }) => <path key={`${event.at}${event.label}`} className={css.came} d={`M${Math.round(scale.x(event.at)) + 0.5} 4V${scale.base}`} />)}
              <g data-comes="">{drawn(dots, scale, limit === undefined || at === null ? null : [limit, at]).map((d, of) => <path key={of} className={css.dotted} data-of={of} d={d} />)}</g>
              {at !== null && <><path className={css.limit} d={`M${scale.left} ${at + 0.5}H${scale.right}`} /><text className={css.strong} x={scale.left - 8} y={at + 4} textAnchor="end">{said}</text></>}
              {framed && <Framed layout={scale} of={framed} />}
              {scale.events.map(({ event, place }) => <EventName key={`${event.at}${event.label}`} {...{ event, place }} x={scale.x(event.at)} y={14 + place.row * 20} />)}
            </>
          )}
        </svg>
      )}
      {scale && waiting && <Wire left={scale.left} right={size.width - scale.right} bottom={size.height - scale.base - 1} tall={scale.base - scale.plotTop} />}
    </div>
  );
}

/** One path for each kind, and one dot at most for each square. What is over the limit never touches its line, nor what is under it. */
function drawn(dots: readonly Dotted[], { x, y, left, right, base }: NonNullable<ReturnType<typeof layOut>>, limit: readonly [value: number, y: number] | null) {
  const wide = Math.max(1, Math.floor((right - left) / CELL));
  const [seen, paths] = [new Map<number, number>(), ["", "", ""]];
  for (const [at, value, of] of dots) {
    const across = Math.min(wide - 1, Math.floor((x(at) - left) / CELL));
    if (across < 0) continue;
    const up = Math.max(1, Math.ceil((base - 1 - y(value)) / CELL));
    const place = (!limit ? up : value >= limit[0] ? Math.max(up, Math.ceil((base + DOT - limit[1]) / CELL)) : Math.max(1, Math.min(up, Math.floor((base - 2 - limit[1]) / CELL)))) * wide + across;
    if ((seen.get(place) ?? -1) < of) seen.set(place, of);
  }
  for (const [place, of] of seen) paths[of] += `M${Math.round(left) + (place % wide) * CELL} ${base - 1 - Math.floor(place / wide) * CELL}h${DOT}v${DOT}h-${DOT}z`;
  return paths;
}

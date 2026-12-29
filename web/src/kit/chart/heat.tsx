import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { times } from "../../lib/say.ts";
import { Hole, useArrival } from "../arrive.tsx";
import { useBlockAside } from "../sheet.tsx";
import { Amount } from "../unit.tsx";
import { block } from "../blocks.ts";
import { moment, tickLabel } from "./format.ts";
import { useChartGroup } from "./group.tsx";
import css from "./heat.module.css";
import { timeTicks } from "./scale.ts";

const [LEFT, RIGHT, FOOT] = [52, 6, 26];
/** While it waits: as many sizes as an answer has most of the time, on sixty moments. */
const [LEVELS, MOMENTS] = [9, 60];
const NONE: readonly never[] = [];
/** From none to the most. */
const SHADES = [0, 1, 2, 3, 4, 5, 6];
const cell = (left: number, right: number, top: number, foot: number) => block(left, top, Math.max(1, right - left - 1), Math.max(1, foot - top - 1));

type HeatProps = {
  title: string;
  /** Its figures are said elsewhere. */
  quiet?: boolean;
} & ({ waiting: true } | {
  waiting?: false;
  start: number;
  step: number;
  /** The last count of a moment is of those over every limit. */
  limits: readonly number[];
  moments: readonly (readonly number[])[];
  usual: number;
  slow: number;
  format: (value: number | null) => string;
  formatTick: (value: number) => string;
});

/** How a measure spreads: one column for each moment, one row for each size: the bluer, the more there were. It shares the cursor of the other charts. */
export function Heat(props: HeatProps) {
  const { title, quiet = false } = props;
  const { start, step, limits, moments, usual, slow, format, formatTick } = props.waiting ? { start: 0, step: 0, limits: NONE, moments: NONE, usual: 0, slow: 0, format: String, formatTick: String } : props;
  const waiting = props.waiting ?? false;
  const { clock, now } = useChartGroup();
  const frame = useSyncExternalStore(clock.onFrame, () => clock.frame, () => clock.frame);
  const aside = useBlockAside();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const hair = useRef<SVGLineElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  useArrival(box, { waiting, ready: width > 0 });
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => { const { width: w, height: h } = entry!.contentRect; setSize({ width: w, height: h }); });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  const [from, to] = frame.view;
  const levels = waiting ? LEVELS : limits.length + 1;
  const [wide, tall] = [Math.max(1, width - LEFT - RIGHT), Math.max(1, height - FOOT)];
  const x = (at: number) => LEFT + ((at - from) / (to - from)) * wide;
  const row = tall / levels;
  // No column thinner than a mark that can be seen.
  const join = Math.max(1, Math.ceil(7 / Math.max(0.1, (step / (to - from)) * wide)));
  const columns = useMemo(() => Array.from({ length: Math.ceil(moments.length / join) }, (_, i) => Array.from({ length: levels }, (__, level) => moments.slice(i * join, (i + 1) * join).reduce((sum, sizes) => sum + (sizes[level] ?? 0), 0))), [moments, join, levels]);
  const most = Math.max(1, ...columns.flat());
  // One path for each shade, and not a node for each cell.
  const cells = (shade: number) => columns.map((sizes, i) => {
    const [a, b] = [Math.round(Math.max(LEFT, x(start + i * step * join))), Math.round(Math.min(LEFT + wide, x(start + (i + 1) * step * join)))];
    return b - a < 1 ? "" : sizes.map((many, level) => (Math.ceil(6 * Math.sqrt(many / most)) === shade ? cell(a, b, Math.round(tall - (level + 1) * row), Math.round(tall - level * row)) : "")).join("");
  }).join("");
  const pointed = useRef<{ x: number; y: number } | null>(null);
  const hours = timeTicks([from, to], Math.max(2, Math.floor(wide / 86)));
  useEffect(() => {
    if (waiting) return;
    const paint = () => {
      const { cursor } = clock;
      const line = hair.current;
      if (!line || !tip.current) return;
      const on = cursor !== null && cursor.at >= from && cursor.at <= to;
      line.style.visibility = on ? "visible" : "hidden";
      const across = on ? Math.round(x(cursor.at)) : 0;
      line.setAttribute("x1", String(across));
      line.setAttribute("x2", String(across));
      const mine = on && cursor.owner === id && pointed.current !== null;
      tip.current.toggleAttribute("data-on", mine);
      if (!mine) return;
      const index = Math.floor((cursor.at - start) / (step * join));
      const level = Math.min(levels - 1, Math.max(0, levels - 1 - Math.floor(pointed.current!.y / row)));
      const many = columns[index]?.[level] ?? 0;
      const [low, high] = [limits[level - 1], limits[level]];
      const [when, what] = tip.current.children;
      when!.textContent = moment(start + index * step * join, step * join, [from, to], true);
      what!.textContent = `${times(many, "time", "times")} ${low === undefined ? `under ${format(high!)}` : high === undefined ? `over ${format(low)}` : `from ${format(low)} to ${format(high)}`}`;
      const { offsetWidth } = tip.current;
      tip.current.style.translate = `${Math.round(across + 16 + offsetWidth > width ? across - 16 - offsetWidth : across + 16)}px ${Math.round(Math.max(0, Math.min(tall - 56, pointed.current!.y - 28)))}px`;
    };
    paint();
    return clock.onCursor(paint);
  });
  const point = (event: PointerEvent) => {
    const { left, top } = box.current!.getBoundingClientRect();
    pointed.current = { x: event.clientX - left, y: event.clientY - top };
    clock.point({ at: Math.min(to, Math.max(from, from + ((event.clientX - left - LEFT) / wide) * (to - from))), owner: id });
  };
  const hand = waiting ? {} : { role: "img", "aria-label": `${title}: half are under ${format(usual)}, 95% under ${format(slow)}`, onPointerMove: point, onPointerDown: point, onPointerLeave: () => { pointed.current = null; clock.point(null); } };
  return (
    <figure data-piece="chart" className={css.heat} aria-label={title}>
      {aside && !quiet && createPortal(<span className={css.facts} data-legend="">{[["p50", usual], ["p95", slow]].map(([name, value]) => <span key={name}>{name}<b>{waiting ? <Hole w={40} /> : <Amount>{format(value as number)}</Amount>}</b></span>)}</span>, aside)}
      <div ref={box} className={css.plot} {...hand}>
        {width > 0 && (
          <svg aria-hidden="true">
            {waiting && Array.from({ length: LEVELS }, (_, level) => <path key={level} d={`M${LEFT} ${Math.round(tall - level * row) - 0.5}H${LEFT + wide}`} strokeDasharray={`${wide / MOMENTS - 1} 1`} />)}
            <g data-comes="up">
              {SHADES.map((shade) => <path key={shade} className={css.cell} data-none={shade === 0 || undefined} opacity={shade ? shade / 6 : undefined} d={cells(shade)} />)}
            </g>
            {limits.map((limit, i) => (i % 2 === 1 || levels * 20 < tall / 2) && <text key={limit} x={LEFT - 10} y={tall - (i + 1) * row + 4.5} textAnchor="end">{formatTick(limit)}</text>)}
            {hours.ticks.filter((at) => x(at) >= LEFT + 16 && x(at) <= LEFT + wide - (now ? 60 : 20)).map((at) => <text key={at} x={x(at)} y={height - 5} textAnchor="middle">{tickLabel(at, hours.step)}</text>)}
            {now !== undefined && <text data-now="" x={LEFT + wide} y={height - 5} textAnchor="end">Now</text>}
            <line ref={hair} y1={0} y2={tall} />
          </svg>
        )}
        <div ref={tip} className={css.tip} aria-hidden="true"><b /><span /></div>
      </div>
    </figure>
  );
}

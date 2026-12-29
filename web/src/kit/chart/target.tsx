import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { count, length } from "../../lib/say.ts";
import { Hole, useArrival, Wire } from "../arrive.tsx";
import { block } from "../blocks.ts";
import { useBlockAside } from "../sheet.tsx";
import { Amount } from "../unit.tsx";
import { moment, tickLabel } from "./format.ts";
import { ChartGroup, useChartGroup } from "./group.tsx";
import { timeTicks } from "./scale.ts";
import css from "./target.module.css";

/** Over the plot, for a name; the strip under it; the hours. */
const [ROOF, STRIP, FOOT] = [12, 84, 30];
/** A letter of the scale. */
const LETTER = 7.4;
/** Nearer than that to the goal, a line of the scale would write over it. */
const APART = 24;
const HOUR = 3_600_000;

interface TargetProps {
  /** What is measured. */
  title: string;
  /** The first moment, and how long each value stands for, in ms. */
  start: number;
  step: number;
  /** null: nothing was measured. */
  values: readonly (number | null)[];
  goal: number;
  /** It is wrong under the goal, not over it. */
  isLeast: boolean;
  /** What each side is called: "Above target", "Below target". The good one first. */
  sides: readonly [good: string, bad: string];
  format: (value: number) => string;
  /** The values are seconds: the scale goes by minutes and hours. */
  isTime?: boolean;
  /** The most it can be: 100 for a share. */
  most?: number;
  /** The last value is of now. */
  isNow?: boolean;
  /** One moment, with its name: when it fired. */
  mark?: { at: number; label: string };
  /** How many, under it, on the same hours. */
  strip?: { label: string; start: number; step: number; values: readonly number[]; bad?: boolean };
  height?: number;
}

/** One value against its goal: what is on the good side of it is blue, what is on the other is coral, and the goal is the line between them. */
export function Target(props: (TargetProps & { waiting?: false }) | { waiting: true; title: string; height?: number; strip?: boolean }) {
  if (props.waiting) return <Waits {...props} />;
  const { start, step, values, isNow } = props;
  const end = start + values.length * step;
  return <ChartGroup period={[start, end]} now={isNow ? end : undefined}><Drawn {...props} /></ChartGroup>;
}
const TALL = 300;
function Waits({ title, height = TALL, strip }: { title: string; height?: number; strip?: boolean }) {
  const aside = useBlockAside();
  return <figure key="waiting" data-piece="chart" className={css.target} aria-label={title} style={{ height }}>{aside && createPortal(<span className={css.sides} data-legend="">{[96, 96].map((w, i) => <span key={i}><Hole w={w} /></span>)}</span>, aside)}<Wire bottom={FOOT} tall={height - FOOT - ROOF} />{strip && <Wire bottom={FOOT + STRIP} />}</figure>;
}

type Point = readonly [x: number, wide: number, value: number];
function Drawn({ title, start, step, values, goal, isLeast, sides, format, isTime = false, most, mark, strip, height = TALL }: TargetProps) {
  const { clock, now } = useChartGroup();
  const frame = useSyncExternalStore(clock.onFrame, () => clock.frame, () => clock.frame);
  const aside = useBlockAside();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const hair = useRef<SVGLineElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  // The edge: from the side of the block to its words, less on a phone.
  const [{ width, edge }, setRoom] = useState({ width: 0, edge: 0 });
  useArrival(box, { ready: width > 0 });
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setRoom({ width: entry!.contentRect.width, edge: parseFloat(getComputedStyle(entry!.target).getPropertyValue("--k-edge")) }));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  const [from, to] = frame.view;
  const isGood = (value: number) => (isLeast ? value >= goal : value <= goal);
  const known = values.filter((value) => value !== null);
  const { low, high, ticks } = scaleOf([...known, goal], isTime, most);
  const left = edge + Math.ceil(Math.max(...[...ticks, goal].map((one) => format(one).length)) * LETTER) + 14;
  const base = height - FOOT - (strip ? STRIP : 0);
  const [wide, tall] = [Math.max(1, width - left), base - ROOF - 16];
  const x = (at: number) => Math.round(left + ((at - from) / (to - from)) * wide);
  const y = (value: number) => Math.round(ROOF + ((high - value) / (high - low)) * tall);
  const middle = y(goal);
  const points = values.flatMap((value, i): Point[] => (value === null ? [] : [[x(start + i * step), x(start + (i + 1) * step) - x(start + i * step), value]]));
  const hours = timeTicks([from, to], Math.max(2, Math.floor(wide / 110)));
  const last = values.findLast((value) => value !== null) ?? null;
  const long = (good: boolean) => known.filter((value) => isGood(value) === good).length * step;
  // From the step it was in: that is where the line crosses.
  const at = mark && x(Math.max(from, start + Math.floor((mark.at - start) / step) * step));
  const named = mark && nameAt({ at: at!, long: Math.ceil(mark.label.length * LETTER), right: width - edge - (last === null ? 0 : Math.ceil(format(last).length * LETTER) + 12), points, middle, y });

  useEffect(() => {
    const paint = () => {
      const { cursor } = clock;
      if (!hair.current || !tip.current) return;
      const index = cursor === null ? -1 : Math.floor((cursor.at - start) / step);
      const value = values[index];
      const isOn = cursor !== null && value !== undefined;
      hair.current.style.visibility = isOn ? "visible" : "hidden";
      tip.current.toggleAttribute("data-on", isOn);
      if (!isOn) return;
      const across = x(cursor.at);
      hair.current.setAttribute("x1", String(across));
      hair.current.setAttribute("x2", String(across));
      const [when, what, more] = tip.current.children;
      when!.textContent = moment(start + index * step, step, [from, to], true);
      what!.textContent = value === null ? "Nothing measured" : `${format(value)}, ${sides[isGood(value) ? 0 : 1].toLowerCase()}`;
      const many = strip && strip.values[Math.floor((cursor.at - strip.start) / strip.step)];
      more!.textContent = many === undefined ? "" : `${count(many)} ${strip!.label.toLowerCase()}`;
      const { offsetWidth } = tip.current;
      tip.current.style.translate = `${across + 16 + offsetWidth > width ? across - 16 - offsetWidth : across + 16}px ${ROOF}px`;
    };
    paint();
    return clock.onCursor(paint);
  });
  const point = ({ clientX }: PointerEvent) => clock.point({ at: Math.min(to - 1, Math.max(from, from + ((clientX - box.current!.getBoundingClientRect().left - left) / wide) * (to - from))), owner: id });
  return (
    <figure data-piece="chart" className={css.target} aria-label={title} style={{ height }}>
      {aside && createPortal(<span className={css.sides} data-legend="">{sides.map((side, i) => <span key={side} data-bad={i === 1 || undefined}><i />{side}<b><Amount>{lasted(long(i === 0))}</Amount></b></span>)}</span>, aside)}
      <div ref={box} className={css.plot} role="img" aria-label={`${title}: ${last === null ? "nothing measured" : format(last)}, ${format(goal)} ${isLeast ? "at least" : "at most"}`} onPointerMove={point} onPointerDown={point} onPointerLeave={() => clock.point(null)}>
        {width > 0 && (
          <svg aria-hidden="true">
            <path className={css.grid} d={ticks.map((one) => `M${left} ${y(one) + 0.5}H${width}`).join("")} />
            <g data-comes="up">
              {[true, false].map((good) => {
                const mine = points.filter(([, , value]) => isGood(value) === good);
                return mine.length > 0 && (
                  <g key={String(good)} data-bad={!good || undefined}>
                    <pattern id={`${id}${good}`} patternUnits="userSpaceOnUse" x={left} y={middle} width={8} height={8}><path d="M2 2h2v2h-2zM6 6h2v2h-2z" /></pattern>
                    {[css.ground, undefined].map((name, i) => <path key={i} className={name} fill={name ? undefined : `url(#${id}${good})`} d={mine.map(([px, w, value]) => `M${px} ${middle}V${y(value)}h${w}V${middle}z`).join("")} />)}
                    <path className={css.line} d={lineOf(points, (value) => isGood(value) === good, y, middle)} />
                  </g>
                );
              })}
            </g>
            <path className={css.goal} d={`M${left} ${middle + 0.5}H${width}`} />
            {ticks.map((one) => <text key={one} x={edge} y={y(one) + 4.5}>{format(one)}</text>)}
            <text data-lit="" x={edge} y={middle + 4.5}>{format(goal)}</text>
            {named && <text data-name="" x={named.x} y={named.y} textAnchor={named.isLate ? "end" : "start"}>{mark.label}</text>}
            {last !== null && <text data-end="" data-bad={!isGood(last) || undefined} x={width - edge} y={endOf(points.filter(([px, w]) => px + w > width - edge - 60).map(([, , value]) => y(value)), y(last), middle, isGood(last) === isLeast, base)} textAnchor="end">{format(last)}</text>}
            {strip && <Strip {...{ strip, x, left, width, base, height, edge }} />}
            {!strip && <path className={css.axis} d={`M0 ${base + 0.5}H${width}`} />}
            {hours.ticks.filter((one) => x(one) >= left && x(one) <= width - (now ? 96 : 60)).map((one) => <text key={one} x={x(one)} y={height - 9}>{tickLabel(one, hours.step)}</text>)}
            {now !== undefined && <text data-lit="" x={width - edge} y={height - 9} textAnchor="end">Now</text>}
            <line ref={hair} y1={0} y2={height - FOOT} />
          </svg>
        )}
        <div ref={tip} className={css.tip} aria-hidden="true"><b /><span /><span /></div>
      </div>
    </figure>
  );
}

function Strip({ strip: { label, start, step, values, bad }, x, left, width, base, height, edge }: { strip: NonNullable<TargetProps["strip"]>; x: (at: number) => number; left: number; width: number; base: number; height: number; edge: number }) {
  // No bar thinner than a mark that can be seen.
  const join = Math.max(1, Math.ceil(7 / Math.max(0.1, x(start + step) - x(start))));
  const bars = Array.from({ length: Math.ceil(values.length / join) }, (_, i) => ({ at: Math.max(left, x(start + i * join * step)), to: Math.min(width, x(start + (i + 1) * join * step)), many: values.slice(i * join, (i + 1) * join).reduce((sum, one) => sum + one, 0) }));
  const top = Math.max(...bars.map(({ many }) => many));
  const foot = height - FOOT;
  const room = STRIP - 36;
  const highest = bars.find(({ many }) => many === top);
  // Beside it when those next to it are low, or else over it.
  const isFree = highest !== undefined && bars.every(({ at, many }) => at < highest.to - 1 || at > highest.to + 40 || (many / top) * room < room - 14) && highest.to < width - 48;
  return (
    <>
      <path className={css.axis} d={`M0 ${base + 0.5}H${width}M0 ${foot + 0.5}H${width}`} />
      <text x={edge} y={base + 22}>{label}</text>
      <path data-comes="up" className={css.bars} data-bad={bad || undefined} d={bars.map(({ at, to, many }) => (many > 0 && to - at > 1 ? block(at + 1, foot - Math.max(3, Math.round((many / top) * room)), to - at - 2, Math.max(3, Math.round((many / top) * room))) : "")).join("")} />
      {top > 0 && highest && <text data-lit="" x={isFree ? highest.to + 8 : (highest.at + highest.to) / 2} y={foot - room + (isFree ? 11 : -7)} textAnchor={isFree ? "start" : "middle"}>{count(top)}</text>}
    </>
  );
}

/** The steps on one side, each run of them closed on the goal where it crossed it. */
function lineOf(points: readonly Point[], isMine: (value: number) => boolean, y: (value: number) => number, middle: number) {
  return points.map(([px, w, value], i) => {
    if (!isMine(value)) return "";
    const [before, after] = [points[i - 1], points[i + 1]];
    const isNext = before !== undefined && before[0] + before[1] === px;
    const starts = isNext && isMine(before[2]) ? "V" : `M${px} ${isNext ? middle : y(value)}V`;
    const crosses = after !== undefined && px + w === after[0] && !isMine(after[2]);
    return `${starts}${y(value)}H${px + w}${crosses ? `V${middle}` : ""}`;
  }).join("");
}
/** Beside the moment, over what is drawn there: after it or before it, where that stands nearest to the goal. */
function nameAt({ at, long, right, points, middle, y }: { at: number; long: number; right: number; points: readonly Point[]; middle: number; y: (value: number) => number }) {
  const overOf = (from: number) => Math.min(middle, ...points.filter(([px, w]) => px < from + long && px + w > from).map(([, , value]) => y(value))) - 12;
  const [after, before] = [overOf(at + 12), overOf(at - 12 - long)];
  const isLate = at + 12 + long > right || before > after;
  return { isLate, x: isLate ? at - 12 : at + 12, y: Math.max(12, isLate ? before : after) };
}
/** The value of now, on the far side of its line, clear of the goal and of what is under the plot. */
function endOf(near: readonly number[], at: number, middle: number, isAbove: boolean, base: number) {
  const [top, foot] = [Math.min(at, middle, ...near), Math.max(at, middle, ...near)];
  return isAbove ? (top < 26 ? middle + 22 : top - 9) : foot + 24 > base ? Math.min(at, middle) - 9 : foot + 22;
}
/** By days, by hours, then by minutes: the two sides are compared, not timed. */
const lasted = (ms: number) => ms === 0 ? "0 min" : length(ms >= 48 * HOUR ? Math.round(ms / 24 / HOUR) * 24 * HOUR : ms >= 12 * HOUR ? Math.round(ms / HOUR) * HOUR : Math.round(ms / 60_000) * 60_000);

const TIMES = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14_400, 28_800, 43_200, 86_400, 172_800, 604_800];
/** From a little under the lowest to a little over the highest, with two or three lines at round values, none of them on the goal: that one has its own. */
export function scaleOf(values: readonly number[], isTime: boolean, most?: number): { low: number; high: number; ticks: number[] } {
  const goal = values.at(-1)!;
  const [least, top] = [Math.min(...values), Math.max(...values)];
  const span = top - least || Math.abs(goal) * 0.2 || 1;
  const low = least >= 0 ? Math.max(0, least - span * 0.14) : least - span * 0.14;
  const high = Math.min(most !== undefined && top <= most ? most : Infinity, top + span * 0.2);
  const power = 10 ** Math.floor(Math.log10((high - low) / 3));
  const by = (isTime ? TIMES : [1, 2, 5, 10].map((one) => Number((one * power).toPrecision(3)))).find((one) => one >= (high - low) / 3.4) ?? high - low;
  const ticks: number[] = [];
  for (let one = Math.ceil(low / by - 1e-9) * by; one <= high + by * 1e-6; one += by) ticks.push(Number(one.toPrecision(10)));
  return { low, high, ticks: ticks.filter((one) => Math.abs(one - goal) / (high - low) > APART / 200) };
}

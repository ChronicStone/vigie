import { useId, useLayoutEffect, useRef, useState } from "react";
import { Hole, useArrival, Wire } from "./arrive.tsx";
import { block } from "./blocks.ts";
import { tickLabel } from "./chart/format.ts";
import { Ground } from "./chart/ground.tsx";
import { timeTicks } from "./chart/scale.ts";
import css from "./sketch.module.css";

type Values = readonly (number | null)[];
/** What a small drawing is a drawing of: it looks like the chart it stands for. */
export type SketchOf =
  /** What goes up and down. `usual`: where it stands most of the time. */
  | { is: "steps"; values: Values; usual?: number }
  /** How many in each moment, and of those how many went wrong. */
  | { is: "columns"; values: Values; bad?: readonly number[] }
  /** What somebody did in each moment, from 0 to 1. 0 is there and idle, null is not there. `gone`: it stopped without a word. */
  | { is: "signs"; values: Values; gone?: boolean }
  /** So few that each one can be seen. */
  | { is: "moments"; values: Values }
  /** Something that went wrong, and did not. */
  | { is: "calm"; many: number }
  /** How many of each size in each moment, the small ones first. What is past `slow` stands out. */
  | { is: "cloud"; moments: readonly (readonly number[])[]; slow: number };
/** With it there is a scale, the hours, and the highest moment is lit with how much it was. */
export type SketchAxis = { start: number; step: number; isNow: boolean; format: (value: number) => string };

/** Over what is drawn, for a name, and the hours under it; a letter of the scale; from one cell to the next, and the cell. */
const [ROOF, FOOT, LETTER, CELL, TALL] = [16, 28, 7.4, 6, 4];
/** Beside a cloud, for the name of its line. */
const NAME = 36;

/** A chart as small as a stamp, for a list of dashboards: under two figures, with no legend and no cursor. `axis`: it has room for its scale. */
export function Sketch({ of, axis, height, bad }: { of?: SketchOf; axis?: SketchAxis; height: number; bad?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [{ width, edge }, setRoom] = useState({ width: 0, edge: 0 });
  useArrival(box, { waiting: !of, ready: width > 0 });
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setRoom({ width: entry!.contentRect.width, edge: parseFloat(getComputedStyle(entry!.target).getPropertyValue("--k-edge")) }));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={box} data-piece="sketch" className={css.sketch} data-bad={bad || undefined} style={{ height }} aria-hidden="true">
      {!of ? <Wire bottom={axis ? FOOT : 0} tall={height - (axis ? FOOT : 0)} /> : width > 0 && <svg width={width} height={height}><Drawn {...{ of, axis, height, width, edge }} /></svg>}
      {!of && axis && <span><Hole w={40} /><Hole w={40} /></span>}
    </div>
  );
}

function Drawn({ of, axis, height, width, edge }: { of: SketchOf; axis?: SketchAxis; height: number; width: number; edge: number }) {
  const id = useId();
  const [base, right] = [axis ? height - FOOT : of.is === "steps" || of.is === "signs" ? height : height - 12, of.is === "signs" ? (axis ? width - edge : width) : of.is === "cloud" ? width - edge - NAME : of.is === "steps" || axis ? width : width - edge];
  const values = "values" in of ? of.values : [];
  const top = Math.max(0, ...values.map((value) => value ?? 0)) || 1;
  const left = of.is === "signs" ? (axis ? edge : 0) : axis && of.is !== "cloud" ? edge + Math.ceil(Math.max(axis.format(top).length, axis.format(0).length) * LETTER) + 12 : of.is === "steps" ? 0 : edge;
  const isSized = axis !== undefined && of.is !== "cloud" && of.is !== "signs";
  const roof = isSized || (axis && of.is === "signs") ? ROOF : 2;
  const slot = (right - left) / Math.max(1, "moments" in of ? of.moments.length : of.is === "calm" ? of.many : values.length);
  const x = (i: number) => Math.round(left + i * slot);
  const y = (value: number) => Math.round(base - (value / top) * (base - roof));
  // The last of those that were the highest: the nearest to now.
  const peak = isSized ? values.findLastIndex((value) => value === top) : -1;
  return (
    <>
      {isSized && <path className={css.grid} d={[top, top / 2].map((one) => `M${left} ${y(one) + 0.5}H${right}`).join("")} />}
      {of.is === "steps" && <Steps {...{ id, values, x, y, base, left, peak }} usual={of.usual} right={right} />}
      {of.is === "columns" && <Columns {...{ values, x, y, base, peak, slot }} bad={of.bad} />}
      {of.is === "moments" && <Moments {...{ values, x, base, top, slot, peak, left, right }} tall={base - roof} />}
      {of.is === "signs" && <Signs {...{ values, base, left, right }} alone={!axis} gone={of.gone} tall={base - roof} />}
      {of.is === "calm" && <Calm {...{ x, base, slot }} many={of.many} tall={base - roof} />}
      {of.is === "cloud" && <Cloud {...{ x, base, slot, left, right }} moments={of.moments} slow={of.slow} tall={base - roof} />}
      {axis && <Axis {...{ axis, top, x, y, base, left, right, edge, peak, height }} many={"moments" in of ? of.moments.length : values.length} isSized={isSized} />}
    </>
  );
}

type Place = { x: (i: number) => number; base: number; slot: number };
function Steps({ id, values, x, y, base, left, right, usual, peak }: Omit<Place, "slot"> & { id: string; values: Values; y: (value: number) => number; left: number; right: number; usual?: number; peak: number }) {
  const line = values.map((value, i) => (value === null ? "" : `${i === 0 || values[i - 1] === null ? "M" : "L"}${x(i)} ${Math.min(base - 1, y(value))}H${x(i + 1)}`)).join("");
  return (
    <>
      <Ground id={id} left={left} base={base} />
      <g data-comes="up">
        <path fill={`url(#${id})`} d={values.map((value, i) => (value ? block(x(i), y(value), x(i + 1) - x(i), base - y(value)) : "")).join("")} />
        <path className={css.line} d={line} />
      </g>
      {usual !== undefined && <path className={css.usual} d={`M${left} ${y(usual) + 0.5}H${right}`} />}
      {peak >= 0 && <path className={css.lit} d={block(x(peak), y(values[peak]!), Math.max(8, x(peak + 1) - x(peak)), base - y(values[peak]!))} />}
    </>
  );
}

/** Cells on one another, as many as there were. */
function Columns({ values, bad, x, y, base, peak, slot }: Place & { values: Values; bad?: readonly number[]; y: (value: number) => number; peak: number }) {
  const wide = Math.max(2, Math.floor(slot) - (slot > 16 ? 4 : 2));
  const paths = { on: "", bad: "", lit: "" };
  values.forEach((value, i) => {
    if (!value) return;
    const cells = Math.max(1, Math.round((base - y(value)) / CELL));
    const wrong = Math.min(cells, bad?.[i] ? Math.max(1, Math.round((bad[i] / value) * cells)) : 0);
    for (let cell = 0; cell < cells; cell++) paths[i === peak ? "lit" : cell >= cells - wrong ? "bad" : "on"] += block(x(i), base - cell * CELL - TALL, wide, TALL);
  });
  return <g data-comes="up"><path className={css.on} d={paths.on} /><path className={css.wrong} d={paths.bad} /><path className={css.lit} d={paths.lit} /></g>;
}

/** Three blocks at most, over a line that says there was nothing between them. */
function Moments({ values, x, base, top, slot, peak, left, right, tall }: Place & { values: Values; top: number; peak: number; left: number; right: number; tall: number }) {
  const [wide, high] = [Math.max(4, Math.min(14, Math.floor(slot) - 2)), Math.floor((tall - 6) / 3)];
  const draw = (isMine: (i: number) => boolean) => values.map((value, i) => (value && isMine(i) ? Array.from({ length: Math.max(1, Math.round((value / top) * 3)) }, (_, nth) => block(x(i), base - 5 - (nth + 1) * high, wide, high - 3)).join("") : "")).join("");
  return <><path className={css.usual} d={`M${left} ${base - 0.5}H${right}`} /><g data-comes="up"><path className={css.on} d={draw((i) => i !== peak)} /><path className={css.lit} d={draw((i) => i === peak)} /></g></>;
}

/** A column for each moment, in cells over one line. The busiest one is white: the nearest to now, when several were. */
function Signs({ values: all, gone, alone, base, left, right, tall }: { /** No hours are under it, so it has its own line. */ alone: boolean; values: Values; gone?: boolean; base: number; left: number; right: number; tall: number }) {
  // Narrower than a cell, several moments are one: the most of what they did.
  const many = Math.max(1, Math.min(all.length, Math.floor((right - left) / CELL)));
  const from = (i: number) => Math.floor((i * all.length) / many);
  const values = Array.from({ length: many }, (_, i) => { const some = all.slice(from(i), from(i + 1)).filter((value) => value !== null); return some.length ? Math.max(...some) : null; });
  const last = values.findLastIndex((value) => value !== null);
  const peak = gone ? -1 : values.findLastIndex((value) => value !== null && value === Math.max(...values.map((one) => one ?? 0)) && value > 0);
  const step = (right - left) / values.length;
  const x = (i: number) => Math.round(left + i * step);
  const paths = { on: "", lit: "", none: "" };
  values.forEach((value, i) => {
    if (value === null) return;
    const cells = value > 0 ? Math.max(1, Math.round((value * tall) / CELL)) : 1;
    for (let cell = 0; cell < cells; cell++) paths[value === 0 ? "none" : i === peak ? "lit" : "on"] += block(x(i), base - 2 - cell * CELL - TALL, Math.max(2, Math.round(step) - 2), TALL);
  });
  return (
    <>
      {alone && <path className={css.axis} d={`M${left} ${base - 0.5}H${right}`} />}
      <g data-comes="up"><path className={css.none} d={paths.none} /><path className={css.on} d={paths.on} /><path className={css.lit} d={paths.lit} /></g>
      {gone && <><path className={css.wrong} d={Array.from({ length: Math.floor(tall / CELL) }, (_, cell) => block(x(last + 1), base - 2 - cell * CELL - TALL, 4, TALL)).join("")} /><path className={css.gone} d={`M${x(last + 1) + 8} ${base - 4.5}H${right}`} /></>}
    </>
  );
}

const Calm = ({ many, x, base, slot, tall }: Place & { many: number; tall: number }) => {
  const rows = Math.min(5, Math.floor(tall / 9));
  const row = (nth: number) => Array.from({ length: many }, (_, i) => block(x(i), base - nth * 9 - 6, Math.max(2, Math.floor(slot) - 2), 6)).join("");
  return <g data-comes="up"><path className={css.good} d={row(rows - 1)} /><path className={css.rest} d={Array.from({ length: rows - 1 }, (_, nth) => row(nth)).join("")} /></g>;
};

/** One alone among very many is seen one time in ten, or the few slow ones would look like as many as the others. */
const LEAST = 0.1;
/** So many of the cells of one place, never in a row, and the same ones each time it is drawn. */
const scattered = (seed: number, of: number, many: number) => Array.from({ length: of }, (_, cell) => cell).toSorted((a, b) => chance(seed, a) - chance(seed, b)).slice(0, many);
const chance = (seed: number, cell: number) => { const mixed = Math.imul(seed * 977 + cell + 1, 0x9e3779b1); return Math.imul(mixed ^ (mixed >>> 15), 0x85ebca6b) >>> 8; };
function Cloud({ moments, slow, x, base, slot, left, right, tall }: Place & { moments: readonly (readonly number[])[]; slow: number; left: number; right: number; tall: number }) {
  // From the smallest that ever was to the largest: the sizes nothing had take no room.
  const sizes = moments[0]?.length ?? 0;
  const had = Array.from({ length: sizes }, (_, size) => moments.some((one) => one[size]! > 0));
  const [first, last] = [had.indexOf(true), had.lastIndexOf(true)];
  const high = tall / Math.max(4, last - first + 1);
  const at = (size: number) => Math.round(base - (size - first + 1) * high);
  // Many in one place light all of its cells, a few light some of them.
  const [across, up] = [Math.max(1, Math.floor(slot / CELL)), Math.max(1, Math.floor(high / CELL))];
  const most = Math.max(1, ...moments.flat());
  const lit = (n: number, seed: number) => { const all = Math.max(LEAST, Math.sqrt(n / most) * across * up * 0.8); return Math.floor(all) + (chance(seed, 99) / 2 ** 24 < all % 1 ? 1 : 0); };
  const draw = (isMine: (size: number) => boolean) => moments.map((one, i) => one.map((n, size) => (n > 0 && isMine(size) ? scattered(i * 31 + size * 17, across * up, lit(n, i * 31 + size * 17)).map((cell) => block(x(i) + (cell % across) * CELL, at(size) + 1 + Math.floor(cell / across) * CELL, TALL, TALL)).join("") : "")).join("")).join("");
  return (
    <>
      <path className={css.usual} d={`M${left} ${at(slow - 1) - 0.5}H${right}`} />
      <text x={right + 8} y={at(slow - 1) + 4}>p95</text>
      <g data-comes="up"><path className={css.on} d={draw((size) => size < slow)} /><path className={css.lit} d={draw((size) => size >= slow)} /></g>
    </>
  );
}

function Axis({ axis: { start, step, isNow, format }, top, many, isSized, x, y, base, left, right, edge, peak, height }: { axis: SketchAxis; top: number; many: number; /** There is a scale of how much. */ isSized: boolean; x: (i: number) => number; y: (value: number) => number; base: number; left: number; right: number; edge: number; peak: number; height: number }) {
  const end = start + many * step;
  const hours = timeTicks([start, end], Math.max(2, Math.floor((right - left) / 110)));
  const across = (at: number) => left + ((at - start) / (end - start)) * (right - left);
  // On the side where there is room for it.
  const isLate = x(peak) > left + 96;
  return (
    <>
      <path className={css.axis} d={`M${left} ${base + 0.5}H${right}`} />
      {isSized && <><text x={edge} y={y(top) + 4.5}>{format(top)}</text><text x={edge} y={base + 4}>{format(0)}</text></>}
      {hours.ticks.filter((at) => across(at) < right - (isNow ? 96 : 60)).map((at) => <text key={at} x={across(at)} y={height - 9}>{tickLabel(at, hours.step)}</text>)}
      {isNow && <text data-lit="" x={isSized ? right - edge : right} y={height - 9} textAnchor="end">Now</text>}
      {peak >= 0 && <text data-named="" x={isLate ? x(peak) - 8 : x(peak + 1) + 12} y={y(top) + 4.5} textAnchor={isLate ? "end" : "start"}>{tickLabel(start + peak * step, step)} <tspan>{format(top)}</tspan></text>}
    </>
  );
}

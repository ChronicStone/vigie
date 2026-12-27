import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { TraceBox, TraceField } from "@server/api/trace-list.ts";
import { length as said, times } from "@web/lib/say.ts";
import { useArrival } from "../kit/arrive.tsx";
import { tickLabel } from "../kit/chart/format.ts";
import { timeTicks } from "../kit/chart/scale.ts";
import { usePlan, Wire } from "../kit/index.ts";
import css from "./traces.module.css";

/** A dot that failed is larger than one that did not, while they are few. */
const [DOT, LOUD, FEW, REACH] = [3, 5, 120, 14];
const ROUND = [1, 10, 100, 1000, 10_000, 60_000, 600_000, 3_600_000, 36_000_000];
const [TOP, FOOT] = [14, 8];
/** To a tenth of a pixel: thousands of dots are one short path. */
const round = (px: number) => Math.round(px * 10) / 10;

/** From a little under the quickest to a little over the slowest, and never less than two lines. */
function heightsOf(of: TraceField): readonly [low: number, high: number] {
  let [least, most] = [Infinity, -Infinity];
  for (const [, y] of of.cells) { least = Math.min(least, y); most = Math.max(most, y + 1); }
  if (least > most) return FIRST;
  const [a, z] = [least / of.tenfold - 0.25, most / of.tenfold + 0.1];
  return z - a < 2 ? [(a + z) / 2 - 1, (a + z) / 2 + 1] : [a, z];
}
const FIRST = [0.7, 4.2] as const;

/** Every trace: when it began, and how long it took on a scale where each line is ten times the one below. Press a dot, or draw a box around some. While it waits, its hours are known and its scale is the one of last time. */
export function Field({ of, from, to, box, here, onBox, onDot }: {
  of: TraceField | undefined; from: number; to: number;
  box: TraceBox | null; /** The trace in the rail. */ here: { t: number; duration: number } | null;
  onBox: (box: TraceBox | null) => void; /** The part of the picture its dot stands for. */ onDot: (box: TraceBox) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const drawn = useRef<HTMLDivElement>(null);
  const start = useRef<[number, number] | null>(null);
  const [[room, tall], setRoom] = useState([800, 220]);
  useEffect(() => {
    const seen = new ResizeObserver(() => frame.current && setRoom([frame.current.clientWidth, frame.current.clientHeight]));
    if (frame.current) seen.observe(frame.current);
    return () => seen.disconnect();
  }, []);
  const length = Math.max(1, to - from);
  const heights = useMemo(() => of && heightsOf(of), [of]);
  const [low, high] = usePlan("trace field", heights, FIRST);
  useArrival(frame, { waiting: !of });
  const scale = (tall - TOP - FOOT) / (high - low);
  const x = (time: number) => ((time - from) / length) * room;
  const y = (level: number) => tall - FOOT - (level - low) * scale;
  const level = (at: number) => low + (tall - FOOT - at) / scale;

  const dots = useMemo(() => {
    if (!of) return null;
    const most = of.cells.reduce((all, [, , n]) => Math.max(all, n), 1);
    const paths = ["", "", "", ""];
    const broken = ["", "", "", ""];
    const loud = of.failed <= FEW;
    for (const [cx, cy, n, failed] of of.cells) {
      const [px, py] = [((cx + 0.5) / of.across) * room, tall - FOOT - ((cy + 0.5) / of.tenfold - low) * scale];
      const dot = (size: number) => `M${round(px - size / 2)} ${round(py - size / 2)}h${size}v${size}h-${size}z`;
      const dense = (many: number) => (most < 4 ? 3 : Math.round((Math.log(many) / Math.log(most)) * 3));
      if (failed) broken[loud ? 3 : dense(failed)] += dot(loud ? LOUD : DOT);
      // Where several fall on one dot it is denser: four steps are as many as the eye keeps apart.
      if (!failed) paths[dense(n)] += dot(DOT);
    }
    return <g data-comes="">{paths.map((path, i) => path && <path key={i} d={path} data-dense={i} />)}{broken.map((path, i) => path && <path key={`bad ${i}`} d={path} data-dense={i} data-bad="" />)}</g>;
  }, [of, room, tall, low, scale]);
  const { step, ticks } = useMemo(() => timeTicks([from, to], Math.max(2, Math.floor(room / 110))), [from, to, room]);
  const lines = ROUND.map((ms) => ({ ms, at: Math.round(y(Math.log10(ms))) + 0.5 })).filter(({ at }) => at > 4 && at < tall - 2);
  // The words stand on their line, and under it at the very top. One that would touch the words below it stays silent.
  const worded = lines.map(({ ms, at }) => ({ ms, y: at < 24 ? at + 15 : at - 6 })).filter(({ y: here }, i, all) => i === 0 || all[i - 1]!.y - here > 20);

  const placed = (one: TraceBox) => ({ left: x(one.from), width: Math.max(2, x(one.to) - x(one.from)), top: y(Math.log10(one.most)), height: Math.max(2, y(Math.log10(one.least)) - y(Math.log10(one.most))) });
  const spot = (event: PointerEvent): [number, number] => { const area = frame.current!.getBoundingClientRect(); return [Math.min(room, Math.max(0, event.clientX - area.left)), Math.min(tall, Math.max(0, event.clientY - area.top))]; };
  const move = (event: PointerEvent) => {
    if (!start.current) return;
    const [[ax, ay], [bx, by], { style, dataset }] = [start.current, spot(event), drawn.current!];
    if (Math.hypot(ax - bx, ay - by) < 6 && !dataset.on) return;
    dataset.on = "";
    Object.assign(style, { left: `${Math.min(ax, bx)}px`, width: `${Math.abs(ax - bx)}px`, top: `${Math.min(ay, by)}px`, height: `${Math.abs(ay - by)}px` });
  };
  const drop = (event: PointerEvent) => {
    const [a, b] = [start.current, spot(event)];
    start.current = null;
    if (!a || !of) return;
    const dragged = drawn.current!.dataset.on !== undefined;
    delete drawn.current!.dataset.on;
    const area = ([ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]): TraceBox => ({ from: Math.round(from + (Math.min(ax, bx) / room) * length), to: Math.round(from + (Math.max(ax, bx) / room) * length), least: 10 ** level(Math.max(ay, by)), most: 10 ** level(Math.min(ay, by)) });
    if (dragged) return onBox(area(a, b));
    // The nearest dot, one that failed first: it lies on top.
    let near: [number, number] | null = null;
    let away = REACH;
    for (const [cx, cy, , failed] of of.cells) {
      const [px, py] = [((cx + 0.5) / of.across) * room, y((cy + 0.5) / of.tenfold)];
      const far = Math.hypot(px - b[0], py - b[1]) - (failed ? 3 : 0);
      if (far < away) { away = far; near = [cx, cy]; }
    }
    if (!near) return onBox(null);
    const [cx, cy] = near;
    onDot({ from: Math.floor(from + (cx / of.across) * length), to: Math.ceil(from + ((cx + 1) / of.across) * length), least: 10 ** (cy / of.tenfold) * 0.999, most: 10 ** ((cy + 1) / of.tenfold) * 1.001 });
  };
  return (
    <div ref={frame} className={css.field} role="img" aria-label={of ? `${times(of.traces, "trace")}, ${of.failed} failed` : "Traces"} aria-busy={!of || undefined} onPointerDown={(event) => { if (event.button !== 0) return; start.current = spot(event); if (event.pointerType === "mouse") event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={(event) => event.pointerType === "mouse" && move(event)} onPointerUp={drop} onPointerCancel={() => { start.current = null; }}>
      <svg width={room} height={tall} aria-hidden="true">
        {lines.map(({ ms, at }) => <path key={ms} d={`M0 ${at}H${room}`} data-line="" />)}
        {dots}
        {here && !box && here.t >= from && here.t <= to && <rect x={x(here.t) - 5} y={y(Math.log10(Math.max(0.01, here.duration))) - 5} width={10} height={10} />}
        {worded.map(({ ms, y: here }) => <text key={ms} x={20} y={here}>{said(ms)}</text>)}
        {ticks.filter((tick) => x(tick) > 96 && x(tick) < room - 24).map((tick) => <text key={tick} x={x(tick)} y={tall - 8} textAnchor="middle">{tickLabel(tick, step)}</text>)}
      </svg>
      {!of && <Wire bottom={FOOT + 18} />}
      {box && <div className={css.box} style={placed(box)} />}
      <div ref={drawn} className={css.box} data-drawing="" />
    </div>
  );
}

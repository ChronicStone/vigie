import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { TraceBox, TraceField, TraceIs, TraceSum } from "@server/api/trace-list.ts";
import { count, length as said, times } from "@web/lib/say.ts";
import { useArrival } from "../kit/arrive.tsx";
import { tickLabel } from "../kit/chart/format.ts";
import { Framed } from "../kit/chart/framed.tsx";
import { type Span, timeTicks } from "../kit/chart/scale.ts";
import { Amount, Hole, Legend, usePlan, Wire } from "../kit/index.ts";
import css from "./traces.module.css";

/** A square of 4 px every 5: what falls on the same one is one, and none covers another. */
const [DOT, EVERY, REACH] = [4, 5, 14];
const ROUND = [1, 10, 100, 1000, 10_000, 60_000, 600_000, 3_600_000, 36_000_000];
/** The words of the scale stand beside the dots, and the hours under them. */
const [TOP, FOOT, SCALE, EDGE] = [20, 28, 72, 20];

type Cells = TraceField["cells"][TraceIs];
/** From a little under the quickest to a little over the slowest, and never less than two lines. */
function heightsOf(cells: Cells, tenfold: number): readonly [low: number, high: number] {
  let [least, most] = [Infinity, -Infinity];
  for (const [, y] of cells) { least = Math.min(least, y); most = Math.max(most, y + 1); }
  if (least > most) return FIRST;
  const [a, z] = [least / tenfold - 0.25, most / tenfold + 0.1];
  return z - a < 2 ? [(a + z) / 2 - 1, (a + z) / 2 + 1] : [a, z];
}
const FIRST = [0.7, 4.2] as const;

/** What each colour of the picture is, and how many: only those there are. */
const MARKS = [{ id: "ok", label: "OK", of: ({ traces, failed, refused }: TraceSum) => traces - failed - refused }, { id: "4xx", label: "4xx", as: "warn", of: ({ refused }: TraceSum) => refused }, { id: "failed", label: "Failed", bad: true, of: ({ failed }: TraceSum) => failed }] as const;

/** The same traces in a few figures, over their picture. */
export function FieldFacts({ of, over }: { of?: TraceSum; /** How long it is, where it is not the period that was asked. */ over?: string }) {
  const shown = usePlan("trace marks", of && MARKS.filter((mark) => mark.of(of) > 0).map(({ id }) => id as string), ["ok", "failed"]);
  const figure = (ms: number | undefined) => <b>{ms === undefined ? <Hole w={40} /> : <Amount>{said(ms)}</Amount>}</b>;
  return (
    <div className={css.facts}>
      <strong>Duration</strong>{over && <span>{over}</span>}
      {of?.traces !== 0 && <><span>p50 {figure(of?.p50)}</span><span>p95 {figure(of?.p95)}</span></>}
      <i><Legend of={MARKS.filter(({ id }) => shown.includes(id)).map(({ of: many, ...mark }) => ({ ...mark, says: of ? count(many(of)) : <Hole w={32} /> }))} /></i>
    </div>
  );
}

/** Every trace: when it began, and how long it took on a scale where each line is ten times the one below. Press a dot, or draw a box around some. While it waits, its hours are known and its scale is the one of last time. */
export function Field({ of, is, from, to, framed, now, box, here, onBox, onDot }: {
  of: TraceField | undefined; /** Only these. */ is?: TraceIs; from: number; to: number; /** The period that was asked, where the picture is of a longer one. */ framed?: Span; /** `to` is this moment. */ now?: boolean;
  box: TraceBox | null; /** The trace in the rail. */ here: { t: number; duration: number } | null;
  onBox: (box: TraceBox | null) => void; /** The part of the picture its dot stands for. */ onDot: (box: TraceBox) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const drawn = useRef<HTMLDivElement>(null);
  const start = useRef<[number, number] | null>(null);
  const [[room, tall], setRoom] = useState([800, 274]);
  useEffect(() => {
    const seen = new ResizeObserver(() => frame.current && setRoom([frame.current.clientWidth, frame.current.clientHeight]));
    if (frame.current) seen.observe(frame.current);
    return () => seen.disconnect();
  }, []);
  const length = Math.max(1, to - from);
  const cells = useMemo(() => of && (is ? of.cells[is] : Object.values(of.cells).flat()), [of, is]);
  const heights = useMemo(() => cells && heightsOf(cells, of!.tenfold), [cells, of]);
  const [low, high] = usePlan("trace field", heights, FIRST);
  useArrival(frame, { waiting: !of });
  const scale = (tall - TOP - FOOT) / (high - low);
  const wide = Math.max(1, room - SCALE - EDGE);
  const x = (time: number) => SCALE + ((time - from) / length) * wide;
  const y = (level: number) => tall - FOOT - (level - low) * scale;
  const timeAt = (at: number) => from + ((at - SCALE) / wide) * length;
  const level = (at: number) => low + (tall - FOOT - at) / scale;

  const dots = useMemo(() => {
    if (!of || !cells) return null;
    const placed = new Map<string, { at: string; n: number; failed: boolean; refused: boolean }>();
    let most = 1;
    for (const [cx, cy, n, failed, refused] of cells) {
      const [column, row] = [Math.floor((((cx + 0.5) / of.across) * wide) / EVERY), Math.floor((((cy + 0.5) / of.tenfold - low) * scale) / EVERY)];
      const key = `${column} ${row}`;
      const one = placed.get(key) ?? { at: `M${SCALE + column * EVERY} ${tall - FOOT - 1 - row * EVERY - DOT}h${DOT}v${DOT}h-${DOT}z`, n: 0, failed: false, refused: false };
      one.n += n;
      one.failed ||= failed > 0;
      one.refused ||= refused > 0;
      most = Math.max(most, one.n);
      placed.set(key, one);
    }
    // Where several are one square it is brighter: four steps are as many as the eye keeps apart. One that failed is never hidden by the others, nor one that was refused by those that went well.
    const paths = ["", "", "", ""];
    let [broken, turned] = ["", ""];
    for (const { at, n, failed, refused } of placed.values()) {
      if (failed) broken += at;
      else if (refused) turned += at;
      else paths[most < 4 ? 3 : Math.round((Math.log(n) / Math.log(most)) * 3)] += at;
    }
    return <g data-comes="">{paths.map((path, i) => path && <path key={i} d={path} data-dense={i} />)}{turned && <path d={turned} data-warn="" />}{broken && <path d={broken} data-bad="" />}</g>;
  }, [of, cells, wide, tall, low, scale]);
  const { step, ticks } = useMemo(() => timeTicks([from, to], Math.max(2, Math.floor(wide / 110))), [from, to, wide]);
  const lines = ROUND.map((ms) => ({ ms, at: Math.round(y(Math.log10(ms))) + 0.5 })).filter(({ at }) => at > 8 && at < tall - FOOT - 16);
  const last = x(to) - (now ? 76 : 24);

  // Its mark stands under its words, so it never leaves the frame.
  const picked = here && !box && here.t >= from && here.t <= to ? { x: Math.round(x(here.t)), y: Math.max(38, Math.round(y(Math.log10(Math.max(0.01, here.duration))))) } : null;

  const placed = (one: TraceBox) => ({ left: x(one.from), width: Math.max(2, x(one.to) - x(one.from)), top: y(Math.log10(one.most)), height: Math.max(2, y(Math.log10(one.least)) - y(Math.log10(one.most))) });
  const spot = (event: PointerEvent): [number, number] => { const area = frame.current!.getBoundingClientRect(); return [Math.min(room - EDGE, Math.max(SCALE, event.clientX - area.left)), Math.min(tall, Math.max(0, event.clientY - area.top))]; };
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
    if (!a || !of || !cells) return;
    const dragged = drawn.current!.dataset.on !== undefined;
    delete drawn.current!.dataset.on;
    const area = ([ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]): TraceBox => ({ from: Math.round(timeAt(Math.min(ax, bx))), to: Math.round(timeAt(Math.max(ax, bx))), least: 10 ** level(Math.max(ay, by)), most: 10 ** level(Math.min(ay, by)) });
    if (dragged) return onBox(area(a, b));
    // The nearest dot, one that failed first: it lies on top.
    let near: [number, number] | null = null;
    let away = REACH;
    for (const [cx, cy, , failed] of cells) {
      const [px, py] = [SCALE + ((cx + 0.5) / of.across) * wide, y((cy + 0.5) / of.tenfold)];
      const far = Math.hypot(px - b[0], py - b[1]) - (failed ? 3 : 0);
      if (far < away) { away = far; near = [cx, cy]; }
    }
    if (!near) return onBox(null);
    const [cx, cy] = near;
    onDot({ from: Math.floor(from + (cx / of.across) * length), to: Math.ceil(from + ((cx + 1) / of.across) * length), least: 10 ** (cy / of.tenfold) * 0.999, most: 10 ** ((cy + 1) / of.tenfold) * 1.001 });
  };
  return (
    <div ref={frame} className={css.field} role="img" aria-label={of ? `${times(of.sums[is ?? "all"].traces, "trace")}, ${of.sums[is ?? "all"].failed} failed` : "Traces"} aria-busy={!of || undefined} onPointerDown={(event) => { if (event.button !== 0) return; start.current = spot(event); if (event.pointerType === "mouse") event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={(event) => event.pointerType === "mouse" && move(event)} onPointerUp={drop} onPointerCancel={() => { start.current = null; }}>
      <svg width={room} height={tall} aria-hidden="true">
        <path d={`${lines.map(({ at }) => `M${SCALE} ${at}H${room - EDGE}`).join("")}M${SCALE} ${tall - FOOT + 0.5}H${room - EDGE}`} data-line="" />
        {dots}
        {framed && <Framed layout={{ x, left: SCALE, right: room - EDGE, base: tall - FOOT, plotTop: TOP - 8 }} of={framed} />}
        {picked && <><path d={`M${picked.x} ${picked.y - 6}v-12`} data-stem="" /><rect x={picked.x - 5} y={picked.y - 5} width={10} height={10} /><text data-here="" x={picked.x} y={picked.y - 24} textAnchor={picked.x > room - 80 ? "end" : picked.x < SCALE + 60 ? "start" : "middle"}>{said(here!.duration)}</text></>}
        {lines.map(({ ms, at }) => <text key={ms} x={SCALE - 12} y={at + 4} textAnchor="end">{said(ms)}</text>)}
        {ticks.filter((tick) => x(tick) > SCALE + 24 && x(tick) < last).map((tick) => <text key={tick} x={x(tick)} y={tall - 8} textAnchor="middle">{tickLabel(tick, step)}</text>)}
        {now && <text data-now="" x={room - EDGE} y={tall - 8} textAnchor="end">Now</text>}
      </svg>
      {!of && <Wire left={SCALE} right={EDGE} bottom={FOOT} tall={tall - FOOT - TOP} />}
      {box && <div className={css.box} style={placed(box)} />}
      <div ref={drawn} className={css.box} data-drawing="" />
    </div>
  );
}

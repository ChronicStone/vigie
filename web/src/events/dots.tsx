import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { EventCompare } from "@server/api/events.ts";
import { Hole, Read, usePlan, Wire } from "../kit/index.ts";
import { useArrival } from "../kit/arrive.tsx";
import { moment } from "../kit/chart/format.ts";
import css from "./compare.module.css";
import { amount, isTime } from "./words.ts";

const [TALL, FOOT, TOP] = [352, 28, 24];
/** Past this many times the middle one, a length is read by its order: a second beside a minute. */
const SPREAD = 60;
type Scale = { /** The least and the most, in tens, when a length is read by its order. */ tens: readonly [number, number] | null; most: number; ticks: number[] };

/** Each event where it stands: when, and how much. The brightest were asked for and have the value of the line that is on. */
export function Dots({ of, bit, span: [from, to], label }: { /** Left out while it is to come. */ of?: NonNullable<EventCompare["drawn"]>; bit: number | null; span: readonly [number, number]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(1208);
  useEffect(() => {
    const seen = new ResizeObserver(() => box.current && setRoom(box.current.clientWidth));
    if (box.current) seen.observe(box.current);
    return () => seen.disconnect();
  }, []);
  useArrival(box, { waiting: !of });
  const { field, limit = null, dots = NONE, releases = NONE } = of ?? {};
  const scale = usePlan("dots", useMemo(() => (field === undefined ? undefined : scaleOf(dots.map(([, value]) => value), limit, isTime(field))), [dots, limit, field]), { tens: null, most: 4, ticks: [1, 2, 3] });
  const y = heightIn(scale);
  const x = (t: number) => ((t - from) / Math.max(1, to - from)) * room;
  const [others, rest, mine]: [string[], string[], string[]] = [[], [], []];
  for (const [t, value, asked, bits] of dots) {
    const has = bit !== null && Math.floor(bits / 2 ** bit) % 2 === 1;
    const size = asked ? 4 : 3;
    (asked ? (has ? mine : rest) : others).push(`M${Math.round(Math.min(room - size, Math.max(0, x(t) - size / 2)))} ${Math.round(y(value) - size / 2)}h${size}v${size}h-${size}z`);
  }
  const hour = (t: number) => moment(t, 60_000, [from, to], false);
  const marks = releases.filter(({ t }) => x(t) > 4 && x(t) < room - 60).filter(({ t }, i, all) => i === all.length - 1 || x(all[i + 1]!.t) - x(t) > 64);
  const at = (left: number | undefined, top: number) => ({ "--x": left === undefined ? undefined : `${left}px`, "--y": `${top}px` }) as CSSProperties;
  const said = (key: string | number, text: React.ReactNode, place: CSSProperties, kind?: "release" | "mid" | "end" | "limit") => <span key={key} data-is={kind} style={place}>{text}</span>;
  return (
    <div ref={box} className={css.dots} role="img" aria-label={label} aria-busy={!of || undefined}>
      <svg width={room} height={TALL + FOOT} aria-hidden="true">
        {scale.ticks.map((tick) => <path key={tick} data-line="" d={`M0 ${Math.round(y(tick)) + 0.5}H${room}`} />)}
        {limit !== null && <path data-line="limit" d={`M0 ${Math.round(y(limit)) + 0.5}H${room}`} />}
        {of && <path data-line="floor" d={`M0 ${TALL + 0.5}H${room}`} />}
        {marks.map(({ t, version }) => <path key={version} data-line="release" d={`M${Math.round(x(t)) + 0.5} 0V${TALL}`} />)}
        <g data-comes=""><path d={others.join("")} /><path data-dot="rest" d={rest.join("")} /><path data-dot="with" d={mine.join("")} /></g>
      </svg>
      {!of && <Wire bottom={FOOT} />}
      {scale.ticks.filter((tick) => limit === null || Math.abs(y(tick) - y(limit)) > 22).map((tick) => said(tick, of ? amount(field!, tick) : <Hole w={28} />, at(undefined, y(tick) - 22)))}
      {limit !== null && said("limit", amount(field!, limit), at(undefined, y(limit) - 22), "limit")}
      {marks.map(({ t, version }) => said(version, <Read as="release">{version}</Read>, at(x(t) + 10, 10), "release"))}
      {said("from", hour(from), at(undefined, TALL + 4))}
      {marks.filter(({ t }) => x(t) > 90 && x(t) < room - 120).map(({ t, version }) => said(`at ${version}`, hour(t), at(x(t), TALL + 4), "mid"))}
      {said("to", hour(to), at(undefined, TALL + 4), "end")}
    </div>
  );
}
const NONE: never[] = [];

const heightIn = ({ tens, most }: Scale) => (value: number) => (tens
  ? TALL - (Math.max(0, Math.log10(Math.max(value, Number.MIN_VALUE)) - tens[0]) / Math.max(0.1, tens[1] - tens[0])) * (TALL - TOP - 20) - 6
  : TALL - (Math.max(0, value) / most) * (TALL - TOP - 20));

/** Lengths that stand on a clean line: 200 ms, 1 s, 5 min. */
const CLEAN = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 30_000, 60_000, 300_000, 600_000, 1_800_000, 3_600_000];
/** From 0 up, or by its order when the largest leaves no room to the others. */
function scaleOf(values: readonly number[], limit: number | null, time: boolean): Scale {
  const sorted = values.toSorted((a, b) => a - b);
  const [most, middle] = [Math.max(sorted.at(-1) ?? 1, limit ?? 0, Number.MIN_VALUE), sorted[Math.floor(sorted.length / 2)] ?? 1];
  const least = sorted.find((one) => one > 0) ?? 1;
  if (middle > 0 && most > middle * SPREAD) {
    const [low, high] = [Math.log10(Math.max(least, middle / 1000)), Math.log10(most)];
    return { tens: [low, high], most, ticks: Array.from({ length: Math.max(0, Math.floor(high) - Math.ceil(low) + 1) }, (_, i) => 10 ** (Math.ceil(low) + i)) };
  }
  const power = 10 ** Math.floor(Math.log10(most / 2));
  const step = (time ? CLEAN : [1, 2, 5, 10].map((one) => one * power)).find((one) => most / one <= 3.4) ?? power * 10;
  return { tens: null, most, ticks: Array.from({ length: Math.floor(most / step) }, (_, i) => (i + 1) * step) };
}

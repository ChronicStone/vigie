import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { count, day } from "../lib/say.ts";
import { useArrival } from "./arrive.tsx";
import { block } from "./blocks.ts";
import css from "./cells.module.css";

/** One hour or one day of somebody. bad: something went wrong in it. dim: there was something, and nothing came of it. */
export interface CellOf { /** When it starts. */ at: number; is: "on" | "off" | "bad" | "dim" }
/** In a row of a list, was there anything: one cell for each day, or for each hour. `month`: thirty days in a column of their own, under the dates of its head. `waiting`: how many are to come. */
export function Cells({ cells, says, waiting = 0, month }: { month?: boolean } & ({ cells: readonly CellOf[]; /** The same in words, for who cannot see it and on hover. */ says: string; waiting?: undefined } | { waiting: number; cells?: undefined; says?: undefined })) {
  const many = cells?.length ?? waiting;
  const [wide, apart] = month ? [11, 13] : many > 12 ? [4, 6] : [8, 11];
  const drawn = (is: CellOf["is"]) => (cells ?? Array.from({ length: waiting }, () => ({ is: "off" }))).map((one, i) => (one.is === is ? block(i * apart, 0, wide, 13) : "")).join("");
  return (
    <svg data-piece="cells" data-month={month || undefined} className={css.cells} width={many * apart - (apart - wide)} height={13} viewBox={`0 0 ${many * apart - (apart - wide)} 13`} preserveAspectRatio="none" role={says === undefined ? undefined : "img"} aria-label={says} aria-hidden={says === undefined || undefined}>
      {says && <title>{says}</title>}
      {(["off", "dim", "on", "bad"] as const).map((is) => { const d = drawn(is); return d && <path key={is} data-is={is} d={d} />; })}
    </svg>
  );
}

const WEEKS = [29, 22, 15, 8];
/** The head of a column of `<Cells month />`: the first day of each week over its cell, and today over the last. Where the column is short every other date goes, and Today never does. */
export function MonthDates() {
  const [now] = useState(() => Date.now());
  // Each is said as of its own day: no year in a month, not even in January.
  const said = (back: number) => day(now - back * 86_400_000, now - back * 86_400_000);
  return <span data-piece="month-dates" className={css.dates}><span>{WEEKS.map((back) => <i key={back}>{said(back)}</i>)}<b>Today</b></span></span>;
}

export interface DayOf { name: string; /** The twenty-four of it: how many there were, and of those how many were refused and how many failed. */ hours: readonly { n: number; refused: number; bad: number }[] }
const NONE = { n: 0, refused: 0, bad: 0 };
/** The squares of one hour, 3 by 3, in the order they light: first the one in the middle, then as on a die. */
const ORDER = [4, 0, 8, 2, 6, 1, 7, 3, 5];
const NAMED = [0, 6, 12, 18];

/** At which hours of which days, and how much: nine squares for each hour, the busiest one white when it is the only one, amber for what was refused, coral for what failed. `waiting`: the days that are to come, by their names. */
export function HourMap({ days, waiting }: { days: readonly DayOf[]; waiting?: undefined } | { waiting: readonly string[]; days?: undefined }) {
  const place = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(644);
  const [on, setOn] = useState<{ day: number; hour: number } | null>(null);
  useArrival(place, { waiting: waiting !== undefined });
  useLayoutEffect(() => {
    // Before it is painted: the observer comes an image later.
    setWidth(Math.round(plot.current!.clientWidth));
    const seen = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    seen.observe(plot.current!);
    return () => seen.disconnect();
  }, []);
  const all: readonly DayOf[] = days ?? waiting.map((name) => ({ name, hours: [] }));
  const counts = all.flatMap(({ hours }) => hours.map(({ n }) => n));
  const most = Math.max(0, ...counts);
  // Two that have as many are both only blue.
  const isOne = counts.filter((n) => n === most).length === 1;
  // A square, the air between two hours, and a day with the air under it.
  const [tall, gap, high] = width > 460 ? [8, 4, 30] : [4, 2, 20];
  const left = (hour: number) => Math.round((hour * (width + gap)) / 24);
  const wide = Math.max(2, Math.floor(((width + gap) / 24 - gap - 2) / 3));
  const paths = { off: "", on: "", top: "", refused: "", bad: "" };
  all.forEach(({ hours }, day) => {
    for (let hour = 0; hour < 24; hour++) {
      const { n, refused, bad } = hours[hour] ?? NONE;
      const lit = n && (most <= 9 ? n : Math.max(1, Math.round((n / most) * 9)));
      const part = (some: number) => some && Math.max(1, Math.round((some / n) * lit));
      const [failed, turned] = [part(bad), part(refused)];
      ORDER.forEach((at, i) => { paths[i >= lit ? "off" : i < failed ? "bad" : i < failed + turned ? "refused" : isOne && n === most ? "top" : "on"] += block(left(hour) + (at % 3) * (wide + 1), day * high + Math.floor(at / 3) * (tall + 1), wide, tall); });
    }
  });
  const point = ({ clientX, clientY, currentTarget }: PointerEvent) => {
    const box = currentTarget.getBoundingClientRect();
    const [day, hour] = [Math.floor((clientY - box.top) / high), Math.floor(((clientX - box.left) / box.width) * 24)];
    setOn(day >= 0 && day < all.length && hour >= 0 && hour < 24 ? { day, hour } : null);
  };
  const busiest = all.flatMap(({ name, hours }) => hours.map(({ n }, hour) => ({ n, at: `${name} ${clockOf(hour)}` }))).find(({ n }) => n > 0 && n === most);
  const read = on && (all[on.day]!.hours[on.hour] ?? NONE);
  return (
    <div ref={place} data-piece="hour-map" className={css.map} aria-hidden={waiting !== undefined || undefined}>
      <p aria-hidden="true">{NAMED.map((hour) => <span key={hour} style={{ left: left(hour) }}>{clockOf(hour)}</span>)}</p>
      <ol aria-hidden="true">{all.map(({ name }, i) => <li key={i}>{name}</li>)}</ol>
      <div ref={plot} className={css.plot} role={days && "img"} aria-label={days && (busiest ? `Busiest ${busiest.at}: ${count(busiest.n)}` : "Nothing")} onPointerMove={days && point} onPointerLeave={() => setOn(null)}>
        <svg width={width} height={all.length * high - 4} data-comes="up" aria-hidden="true">{(Object.keys(paths) as (keyof typeof paths)[]).map((is) => paths[is] && <path key={is} data-is={is} d={paths[is]} />)}</svg>
        {read && <div className={css.tip} data-after={on.hour > 11 || undefined} style={{ left: left(on.hour), top: on.day * high }} aria-hidden="true"><b>{all[on.day]!.name}, {clockOf(on.hour)}</b>{read.n ? count(read.n) : "Nothing"}{read.refused > 0 && `, ${count(read.refused)} refused`}{read.bad > 0 && `, ${count(read.bad)} failed`}</div>}
      </div>
    </div>
  );
}
const clockOf = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

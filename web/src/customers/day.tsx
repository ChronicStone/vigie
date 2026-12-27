import { useRef } from "react";
import type { Point, Visit, Way } from "@server/api/customer.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { Hole, type Kind, PixelIcon, Wire } from "../kit/index.ts";
import { useArrival } from "../kit/arrive.tsx";
import { useNarrow } from "../kit/media.ts";
import css from "./customers.module.css";
import { hoursOf } from "./words.ts";

type Period = readonly [from: number, to: number];
const at = (time: number, [from, to]: Period) => Math.max(0, Math.min(1000, ((time - from) / (to - from)) * 1000));
const label = (time: number, [from, to]: Period) => (to - from > 2 * 86_400_000 ? say.day(time) : say.clock(time));

/** A period that is over ends at its hour. */
const end = (period: Period) => (period[1] > Date.now() - 120_000 ? "Now" : label(period[1], period));

/** In a row of the list: when they were there, and each time something went wrong. */
export function Presence({ visits, marks, period }: { visits: readonly Visit[]; marks: readonly number[]; period: Period }) {
  return (
    <svg className={css.presence} viewBox="0 0 1000 18" preserveAspectRatio="none" role="img" aria-label={`${say.times(visits.length, "visit")}${marks.length ? `, trouble ${say.often(marks.length)}` : ""}`}>
      <path d="M0 9H1000" />
      {visits.map(([from, to]) => <rect key={from} x={at(from, period)} y={4} width={Math.max(8, at(to, period) - at(from, period))} height={10} />)}
      {marks.map((time, i) => <rect key={i} data-bad="" x={Math.min(988, at(time, period) - 6)} y={0} width={12} height={18} />)}
    </svg>
  );
}
/** The clock over a column of them. */
export function PresenceHours({ period }: { period: Period }) {
  return <span className={css.hours}><span>{label(period[0], period)}</span><span>{label((period[0] + period[1]) / 2, period)}</span><span>{end(period)}</span></span>;
}

const HEIGHT = 40;
function Bars({ points, step, period }: { points: readonly Point[]; step: number; period: Period }) {
  const top = Math.max(1, ...points.map(({ n }) => n));
  const width = Math.max(2.5, at(period[0] + step, period) * 0.62);
  return points.map(({ at: time, n, bad }) => {
    const tall = 6 + (n / top) * (HEIGHT - 16);
    return <rect key={time} data-bad={bad > 0 || undefined} x={at(time, period)} y={(HEIGHT - tall) / 2} width={width} height={tall} />;
  });
}
function Steps({ parts, period }: { parts: Way["parts"]; period: Period }) {
  // What went wrong is drawn last: nothing covers it.
  return parts.toSorted((a, b) => Number(a.bad ?? false) - Number(b.bad ?? false)).map(({ from, to, bad }, i) => {
    const [a, b] = [at(from, period), at(to || period[1], period)];
    // Where it went wrong has a mark, unless that was before what is drawn.
    return <g key={i} data-bad={bad || undefined}>{(b - a > 6 || !bad) && <rect data-long={bad || undefined} x={a} y={14} width={Math.max(3, b - a)} height={12} />}{bad && from >= period[0] && <rect x={Math.min(996, a)} y={10} width={5} height={20} />}</g>;
  });
}

export type Lane = { name: string; kind: Kind; to?: string; bad?: boolean; visits?: readonly Visit[]; points?: readonly Point[]; parts?: Way["parts"]; /** At the end of its lane: where it stands. */ says?: string };
/** What is known of the lanes before they come: the names that are always the same, and which are things of theirs. */
export type LaneToCome = { name: string; kind: Kind; /** How many letters stand at its end. 0: it is always there, and ends with nothing. */ says: number };
export const toCome = (lanes: readonly Lane[]): LaneToCome[] => lanes.map(({ name, kind, says }) => ({ name: says === undefined ? name : "", kind, says: says?.length ?? 0 }));

/** How wide a letter is, more or less. */
const LETTER = 6.8;
/** Everything about someone on one clock: when they were there, what they asked, and what was done for them. */
export function Lanes({ waiting, lanes = [], step = 0, period }: { waiting: readonly LaneToCome[]; lanes?: undefined; step?: undefined; period?: undefined } | { waiting?: undefined; lanes: readonly Lane[]; step: number; period: Period }) {
  const narrow = useNarrow();
  const place = useRef<HTMLDivElement>(null);
  useArrival(place, { waiting: waiting !== undefined });
  const says = (waiting ?? lanes).some((lane) => lane.says);
  return (
    <div ref={place} className={css.lanes} data-says={says || undefined} aria-hidden={waiting ? true : undefined}>
      {waiting?.map(({ name, kind, says: ends }, i) => <div key={i} className={css.lane}><span className={css.name}><PixelIcon kind={kind} size={12.6} />{name ? <span>{name}</span> : <Hole w={72} />}</span><span className={css.wire}><Wire bottom={20} /></span><span className={css.stands}>{ends > 0 && <Hole w={Math.max(56, ends * LETTER)} />}</span></div>)}
      {period && lanes.map(({ name, kind, to, bad, visits = [], points = [], parts = [], says: stands }) => (
        <div key={to ?? name} className={css.lane}>
          <span className={css.name}><PixelIcon kind={kind} size={12.6} bad={bad} />{to ? <Go to={to}>{name}</Go> : <span>{name}</span>}</span>
          <svg data-comes="curve" viewBox={`0 0 1000 ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
            {visits.map(([from, until]) => <rect key={from} x={at(from, period)} y={14} width={Math.max(3, at(until, period) - at(from, period))} height={12} />)}
            <Bars points={points} step={step} period={period} />
            <Steps parts={parts} period={period} />
          </svg>
          <span className={css.stands} data-bad={bad || undefined}>{stands}</span>
        </div>
      ))}
      <div className={css.clock} aria-hidden="true">{period ? <>{hoursOf(period, narrow ? 4 : 6).filter((time) => at(time, period) > 40 && at(time, period) < 850).map((time) => <span key={time} style={{ left: `${at(time, period) / 10}%` }}>{label(time, period)}</span>)}<b>{end(period)}</b></> : <b><Hole w={28} /></b>}</div>
    </div>
  );
}

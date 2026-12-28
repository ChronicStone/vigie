import { type CSSProperties, useEffect, useRef } from "react";
import { narrowed } from "../lib/bars.ts";
import { Hole, keepTime, lastTime, onPage, useArrival, Wire } from "./arrive.tsx";
import { Bars } from "./bars.tsx";
import css from "./beats.module.css";
import { block, stack } from "./blocks.ts";
import { clock } from "./chart/format.ts";
import { Ends } from "./ident.tsx";
import beside from "./named.module.css";
import { type Kind, PixelIcon } from "./pixel.tsx";

export interface BeatRow { name: string; kind?: Kind; /** How much it did in each step, 0 to 1. null: it said nothing. */ beats: readonly (number | null)[]; /** On the right: "64 jobs/min", "silent 41 min". */ note: string; bad?: boolean }

/** Who answers and who stopped: one lane each, on one time. Where the beats end, the line of trouble starts. `waiting`: how many lanes are to come. */
export function Beats({ rows = [], from, to, now, low, waiting }: { rows: readonly BeatRow[]; from: number; to: number; /** `to` is this moment. */ now?: boolean; /** Many rows, close to each other, with nothing but their name before them: they take the height there is and scroll over the hours. */ low?: boolean; waiting?: undefined } | { waiting: number; rows?: undefined; from: number; to: number; now?: boolean; low?: boolean }) {
  const place = useRef<HTMLDivElement>(null);
  useArrival(place, { waiting: waiting !== undefined });
  const known = onPage("beats");
  const named = waiting === undefined ? Math.min(280, Math.max(150, 24 + 8.4 * Math.max(0, ...rows.map(({ name }) => name.length)))) : (lastTime(known) ?? 150);
  useEffect(() => { if (waiting === undefined) keepTime(known, named); }, [waiting, known, named]);
  return (
    <div ref={place} data-piece="beats" className={css.beats} data-low={low || undefined} /* Many scroll: the keys reach them. */ tabIndex={low ? 0 : undefined} role={low ? "group" : undefined} aria-label={low ? "Signs of life" : undefined} style={{ "--named": `${named}px` } as CSSProperties}>
      {Array.from({ length: waiting ?? 0 }, (_, i) => <div key={i} className={css.beat}><span className={beside.named}><Hole w={96} /></span><span className={css.pulse}><Wire bottom={8} /></span><span className={css.note}><Hole w={64} /></span></div>)}
      {rows.map((row) => {
        return (
          <div key={row.name} className={css.beat}>
            <span className={beside.named}>{!low && <PixelIcon kind={row.kind ?? "worker"} bad={row.bad} />}<b data-line="" title={row.name}><Ends>{row.name}</Ends></b></span>
            {low && !row.bad ? <Bars low values={narrowed(row.beats, 60)} /> : <BeatLine beats={row.beats} bad={row.bad} />}
            <span className={css.note} data-bad={row.bad || undefined}>{row.note}</span>
          </div>
        );
      })}
      <div className={css.hours} aria-hidden="true">{(low ? [0, 1, 2, 3] : [0, 2]).map((quarter) => <span key={quarter}>{clock.format(from + (quarter * (to - from)) / 4)}</span>)}<span data-now={now || undefined}>{now ? "Now" : clock.format(to)}</span></div>
    </div>
  );
}

const LANE = 90;
/** The signs of life of one of them, alone: in the lane of a Timeline, on the hours of what it did. One stack of blocks for each moment, the more it did the higher. null: none came. */
export function BeatLine({ beats: all, bad, wrong }: { beats: readonly (number | null)[]; bad?: boolean; /** Those in which it answered, and mostly to refuse. */ wrong?: readonly boolean[] }) {
  // So many that each can be seen where it is narrow: the most of those it stands for.
  const size = Math.max(1, Math.ceil(all.length / LANE));
  const count = Math.ceil(all.length / size);
  const beats = Array.from({ length: count }, (_, i) => { const some = all.slice(i * size, (i + 1) * size).filter((beat) => beat !== null); return some.length ? Math.max(...some) : null; });
  const stopped = bad ? beats.findLastIndex((beat) => beat !== null) + 1 : count;
  const draw = (isWrong: boolean) => beats.map((beat, i) => (beat && Boolean(wrong?.slice(i * size, (i + 1) * size).includes(true)) === isWrong ? stack(i * 10, 19, Math.max(2, Math.round(beat * 5)), 7) : "")).join("");
  return (
    <svg data-comes="curve" className={css.life} viewBox={`0 0 ${count * 10 - 3} 19`} preserveAspectRatio="none" aria-hidden="true">
      <path data-is="none" d={beats.map((beat, i) => (beat === null && i < stopped ? block(i * 10, 17, 7, 2) : "")).join("")} />
      <path data-is="quiet" d={beats.map((beat, i) => (beat === 0 ? block(i * 10, 17, 7, 2) : "")).join("")} />
      <path d={draw(false)} />
      {wrong && <path data-is="bad" d={draw(true)} />}
      {stopped < count && <><path data-is="bad" d={stack(stopped * 10, 19, 5, 7)} /><path data-is="gone" d={`M${stopped * 10 + 10} 17.5H${count * 10}`} /></>}
    </svg>
  );
}

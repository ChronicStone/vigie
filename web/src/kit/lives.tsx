import { useEffect, useRef } from "react";
import { timeTicks } from "./chart/scale.ts";
import { clock } from "../lib/say.ts";
import { Hole, keepTime, lastTime, useArrival } from "./arrive.tsx";
import { Read } from "./ident.tsx";
import { useNarrow } from "./media.ts";
import css from "./lives.module.css";

/** One place that somebody holds: each had it from then to then, and `isGone`: the last one stopped without a word. */
interface Life { id: string; held: readonly { name: string; from: number; to: number; isHere?: boolean }[]; isGone?: boolean }
interface Came { name: string; at: number }

/** Under this part of the whole a name has no room: that of who was there, that of what came. */
const [WIDE, NARROW] = [{ named: 0.16, apart: 0.2 }, { named: 0.36, apart: 0.42 }];

/** Who was there, hour by hour, on one line for each place: the ones before are dim, the one that is there now is lit, and what came and made them change is a line across all of them. */
export function Lives({ lives, came = [], from, to }: { /** Undefined: they are on their way. */ lives: readonly Life[] | undefined; came?: readonly Came[]; from: number; to: number }) {
  const place = useRef<HTMLDivElement>(null);
  const { named: NAMED, apart: APART } = useNarrow() ? NARROW : WIDE;
  useArrival(place, { waiting: !lives });
  useEffect(() => { if (lives) keepTime("lives", lives.length); }, [lives]);
  const at = (time: number) => (time - from) / (to - from || 1);
  const left = (time: number) => `${(Math.max(0, at(time)) * 100).toFixed(3)}%`;
  // Their names never meet: of two that came close to each other, the last has its name.
  const named = came.filter(({ at: time }, i) => !came[i + 1] || at(came[i + 1]!.at) - at(time) > APART);
  return (
    <div ref={place} data-piece="lives" className={css.lives} aria-busy={!lives || undefined}>
      <div className={css.area}>
        {came.map((one, i) => (
          <div key={one.name} className={css.came} style={{ left: left(one.at) }} data-said={named.includes(one) || undefined} data-after={(i === came.length - 1 && at(one.at) < 1 - APART) || at(one.at) < APART || undefined}>
            {named.includes(one) && <span><b><Read as="release">{one.name}</Read></b> {clock(one.at)}</span>}
          </div>
        ))}
        {lives ? lives.map(({ id, held, isGone }) => (
          <div key={id} className={css.lane} data-comes="">
            {held.map((one) => <span key={one.from} data-named={at(one.to) - at(one.from) > NAMED || undefined} data-here={one.isHere || undefined} title={`${one.name}, ${clock(one.from)} to ${clock(one.to)}`} style={{ left: left(one.from), width: `calc(${((at(one.to) - Math.max(0, at(one.from))) * 100).toFixed(3)}% - 1px)` }}>{at(one.to) - at(one.from) > NAMED && <Read>{one.name}</Read>}</span>)}
            {isGone && held.length > 0 && <i style={{ left: left(held.at(-1)!.to) }} />}
          </div>
        )) : Array.from({ length: lastTime<number>("lives") ?? 2 }, (_, i) => <div key={i} className={css.wait} data-wait=""><Hole w="100%" as="bar" /></div>)}
      </div>
      <p className={css.hours} aria-hidden="true">{timeTicks([from, to], 5).ticks.filter((time) => at(time) < 0.86).map((time) => <span key={time} style={{ left: left(time) }}>{clock(time)}</span>)}<span data-now="">Now</span></p>
    </div>
  );
}

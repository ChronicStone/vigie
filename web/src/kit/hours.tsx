import { useRef } from "react";
import { Hole, useArrival } from "./arrive.tsx";
import { block } from "./blocks.ts";
import css from "./hours.module.css";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const NONE: readonly never[] = [];
const drawn = (hours: readonly boolean[], isOn: boolean) => HOURS.map((hour) => (Boolean(hours[hour]) === isOn ? block(0, hour * 8, 1, 7) : "")).join("");

/** At which hours of which days: one column for each day, one mark for each hour. What comes back every morning, all day long or only once is seen at once. `waiting`: how many days are to come. */
export function Hours({ days, waiting, says, first, middle }: { days: readonly { /** Its name, on hover. */ name: string; hours: readonly boolean[] }[]; waiting?: undefined; /** The same in words, for who cannot see it. */ says: string; /** Under the first day and the one in the middle. The last one is today. */ first: string; middle: string } | { waiting: number; days?: undefined; says?: undefined; first?: undefined; middle?: undefined }) {
  const place = useRef<HTMLDivElement>(null);
  useArrival(place, { waiting: waiting !== undefined });
  const all = days ?? Array.from({ length: waiting }, () => ({ name: "", hours: NONE }));
  return (
    <div ref={place} data-piece="hours" className={css.hours} aria-hidden={waiting !== undefined || undefined}>
      <div className={css.scale} aria-hidden="true">{["00", "06", "12", "18", "24"].map((hour) => <i key={hour}>{hour}</i>)}</div>
      <div className={css.days} data-comes="up" role={says === undefined ? undefined : "img"} aria-label={says}>
        {all.map(({ name, hours }, i) => <svg key={i} viewBox="0 0 1 191" preserveAspectRatio="none">{name && <title>{name}</title>}<path d={drawn(hours, false)} /><path data-on="" d={drawn(hours, true)} /></svg>)}
      </div>
      <p>{first === undefined ? <><Hole w={44} /><Hole w={44} /></> : <><span>{first}</span><span>{middle}</span></>}<span data-now="">Today</span></p>
    </div>
  );
}

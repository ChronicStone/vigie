import type { EventFigures } from "@server/api/events.ts";
import { Amount, Hole, Read } from "../kit/index.ts";
import { amount, isTime, labelOf } from "./words.ts";
import css from "./logs.module.css";

/** How the number these events are about spreads: half of them are under the first, one in twenty is over the second. What is as usual needs no word. A press on one keeps those that are over it. */
export function Spread({ of, field, onOver }: { of: EventFigures | undefined; field: string | undefined; onOver: (field: string, over: number) => void }) {
  if (of && !of.asked) return null;
  const said = (name: string, value: number | undefined) => (value === undefined || field === undefined ? <span>{name} <b><Hole w={40} /></b></span> : <button type="button" onClick={() => onOver(field, value)}>{name} <b><Amount>{amount(field, value)}</Amount></b></button>);
  // Set beside what came before, a few of them would say nothing.
  const usual = of?.before && of.events === of.of && Math.abs(of.asked!.most - of.before.most) > of.before.most * 0.1 ? of.before.most : undefined;
  return (
    <span className={css.spread}>
      {field && !/^duration(Ms)?$/.test(field) && <span><Read>{labelOf(field)}</Read></span>}
      <span>{said("Median", of?.asked?.half)}</span>
      <span>{said(!field || isTime(field) ? "Slowest 5%" : "Highest 5%", of?.asked?.most)}{usual !== undefined && <i>usually {amount(field!, usual)}</i>}</span>
    </span>
  );
}

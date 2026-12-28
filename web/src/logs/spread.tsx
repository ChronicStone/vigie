import type { EventFigures } from "@server/api/events.ts";
import { Amount, Hole, Read } from "../kit/index.ts";
import { amount, isTime, labelOf } from "./words.ts";
import css from "./logs.module.css";

/** How the number these events are about spreads: half of them are under the first, one in twenty is over the second. What is as usual needs no word. */
export function Spread({ of, field }: { of: EventFigures | undefined; field: string | undefined }) {
  if (of && !of.asked) return null;
  const said = (value: number | undefined) => <b>{value === undefined || field === undefined ? <Hole w={40} /> : <Amount>{amount(field, value)}</Amount>}</b>;
  // Set beside what came before, a few of them would say nothing.
  const usual = of?.before && of.events === of.of && Math.abs(of.asked!.most - of.before.most) > of.before.most * 0.1 ? of.before.most : undefined;
  return (
    <span className={css.spread}>
      {field && !/^duration(Ms)?$/.test(field) && <span><Read>{labelOf(field)}</Read></span>}
      <span>Median {said(of?.asked?.half)}</span>
      <span>{!field || isTime(field) ? "Slowest 5%" : "Highest 5%"} {said(of?.asked?.most)}{usual !== undefined && <i>usually {amount(field!, usual)}</i>}</span>
    </span>
  );
}

import type { TriggerRow } from "@server/api/triggers.ts";
import css from "./triggers.module.css";

const counted = (days: TriggerRow["days"], what: NonNullable<TriggerRow["days"][number]>) => days.filter((day) => day === what).length;
/** A month of one trigger, a square a day: whether it earns its place. */
export function Days({ of, people }: { of: TriggerRow["days"]; people: boolean }) {
  const [fix, done, bad] = [counted(of, "fix"), counted(of, "done"), counted(of, "bad")];
  const says = people ? `Told on ${fix} of 30 days` : `A fix on ${fix} of 30 days, a session without one on ${done}, refused on ${bad}`;
  return (
    <svg className={css.days} width={of.length * 9 - 2} height={12} role="img" aria-label={says}>
      <title>{says}</title>
      {of.map((day, i) => <rect key={i} x={i * 9} width={7} height={12} data-did={day ?? undefined} />)}
    </svg>
  );
}

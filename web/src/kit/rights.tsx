import type { CSSProperties } from "react";
import { Hole } from "./arrive.tsx";
import { Icon } from "./icon.tsx";
import { Hidden } from "./kit.tsx";
import css from "./rights.module.css";
import { Checkbox } from "./switch.tsx";

interface RightLine {
  id: string;
  says: string;
  /** For each role that is shown, whether it has it. Undefined while it waits. */
  has: readonly boolean[] | undefined;
  /** It can be given to the first one here, and taken back. */
  onChange?: (on: boolean) => void;
}
/** The rights of one family in words, each with a tick where it is held. `roles`: two that are compared, whose names are then over their ticks. */
export function RightLines({ label, roles, rows, working }: { label: string; roles?: readonly string[]; rows: readonly RightLine[]; working?: boolean }) {
  return (
    <ul className={css.lines} aria-label={label} style={{ "--ticks": roles && `repeat(${roles.length}, var(--k-tick))` } as CSSProperties}>
      {roles && <li className={css.heads} aria-hidden="true"><span />{roles.map((name) => <span key={name} title={name}>{name}</span>)}</li>}
      {rows.map(({ id, says, has, onChange }) => (
        <li key={id} data-held={has?.[0] || undefined}>
          {onChange && has ? <Checkbox on={has[0] === true} disabled={working} onChange={onChange}>{says}</Checkbox> : <span>{says}</span>}
          {(has ?? [undefined]).slice(onChange ? 1 : 0).map((held, i) => <span key={i} className={css.tick}>{held === undefined ? <Hole w={14} as="figure" /> : held ? <Icon name="check" size={18} /> : <i />}{held !== undefined && <Hidden>{`${roles ? `${roles.at(onChange ? i + 1 : i)}: ` : ""}${held ? "Yes" : "No"}`}</Hidden>}</span>)}
        </li>
      ))}
    </ul>
  );
}

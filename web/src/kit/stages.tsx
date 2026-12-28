import { useEffect } from "react";
import { Hole, keepTime, lastTime } from "./arrive.tsx";
import { Icon } from "./icon.tsx";
import { PixelIcon, type Kind } from "./pixel.tsx";
import css from "./stages.module.css";
import { withUnit } from "./unit.tsx";

/** One step of what a thing goes through. */
export interface Stage {
  id: string;
  name: string;
  /** Done, given up, stuck there, there now, not needed, or still to come. */
  state: "done" | "failed" | "held" | "now" | "skipped" | "ahead";
  /** It is wrong now: past its time, given up or stuck. */
  bad?: boolean;
  /** How long it took, how often it was tried, or that it is not there yet. */
  figure: string;
}
const DRAWN: Record<Exclude<Stage["state"], "done" | "skipped">, Kind> = { failed: "issue", held: "lock", now: "run", ahead: "clock" };
type Props = { /** Said, not drawn. */ label: string } & ({ waiting: true } | { waiting?: false; steps: readonly Stage[]; /** Whose block stands under them. */ picked: string; onPick: (id: string) => void });

/** Where one thing is, in one strip: a cell for each step it goes through, in their order. A press chooses the one that is read under it. For the steps many go through, <Reached>. */
export function Stages(props: Props) {
  const known = `steps of ${props.label}`;
  const steps = props.waiting ? undefined : props.steps;
  const many = steps?.length;
  useEffect(() => { if (many) keepTime(known, many); }, [known, many]);
  return (
    <div data-piece="stages" className={css.stages} role="group" aria-label={props.label} aria-busy={props.waiting}>
      {props.waiting ? Array.from({ length: lastTime(known) ?? 4 }, (_, i) => <div key={i} className={css.stage} data-wait="" aria-hidden="true"><Hole w={13} /><b><Hole w={[36, 52, 44, 60][i % 4]!} /></b><span><Hole w={48} /></span></div>)
        : props.steps.map(({ id, name, state, bad, figure }) => (
          <button key={id} type="button" className={css.stage} data-state={state} data-bad={bad || undefined} aria-pressed={id === props.picked} onClick={() => props.onPick(id)}>
            {state === "done" ? <Icon name="check" size={16} /> : state === "skipped" ? <Icon name="minus" size={16} /> : <PixelIcon kind={DRAWN[state]} plain />}
            <b title={name}>{name}</b>
            <span>{state === "done" ? withUnit(figure) : figure}</span>
          </button>
        ))}
    </div>
  );
}

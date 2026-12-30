import { Hole } from "./arrive.tsx";
import { Icon } from "./icon.tsx";
import { PixelIcon, type Kind } from "./pixel.tsx";
import css from "./stages.module.css";
import { withUnit } from "./unit.tsx";

/** One step of what a thing goes through. */
export interface Stage {
  id: string;
  name: string;
  /** Done, ended there by something else, given up, stuck there, there now, not needed, or still to come. */
  state: "done" | "ended" | "failed" | "held" | "now" | "skipped" | "ahead";
  /** It is wrong now: past its time, given up or stuck. */
  bad?: boolean;
  /** How long it took, how often it was tried, or that it is not there yet. */
  figure: string;
}
/** What the wait of a step keeps of it: how many letters its name and its figure have. */
export type StageToCome = readonly [name: number, figure: number];
export const stagesOf = (steps: readonly Stage[]): StageToCome[] => steps.map(({ name, figure }) => [name.length, figure.length]);
/** Of one nobody saw yet. */
const ANY: readonly StageToCome[] = [[5, 7], [7, 7], [6, 7], [8, 7]];
const DRAWN: Record<Exclude<Stage["state"], "done" | "ended" | "skipped">, Kind> = { failed: "issue", held: "lock", now: "run", ahead: "clock" };
type Props = { /** Said, not drawn. */ label: string } & ({ /** How many will come, or `stagesOf` those of the last time: then they go on where those did. */ waiting: number | readonly StageToCome[] } | { waiting?: undefined; steps: readonly Stage[]; /** Whose block stands under them. */ picked: string; onPick: (id: string) => void });

/** Where one thing is, in one strip: a cell for each step it goes through, in their order. A press chooses the one that is read under it. For the steps many go through, <Reached>. */
export function Stages(props: Props) {
  const toCome = typeof props.waiting === "number" ? Array.from({ length: props.waiting }, (_, i) => ANY[i % ANY.length]!) : props.waiting;
  return (
    <div data-piece="stages" className={css.stages} role="group" aria-label={props.label} aria-busy={toCome !== undefined}>
      {props.waiting !== undefined ? toCome!.map(([name, figure], i) => <div key={i} className={css.stage} data-wait="" aria-hidden="true"><Hole w={16} /><b><Hole w={Math.min(320, name * 7.2)} /></b><span><Hole w={figure * 6.8} /></span></div>)
        : props.steps.map(({ id, name, state, bad, figure }) => (
          <button key={id} type="button" className={css.stage} data-state={state} data-bad={bad || undefined} aria-pressed={id === props.picked} onClick={() => props.onPick(id)}>
            {state === "done" ? <Icon name="check" size={16} /> : state === "ended" || state === "skipped" ? <Icon name="minus" size={16} /> : <PixelIcon kind={DRAWN[state]} plain />}
            <b title={name}>{name}</b>
            <span>{state === "done" || state === "ended" ? withUnit(figure) : figure}</span>
          </button>
        ))}
    </div>
  );
}

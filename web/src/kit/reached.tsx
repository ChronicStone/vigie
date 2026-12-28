import { useRef, type CSSProperties } from "react";
import { count, share } from "../lib/say.ts";
import { Hole, useArrival } from "./arrive.tsx";
import { tinted } from "./pixel.tsx";
import css from "./reached.module.css";
import { useOneStop } from "./stop.ts";

export interface ReachedStep {
  id: string;
  label: string;
  /** How many came to it. */
  reached: number;
  /** Of those at the step before, from 0 to 1. null for the first, and where it says nothing. */
  share: number | null;
  /** Far fewer than usual come from the step before: it is lost there. */
  drop?: boolean;
  /** Those who stand there and are not through it, on top of those who are: "39 waiting". `bad`: they do not move. */
  there?: { count: number; says: string; bad?: boolean };
}

type Steps = { /** Said, not drawn. */ label: string; /** How high it is drawn, side by side. */ tall?: number; /** The step the page is about. */ picked?: string; /** A press on a step reads it. */ onPick?: (id: string) => void };

/** A flow, the same wherever it stands: how many came to each step, on one height. A red one is where it is lost, or where it is stuck. Side by side, one under the other where it is narrow. `waiting`: how many steps are to come, or their names when they are known. */
export function Reached({ label, steps, waiting = 5, tall = 84, picked, onPick }: Steps & { steps: readonly ReachedStep[] | undefined; waiting?: number | readonly string[] }) {
  const place = useRef<HTMLOListElement>(null);
  useArrival(place, { waiting: !steps });
  const keys = useOneStop(place);
  const most = Math.max(1, ...(steps ?? []).map(({ reached, there }) => reached + (there?.count ?? 0)));
  const part = (n: number) => `${n ? Math.max(0.8, (n / most) * 100) : 0}%`;
  const names = typeof waiting === "number" ? Array.from({ length: waiting }, () => undefined) : waiting;
  return (
    <div className={css.place}><ol ref={place} data-piece="reached" className={css.reached} data-said={steps?.some(({ there }) => there) || undefined} style={{ "--tall": `${tall}px` } as CSSProperties} aria-label={label} aria-busy={!steps || undefined} {...(onPick && keys)}>
      {steps ? steps.map(({ id, label: name, reached, share: of, drop, there }) => {
        const inside = (
          <>
            <span className={css.label} title={name}>{name}</span>
            <b data-comes="">{count(reached)}</b>
            <em data-comes="" data-bad={drop || there?.bad || undefined}>{there?.says ?? (of === null ? "" : share(of, "short"))}</em>
            <span className={css.drawing} data-comes="" aria-hidden="true"><i style={tinted(drop)} />{there && <i data-there="" data-bad={there.bad || undefined} style={there.bad ? tinted(true) : undefined} />}</span>
          </>
        );
        const common = { className: css.step, "data-on": picked === id || undefined, style: { "--came": part(reached), "--there": part(there?.count ?? 0) } as CSSProperties };
        return <li key={id}>{onPick ? <button type="button" {...common} data-press="" aria-pressed={picked === undefined ? undefined : picked === id} onClick={() => onPick(id)}>{inside}</button> : <div {...common}>{inside}</div>}</li>;
      }) : names.map((name, i) => <li key={i} aria-hidden="true"><div className={css.step} data-wait=""><span className={css.label}>{name ?? <Hole w={64 + ((i * 29) % 31)} />}</span><b><Hole w={44} /></b><em /><span className={css.drawing} /></div></li>)}
    </ol></div>
  );
}

import { useRef, type CSSProperties } from "react";
import { count, type Reading, share } from "../lib/say.ts";
import { Hole, useArrival } from "./arrive.tsx";
import { Ident } from "./ident.tsx";
import { Squares } from "./meter.tsx";
import { type Kind, PixelIcon } from "./pixel.tsx";
import css from "./reached.module.css";
import { useOneStop } from "./stop.ts";
import { withUnit } from "./unit.tsx";

export interface ReachedStep {
  id: string;
  label: string;
  kind?: Kind;
  /** Under its name: the job that does it. */
  code?: string;
  /** How many came to it. */
  reached: number;
  /** After how many: "finished", "of 57". Left out, the share says it. */
  unit?: string;
  /** Half of them took less. */
  half?: Reading;
  /** Of those at the step before, from 0 to 1. null for the first, and where it says nothing. */
  share?: number | null;
  /** Far fewer than usual come from the step before: it is lost there. */
  drop?: boolean;
  /** How many came on each day, or in each hour, the oldest first. */
  passed?: readonly number[];
  /** Those who stand there and are not through it. */
  held?: { waiting: number; failed: number; /** The cause, in two or three words: "429, too fast". */ why?: string; /** For how long: "56 d". */ since?: string; /** They do not move, or gave up. */ bad?: boolean };
}

type Steps = {
  /** Said, not drawn. */
  label: string;
  /** lanes: side by side, over the whole width of a block. rows: one under the other, in a block of a third. fan: the first one large, and those that begin when it ends on lines from it, each its own block. Where it is narrow all are rows. */
  as?: "lanes" | "rows" | "fan";
  /** How many squares the highest day has. */
  high?: number;
  /** The first and the last day that are drawn. */
  ends?: readonly [string, string];
  /** The step the page is about. */
  picked?: string;
  /** A press on a step reads it. */
  onPick?: (id: string) => void;
};

/** Seven days, until it is known how many. */
const TO_COME = [0, 0, 0, 0, 0, 0, 0];
const HIGH = { lanes: 28, rows: 5, fan: 7 };
/** One line of squares under a lane, and the same with "+11,984" after them. */
const [FITS, BESIDE] = [20, 14];

function Days({ values }: { values: readonly number[] }) {
  const top = Math.max(...values);
  const best = values.indexOf(top);
  return (
    <span className={css.days} style={{ "--many": values.length } as CSSProperties} aria-hidden="true">
      {values.map((n, i) => <i key={i} data-comes="up" data-none={n ? undefined : ""} style={{ "--part": top ? n / top : 0 } as CSSProperties}>{top > 0 && i === best && <b data-end={i >= values.length / 2 || undefined}>{count(n)}</b>}</i>)}
    </span>
  );
}

function Stands({ held, drop, reached }: Pick<ReachedStep, "held" | "drop" | "reached">) {
  const { waiting = 0, failed = 0, why, since, bad } = held ?? {};
  // Nobody came: that says nothing of how it is.
  if (!waiting && !failed && !reached && !drop) return <span className={css.stands} data-calm=""><span>–</span></span>;
  if (!waiting && !failed) return <span className={css.stands} data-bad={drop || undefined} data-calm=""><i data-square="" /><span>{drop ? "Fewer than usual" : "Healthy"}</span></span>;
  const says = [waiting && `${count(waiting)} waiting`, failed && `${count(failed)} failed`].filter(Boolean).join(", ");
  return (
    <span className={css.stands} data-bad={bad || undefined}>
      <span><b>{says}</b>{why && <span>{why}</span>}</span>
      <Squares many={waiting + failed} most={waiting + failed > FITS ? BESIDE : FITS} of={[...Array.from({ length: Math.min(failed, FITS) }, () => "bad" as const), ...Array.from({ length: Math.min(waiting, FITS) }, () => (bad ? "stopped" as const : "held" as const))]} says={says} />
      {since && <em>{since}</em>}
    </span>
  );
}

/** A flow, the same wherever it stands: at each step what it is, how many came, day by day, and who stands there with the cause. `waiting`: how many steps are to come, or their names when they are known. */
export function Reached({ label, steps, waiting = 5, as = "lanes", high = HIGH[as], ends, picked, onPick }: Steps & { steps: readonly ReachedStep[] | undefined; waiting?: number | readonly string[] }) {
  const place = useRef<HTMLOListElement>(null);
  useArrival(place, { waiting: !steps });
  const keys = useOneStop(place);
  const names = typeof waiting === "number" ? Array.from({ length: waiting }, () => undefined) : waiting;
  return (
    <div className={css.place}><ol ref={place} data-piece="reached" className={css.reached} data-as={as} style={{ "--high": high, "--rest": (steps ?? names).length - 1 } as CSSProperties} aria-label={label} aria-busy={!steps || undefined} {...(onPick && keys)}>
      {steps ? steps.map(({ id, label: name, kind = "steps", code, reached, unit, half, share: of, drop, passed, held }, i) => {
        const bad = drop || held?.bad;
        const inside = (
          <>
            <span className={css.thread}><PixelIcon kind={kind} bad={bad} head /></span>
            <span className={css.name}><strong title={name}>{name}</strong>{code && <span><Ident>{code}</Ident></span>}</span>
            <span className={css.figure} data-comes=""><b>{count(reached)}</b><small data-bad={drop || undefined}>{unit ?? (typeof of === "number" ? share(of, "short") : "")}</small></span>
            {half && <span className={css.half}>p50 <b>{withUnit(half.value, half.unit)}</b></span>}
            {passed && <Days values={passed} />}
            {passed && <span className={css.ends}>{i === 0 && ends?.map((day, end) => <span key={end}>{day}</span>)}</span>}
            <Stands held={held} drop={drop} reached={reached} />
          </>
        );
        const common = { className: css.step, "data-on": picked === id || undefined };
        return <li key={id} data-is={held?.failed ? "failed" : held?.bad ? "waits" : undefined}>{onPick ? <button type="button" {...common} data-press="" aria-pressed={picked === undefined ? undefined : picked === id} onClick={() => onPick(id)}>{inside}</button> : <div {...common}>{inside}</div>}</li>;
      }) : names.map((name, i) => (
        <li key={i} aria-hidden="true"><div className={css.step} data-wait="">
          <span className={css.thread} />
          <span className={css.name}><strong>{name || <Hole w={64 + ((i * 29) % 31)} />}</strong><span><Hole w={104} /></span></span>
          <span className={css.figure}><b><Hole w={56} /></b></span>
          <Days values={TO_COME} />
          <span className={css.ends}>{i === 0 && <Hole w={36} />}</span>
          <span className={css.stands} data-calm=""><Hole w={64} /></span>
        </div></li>
      ))}
    </ol></div>
  );
}

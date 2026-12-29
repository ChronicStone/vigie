import { useRef, type CSSProperties } from "react";
import { count, type Reading, share } from "../lib/say.ts";
import { Hole, lettersOf, useArrival, Words } from "./arrive.tsx";
import { Ident } from "./ident.tsx";
import { Squares } from "./meter.tsx";
import { type Kind, PixelIcon } from "./pixel.tsx";
import css from "./reached.module.css";
import { useOneStop } from "./stop.ts";
import { Amount, withUnit } from "./unit.tsx";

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

/** What the wait of a step keeps of it: its name, which parts of it are drawn, and how many letters say who stands there. */
export type ReachedPlace = { label: string; code: boolean; days: boolean; drop: boolean; since: boolean; says: number; why: readonly number[] };
const TO_BE: ReachedPlace = { label: "", code: true, days: true, drop: false, since: false, says: 0, why: [] };
export const placesOf = (steps: readonly ReachedStep[]): ReachedPlace[] => steps.map(({ label, code, passed, drop, held }) => ({ label, code: Boolean(code), days: passed !== undefined, drop: Boolean(drop), since: Boolean(held?.since), says: saidOf(held).length, why: lettersOf(held?.why ?? "") }));
const saidOf = ({ waiting, failed }: NonNullable<ReachedStep["held"]> = { waiting: 0, failed: 0 }) => [waiting && `${count(waiting)} waiting`, failed && `${count(failed)} failed`].filter(Boolean).join(", ");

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
/** One line of squares under a lane. Where it is narrower fewer are seen: how many there are is said over them. */
const FITS = 20;

/** One drawing for all of them: there may be ten at each of ten steps. */
function Days({ values }: { values: readonly number[] }) {
  const top = Math.max(...values);
  const best = values.indexOf(top);
  const along = (i: number) => i / Math.max(1, values.length - 1);
  return (
    <span className={css.days} style={{ "--many": values.length } as CSSProperties} aria-hidden="true">
      <i data-comes="up" style={{
        backgroundImage: values.map((n) => (n ? "var(--some)" : "var(--none)")).join(),
        backgroundPosition: values.map((_, i) => `${along(i) * 100}% 100%`).join(),
        backgroundSize: values.map((n) => `var(--wide) calc(max(5px, round(${top ? n / top : 0} * var(--high) * 5px, 5px)) - 1px)`).join(),
      }} />
      {top > 0 && <b style={best >= values.length / 2 ? { right: `calc((100% - var(--wide)) * ${1 - along(best)})` } : { left: `calc((100% - var(--wide)) * ${along(best)})` }}>{count(top)}</b>}
    </span>
  );
}

function Stands({ held, drop, reached }: Pick<ReachedStep, "held" | "drop" | "reached">) {
  const { waiting = 0, failed = 0, why, since, bad } = held ?? {};
  // Nobody came: that says nothing of how it is.
  if (!waiting && !failed && !reached && !drop) return <span className={css.stands} data-calm=""><span>–</span></span>;
  if (!waiting && !failed) return <span className={css.stands} data-bad={drop || undefined} data-calm=""><i data-square="" /><span>{drop ? "Fewer than usual" : "Healthy"}</span></span>;
  const says = saidOf(held);
  return (
    <span className={css.stands} data-bad={bad || undefined}>
      <span><b>{says}</b>{why && <span>{why}</span>}</span>
      <Squares of={[...Array.from({ length: Math.min(failed, FITS) }, () => "bad" as const), ...Array.from({ length: Math.min(waiting, FITS) }, () => (bad ? "stopped" as const : "held" as const))].slice(0, FITS)} says={says} />
      {since && <em><Amount>{since}</Amount></em>}
    </span>
  );
}

/** As high as what will stand there. */
function StandsToCome({ says, why, since, drop }: ReachedPlace) {
  if (!says) return <span className={css.stands} data-bad={drop || undefined} data-calm=""><i>{"\u00a0"}</i><Hole w={64} /></span>;
  return (
    <span className={css.stands}>
      <span><b><Hole w={says * 7} /></b>{why.length > 0 && <span><Words of={why} wide={6} /></span>}</span>
      <Squares of={[false, false, false]} says="" />
      {since && <em><Hole w={48} /></em>}
    </span>
  );
}

/** A flow, the same wherever it stands: at each step what it is, how many came, day by day, and who stands there with the cause. `waiting`: how many steps are to come, or `placesOf` those of the last time. */
export function Reached({ label, steps, waiting = 5, as = "lanes", high = HIGH[as], ends, picked, onPick }: Steps & { steps: readonly ReachedStep[] | undefined; waiting?: number | readonly ReachedPlace[] }) {
  const place = useRef<HTMLOListElement>(null);
  useArrival(place, { waiting: !steps });
  const keys = useOneStop(place);
  const places = typeof waiting === "number" ? Array.from({ length: waiting }, () => TO_BE) : waiting;
  return (
    <div className={css.place}><ol ref={place} data-piece="reached" className={css.reached} data-as={as} style={{ "--high": high, "--rest": (steps ?? places).length - 1 } as CSSProperties} aria-label={label} aria-busy={!steps || undefined} {...(onPick && keys)}>
      {steps ? steps.map(({ id, label: name, kind = "steps", code, reached, unit, half, share: of, drop, passed, held }, i) => {
        const bad = drop || held?.bad;
        const inside = (
          <>
            <span className={css.thread}><PixelIcon kind={kind} bad={bad} head /></span>
            <span className={css.name}><strong title={name}>{name}</strong>{code && <span data-line=""><Ident>{code}</Ident></span>}</span>
            <span className={css.figure} data-comes=""><b>{count(reached)}</b><small data-bad={drop || undefined}>{unit ?? (typeof of === "number" ? share(of, "short") : "")}</small></span>
            {half && <span className={css.half}>p50 <b>{withUnit(half.value, half.unit)}</b></span>}
            {passed && <Days values={passed} />}
            {passed && <span className={css.ends}>{i === 0 && ends?.map((day, end) => <span key={end}>{day}</span>)}</span>}
            <Stands held={held} drop={drop} reached={reached} />
          </>
        );
        const common = { className: css.step, "data-on": picked === id || undefined };
        return <li key={id} data-is={held?.failed ? "failed" : held?.bad ? "waits" : undefined}>{onPick ? <button type="button" {...common} data-press="" aria-pressed={picked === undefined ? undefined : picked === id} onClick={() => onPick(id)}>{inside}</button> : <div {...common}>{inside}</div>}</li>;
      }) : places.map((to, i) => (
        <li key={i} aria-hidden="true"><div className={css.step} data-wait="">
          <span className={css.thread} />
          <span className={css.name}><strong>{to.label || <Hole w={64 + ((i * 29) % 31)} />}</strong>{to.code && <span><Hole w={104} /></span>}</span>
          <span className={css.figure}><b><Hole w={56} /></b><small>{"\u00a0"}</small></span>
          {to.days && <Days values={TO_COME} />}
          {to.days && <span className={css.ends}>{i === 0 && <span><Hole w={36} /></span>}</span>}
          <StandsToCome {...to} />
        </div></li>
      ))}
    </ol></div>
  );
}

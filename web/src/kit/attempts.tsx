import { useRef, type CSSProperties } from "react";
import { FEW, placed } from "../lib/attempts.ts";
import { ahead, at as moment } from "../lib/say.ts";
import css from "./attempts.module.css";
import { Hole, useArrival } from "./arrive.tsx";
import { useOneStop } from "./stop.ts";
import { Amount } from "./unit.tsx";

export interface Attempt { id: string; /** "Try 4" */ name: string; at: number; /** null: nobody said how long. */ took: number | null; /** What it was answered: "429", "failed". */ note?: string; /** It did not go through. */ bad?: boolean; /** It has not ended. */ open?: boolean }
type Known = { label: string };
type Props = Known & ({ waiting: true } | { waiting?: false; tries: readonly Attempt[]; /** When it is tried again. */ next?: { name: string; at: number }; now: number; format: (took: number) => string; picked?: string; onPick?: (id: string) => void });

/** Each time a run was tried, one column for each, as high as it took. The last one that failed is in the red and those before it step back: they are the same story. The one to come is an empty frame. A few stand side by side with their words, and hundreds are read by the hour and the day. */
export function Attempts(props: Props) {
  const place = useRef<HTMLDivElement>(null);
  useArrival(place, { waiting: props.waiting });
  const keys = useOneStop(place);
  if (props.waiting) return <div ref={place} data-piece="attempts" className={css.few} aria-busy="true">{Array.from({ length: 5 }, (_, i) => <div key={i} className={css.try}><span data-wait=""><Hole w={36} /></span><span className={css.room} /><span data-wait=""><Hole w={36} /></span></div>)}</div>;
  const { label, tries, next, now, format, picked, onPick } = props;
  const most = Math.max(1, ...tries.map(({ took }) => took ?? 0));
  const last = tries.at(-1);
  const toneOf = (one: Attempt) => (one.open || (one.bad && one === last) ? "bad" : one.bad ? "past" : undefined);
  const barOf = (one: Attempt) => ({ "--tall": one.open ? 1 : one.took === null ? 0 : Math.max(0.04, one.took / most) }) as CSSProperties;
  const long = ({ took }: Attempt) => (took === null ? "\u2013" : format(took));
  const said = (one: Attempt) => [one.name, moment(one.at, "full"), one.note, long(one)].filter(Boolean).join(", ");
  const press = (one: Attempt) => (onPick ? { onClick: () => onPick(one.id), "aria-pressed": one.id === picked } : { disabled: true });
  if (tries.length <= FEW) return (
    <div ref={place} data-piece="attempts" className={css.few} role="group" aria-label={label} {...keys}>
      {tries.map((one) => (
        <button key={one.id} type="button" className={css.try} data-press="" data-comes="" data-tone={toneOf(one)} title={said(one)} aria-label={said(one)} {...press(one)}>
          <span><b>{one.name}</b>{one.note && <small>{one.note}</small>}</span>
          <span className={css.room}><i style={barOf(one)} /></span>
          <span><time>{moment(one.at)}</time><b><Amount>{long(one)}</Amount></b></span>
        </button>
      ))}
      {next && <div className={css.try} data-tone="next"><span><b>{next.name}</b></span><span className={css.room}><i /></span><span><time>{moment(next.at)}</time><b><Amount>{ahead(next.at, now)}</Amount></b></span></div>}
    </div>
  );
  const { rows, heads } = placed<Attempt | { id: "next"; at: number }>([...tries, ...(next ? [{ id: "next" as const, at: next.at }] : [])]);
  const columns = { "--many": rows[0]!.cells.length, "--rows": rows.length } as CSSProperties;
  return (
    <div ref={place} data-piece="attempts" className={css.many} role="group" aria-label={label} style={columns} {...keys}>
      {rows.map((row) => (
        <div key={row.label} className={css.hour} data-comes="up">
          <span>{row.label}</span>
          {row.cells.map((one, i) => !one ? <u key={i} /> : !("took" in one) ? <u key={i} data-tone="next" title={moment(one.at, "full")}><i /></u> : <button key={i} type="button" data-press="" data-tone={toneOf(one)} title={said(one)} aria-label={said(one)} {...press(one)}><i style={barOf(one)} /></button>)}
        </div>
      ))}
      <p className={css.days} aria-hidden="true"><span />{heads.filter(({ at }) => at < rows[0]!.cells.length - 4).map(({ at, label: head }) => <time key={at} style={{ gridColumnStart: at + 2 }}>{head}</time>)}<em>{next ? "Next" : "Last"}</em></p>
    </div>
  );
}

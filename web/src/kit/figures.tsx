import { use, useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import type { Reading } from "../lib/say.ts";
import { Quiet } from "./answer.ts";
import { Hole, keepTime, lastTime, useArrival } from "./arrive.tsx";
import { useCursor } from "./chart/group.tsx";
import { moment } from "./chart/format.ts";
import { Read } from "./ident.tsx";
import type { NameOf } from "./names.ts";
import css from "./figures.module.css";
import { tinted } from "./pixel.tsx";
import { withUnit } from "./unit.tsx";
import { StepArea } from "./step.tsx";

export type { Reading } from "../lib/say.ts";
export interface Figure extends Reading {
  id: string;
  label: string;
  /** Beside it, muted: "+3%", "of 8 slots", "1 more every 3 min". Left out when it changes nothing. */
  note?: string;
  /** It is wrong now: its figure and its curve are in the red. */
  tone?: "bad";
  /** It is a name, not an amount: a status, in its ink. */
  as?: NameOf;
  /** A square before the name, in the colour this thing has in the drawing below: `var(--k-step-database)`. */
  mark?: string;
  /** On the line of its name, at the end: "73 allowed". */
  says?: ReactNode;
  /** After it, up to the edge: a <Meter> of it, or the link that puts it right. Its cell is wider than the others. */
  beside?: ReactNode;
  /** Its curve over the period. Give one to all of them, or to none. */
  trend?: readonly (number | null)[];
  /** The figure at one moment, while a cursor reads a chart of the page. */
  at?: (time: number) => Reading | null;
}

/** What is known of a figure before it comes: its name, or an empty one, and whether it will have a curve. */
export type FigureToCome = Pick<Figure, "id" | "label" | "mark" | "tone" | "as"> & { value?: undefined; trend?: true; beside?: true; /** Something will be said under it. Left out: as last time. */ note?: true };

const TALL = 30;
/** What the next wait keeps of this one. A strip is taller where a note went under its figure. */
type Room = { noted?: boolean; tall: number | null };

/** One to eight figures, on lines that are always full. With a curve each is a block of its own, that ends on it. Without, they are facts in one ruled strip. With `onChange` they are tabs: each one changes what is under them. In a narrow column beside a chart they stand under each other. `list`: that column on purpose, a name and its figure on each line. `waiting`: their names are here, their values are not. */
export function Figures({ label, figures, value, onChange, list = false, waiting = false }: { /** Said, not drawn. */ label: string; list?: boolean; /** null: none of them is shown, and the one that is pressed takes a place elsewhere. */ value?: string | null; onChange?: (id: string) => void } & ({ waiting?: false; /** One that has no value yet waits alone. */ figures: readonly (Figure | FigureToCome)[] } | { waiting: true; figures: readonly FigureToCome[] })) {
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  useArrival(row, { waiting });
  const cards = figures.some(({ trend }) => trend);
  const last = waiting ? lastTime<Room>(`figures ${label}`) : undefined;
  // Whether something is said beside them: the narrowest cards give it a line. Until that is known the line is kept, so that nothing moves when it comes.
  const noted = waiting ? last?.noted ?? true : figures.some(({ note }: Figure | FigureToCome) => note);
  useEffect(() => { if (!waiting) keepTime(`figures ${label}`, { noted, tall: cards ? null : row.current!.offsetHeight }); }, [waiting, label, noted, cards]);
  const cursor = useCursor();
  const isQuiet = use(Quiet) !== null;
  const at = Math.max(0, figures.findIndex((figure) => figure.id === value));
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, ...(list && { ArrowUp: at - 1, ArrowDown: at + 1 }), Home: 0, End: figures.length - 1 }[event.key];
    if (to === undefined || !onChange || value === null) return;
    event.preventDefault();
    const next = figures[(to + figures.length) % figures.length]!;
    onChange(next.id);
    document.getElementById(`${id}${next.id}`)?.focus();
  };
  const cells = figures.map((figure: Figure | FigureToCome, i) => {
    const known = figure.value === undefined ? null : figure;
    const read = cursor === null ? null : known?.at?.(cursor);
    const { value: shown, unit } = read ?? known ?? {};
    const inside = (
      <>
        <span className={css.label}>{figure.mark && <i style={{ background: figure.mark }} />}{figure.label ? <Read>{figure.label}</Read> : <Hole w={88} />}{known?.says && <small>{known.says}</small>}</span>
        <b data-comes={known ? "" : undefined} data-wait={known || isQuiet ? undefined : ""}>{known ? known.as && typeof shown === "string" ? <Read as={known.as}>{shown}</Read> : withUnit(shown, unit) : isQuiet ? "–" : <Hole w={72} as="figure" />}</b>
        <em data-comes="">{read ? moment(cursor!, 60_000, [cursor!, cursor!], false) : known?.note}</em>
        {known?.beside && <span className={css.beside}>{known.beside}</span>}
        {figure.trend && <span className={css.trend}>{figure.trend === true ? <StepArea waiting={!isQuiet} height={TALL} /> : <StepArea values={figure.trend} height={TALL} />}</span>}
      </>
    );
    // A button keeps its place, and the focus, when another figure comes in it.
    const key = value === null ? i : figure.id;
    const common = { className: css.figure, style: tinted(figure.tone === "bad"), "data-tone": figure.tone, "data-on": figure.id === value || undefined, "data-word": figure.as && "", "data-wide": figure.beside || figure.as === "operation" ? "" : undefined };
    return onChange && known ? <button key={key} {...common} id={`${id}${figure.id}`} type="button" {...(value !== null && { role: "tab", "aria-selected": figure.id === value, tabIndex: i === at ? 0 : -1 })} onClick={() => onChange(figure.id)}>{inside}</button> : <div key={key} {...common} role="group" aria-label={figure.label}>{inside}</div>;
  });
  return <div className={css.room}><div ref={row} data-piece="figures" className={css.figures} data-cards={cards || undefined} data-figures={figures.length} data-noted={noted || undefined} data-list={list || undefined} role={onChange && value !== null ? "tablist" : "group"} aria-label={label} style={last?.tall ? { minHeight: last.tall } : undefined} onKeyDown={onKeyDown}>{cells}</div></div>;
}

/** The names of the figures a page had and how wide each stood, for the next time it waits. */
export const toCome = (figures: readonly (Figure | FigureToCome)[]): FigureToCome[] => figures.map(({ id, label, as, beside, note, trend }) => ({ id, label, ...(as && { as }), ...(beside && { beside: true as const }), ...(note && { note: true as const }), ...(trend && { trend: true as const }) }));

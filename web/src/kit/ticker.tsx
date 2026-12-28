import type { ReactNode } from "react";
import { Hole } from "./arrive.tsx";
import { Hushed } from "./hushed.tsx";
import { Read } from "./ident.tsx";
import { tinted } from "./pixel.tsx";
import { StepArea } from "./step.tsx";
import css from "./ticker.module.css";
import { Amount } from "./unit.tsx";

/** One figure over its curve: its name, how much, how it moved, in the room of a tile. `value` left out: it waits, and its name may be known. */
export function Ticker({ name, title = name, value, note, says, values, bad, room, more }: {
  /** Left out: not known yet. */
  name?: string;
  /** The name as a link, with a Tag after it. */
  title?: ReactNode;
  /** "1.4K", "409 ms" */
  value?: string;
  /** After it, quiet: "+12%", "14:05". */
  note?: string;
  /** It has no figure: "No data". */
  says?: string;
  values?: readonly (number | null)[];
  bad?: boolean;
  /** There is room for all of a long name. */
  room?: boolean;
  /** Seen when the tile is under the pointer: a <ThingMenu>. */
  more?: ReactNode;
}) {
  const head = <><span title={name}>{title ?? <Hole w={96} />}</span>{more && <Hushed>{more}</Hushed>}</>;
  if (says !== undefined) return <div data-piece="ticker" data-more-in="" className={css.ticker} data-says="">{head}<p><Read>{says}</Read></p></div>;
  return (
    <div data-piece="ticker" data-more-in="" className={css.ticker} data-room={room || undefined} data-bad={bad || undefined} aria-busy={value === undefined || undefined} style={tinted(bad)}>
      {head}
      <b>{value === undefined ? <Hole w={72} as="figure" /> : <Amount>{value}</Amount>}</b>
      <em title={note}>{note}</em>
      <span className={css.curve}>{value === undefined ? <StepArea waiting height={60} /> : values && values.length > 1 && <StepArea values={values} height={60} />}</span>
    </div>
  );
}

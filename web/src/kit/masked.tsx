import { useRef } from "react";
import { Hole, lastTime, Light, useArrival, useLastTime } from "./arrive.tsx";
import { Read } from "./ident.tsx";
import css from "./masked.module.css";

/** One line as it was written, and as it is kept. */
export interface MaskedLine { id: string; /** Of the field it is in, when it is not a line of text. */ field?: string; before: string; after: string }

/** The two differ in one place: from and to, in each. */
function differs({ before, after }: MaskedLine) {
  let from = 0;
  while (from < after.length && after[from] === before[from]) from++;
  let end = 0;
  while (end < after.length - from && end < before.length - from && after.at(-1 - end) === before.at(-1 - end)) end++;
  return { from, end };
}

/** Lines as they are kept: what is hidden is on a chip, and under it what came is struck out. */
export function Masked({ label, lines, bare }: { label: string; /** Undefined while it waits: as many as the last time. */ lines: readonly MaskedLine[] | undefined; /** Inside a form, which has its own edges. */ bare?: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  useArrival(list, { waiting: !lines });
  useLastTime(`masked ${label}`, lines?.length);
  return (
    <ul ref={list} data-piece="masked" className={css.masked} data-bare={bare || undefined} aria-label={label} aria-busy={!lines || undefined}>
      {!lines && <Light rank={1} />}
      {!lines && Array.from({ length: lastTime<number>(`masked ${label}`) ?? 4 }, (_, i) => <li key={i} data-wait="" aria-hidden="true"><code><Hole w={176 + ((i * 47) % 67)} /></code><s><Hole w={104} /></s></li>)}
      {lines?.map((line) => {
        const { id, field, before, after } = line;
        const { from, end } = differs(line);
        // The chip says what the brackets say. The line is read whole: a route keeps its inks around what is hidden.
        const chip = after.slice(from, after.length - end).replace(/^\[(.*)\]$/, "$1");
        return <li key={id} data-comes=""><code>{field && <><Read>{field}</Read> </>}<Read marks={[[from, from + chip.length]]}>{after.slice(0, from) + chip + after.slice(after.length - end)}</Read></code><s>{before.slice(from, before.length - end)}</s></li>;
      })}
    </ul>
  );
}

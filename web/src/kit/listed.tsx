import { type ReactNode, useEffect, useRef, useState } from "react";
import { count } from "@web/lib/say.ts";
import css from "./listed.module.css";

/** One value as it is read. `bad`: the app says it is bad news. */
export type Written = { says: string; bad?: true; good?: true };
export type ListOf = { of: number; heads: readonly { label: string; isNumber: boolean; /** Long words: it is cut before any other column loses its room, and a press reads them whole. */ gives?: boolean }[]; rows: readonly (readonly (Written | null)[])[] };
/** What is seen of a long one before anybody asks. */
const FIRST = 8;

/** A list of things alike, under the field that holds it: a column for each thing they say, and it moves sideways alone where they have no room. */
export function Listed({ label, list: { of, heads, rows }, draw }: { label: string; list: ListOf; draw: (name: string, value: string) => ReactNode }) {
  const [isWhole, setWhole] = useState(false);
  const room = useRef<HTMLDivElement>(null);
  const [hasMore, setMore] = useState(false);
  // What is out of sight on the right is said by an edge that fades, until it is reached.
  const look = () => room.current && setMore(room.current.scrollWidth - room.current.clientWidth - room.current.scrollLeft > 1);
  useEffect(() => {
    const seen = new ResizeObserver(look);
    const { current } = room;
    for (const one of current ? [current, current.firstElementChild!] : []) seen.observe(one);
    return () => seen.disconnect();
  }, []);
  const shown = isWhole ? rows : rows.slice(0, FIRST);
  return (
    <div className={css.listed}>
      <div ref={room} tabIndex={0} role="region" aria-label={label} data-more={hasMore || undefined} onScroll={look}>
        <table>
          <thead><tr>{heads.map((head, i) => <th key={i} scope="col" data-number={head.isNumber || undefined}>{head.label}</th>)}</tr></thead>
          <tbody>{shown.map((row, i) => <tr key={i}>{row.map((one, at) => <td key={at} data-number={heads[at]!.isNumber || undefined} data-gives={heads[at]!.gives || undefined} data-bad={one?.bad}>{one && <Cell {...one} gives={heads[at]!.gives} name={heads[at]!.label} draw={draw} />}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {rows.length > FIRST && <button type="button" onClick={() => setWhole(!isWhole)}>{isWhole ? "Show less" : `Show all ${count(of)}`}</button>}
      {isWhole && of > rows.length && <small>{`The first ${count(rows.length)} of ${count(of)}`}</small>}
    </div>
  );
}

/** A row is one line. What is cut is read whole under the pointer, or for good with a press. */
function Cell({ says, bad, gives, name, draw }: Written & { gives?: boolean; name: string; draw: (name: string, value: string) => ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const written = bad ? says : draw(name, says);
  return gives ? <button type="button" title={isOpen ? undefined : says} aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>{written}</button> : written;
}

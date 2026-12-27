import { useEffect, useRef, type ReactNode } from "react";
import { Hole, keepTime, lastTime, useArrival } from "./arrive.tsx";
import { Read } from "./ident.tsx";
import type { NameOf } from "./names.ts";
import { useOneStop } from "./stop.ts";
import css from "./ticks.module.css";

export interface Tick {
  id: string;
  /** Text is read as a name of code, `as` when the text alone does not say of which kind. */
  name: ReactNode;
  as?: NameOf;
  /** How many it would leave, written: "1,204". Left out while it is not known. */
  figure?: string;
  bad?: boolean;
}

/** A list, and the column that narrows it: `<Narrowed by={<Narrow label="Show only">…</Narrow>}>`. Under 1180 px there is the list alone. */
export function Narrowed({ by, children }: { by: ReactNode; children: ReactNode }) {
  return <div className={css.narrowed}>{by}<div>{children}</div></div>;
}

/** The column on the left of a list, for all that it can be narrowed to: a few <Ticks>, one stop for Tab, then the arrows or j and k. It leaves under 1180 px, where a menu in the bar says the same. */
export function Narrow({ label, children }: { /** Said, not drawn: "Show only". */ label: string; children: ReactNode }) {
  const column = useRef<HTMLDivElement>(null);
  return <div ref={column} data-piece="narrow" className={css.narrow} role="group" aria-label={label} {...useOneStop(column)}>{children}</div>;
}

/**
 * One list of it: "Level", then what there is, how many each would leave, and a tick on those that are chosen. Names go on to a second line, they are never cut.
 * Without `on` a press goes somewhere instead, and there is no tick. `more`: how many are not shown, and `onMore` shows them.
 */
export function Ticks({ title, rows, on, onPress, more = 0, onMore, waiting }: { title: string; onPress?: (id: string) => void; on?: readonly string[]; more?: number; onMore?: () => void } & ({ rows: readonly Tick[]; waiting?: false } | { rows?: undefined; /** As many as last time, or as many as are known to come. */ waiting: true | number })) {
  const list = useRef<HTMLElement>(null);
  useArrival(list, { waiting: !rows });
  // Long names take more than one line: the next wait keeps the height of each.
  useEffect(() => { if (rows?.length) keepTime(`ticks ${title}`, [...list.current!.querySelectorAll<HTMLElement>("button")].map((one) => one.offsetHeight)); }, [rows, title]);
  const tall = lastTime<number[]>(`ticks ${title}`) ?? [0, 0, 0, 0];
  if (rows?.length === 0) return null;
  return (
    <section ref={list} data-piece="ticks" className={css.ticks} aria-label={title} aria-busy={!rows || undefined}>
      <h2>{title}</h2>
      {rows
        ? rows.map(({ id, name, as, figure, bad }) => (
            <button key={id} type="button" data-press="" role={on ? "checkbox" : undefined} aria-checked={on?.includes(id)} data-bad={bad || undefined} onClick={() => onPress?.(id)}>
              {on && <i aria-hidden="true" />}
              <span data-comes="">{typeof name === "string" ? <Read as={as} wraps>{name}</Read> : name}</span>
              {figure !== undefined && <b data-comes="">{figure}</b>}
            </button>
          ))
        : Array.from({ length: typeof waiting === "number" ? waiting : tall.length }, (_, i) => <div key={i} style={{ height: tall[i] || undefined }} data-wait="" aria-hidden="true">{on && <i />}<span><Hole w={56 + ((i * 37) % 53)} /></span><b><Hole w={28} /></b></div>)}
      {rows && more > 0 && <button type="button" data-press="" onClick={onMore}><span>{`${more} more`}</span></button>}
    </section>
  );
}

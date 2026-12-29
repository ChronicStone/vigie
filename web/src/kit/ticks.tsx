import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";
import { Hole, keepTime, lastTime, useArrival } from "./arrive.tsx";
import { Icon } from "./icon.tsx";
import { FieldName, Line, Read, Recorded } from "./ident.tsx";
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
  /** It is a field: a value it had, in place of how many. */
  holds?: string;
  bad?: boolean;
}

/** A list, and the column that narrows it: `<Narrowed by={<Narrow label="Show only">…</Narrow>}>`. Under 1180 px there is the list alone. When the column leaves or comes back the list slides over to its new place, and its rows keep their height on the page. */
export function Narrowed({ by, children }: { by: ReactNode; children: ReactNode }) {
  const has = Boolean(by);
  const [came, setCame] = useState<{ has: boolean; slides?: "out" | "in" }>({ has });
  if (came.has !== has) setCame({ has, slides: has ? "in" : "out" });
  return <div className={css.narrowed}>{by}<div data-slides={came.slides}>{children}</div></div>;
}

const InColumn = createContext(false);
/** The column on the left of a list, for all that it can be narrowed to: a few <Ticks>, one stop for Tab, then the arrows or j and k. It leaves under 1180 px, where a menu in the bar says the same. */
export function Narrow({ label, children }: { /** Said, not drawn: "Show only". */ label: string; children: ReactNode }) {
  const column = useRef<HTMLDivElement>(null);
  return <InColumn value={true}><div ref={column} data-piece="narrow" className={css.narrow} role="group" aria-label={label} {...useOneStop(column)}>{children}</div></InColumn>;
}

/**
 * One list of it: "Level", then what there is, how many each would leave, and a mark on those that are chosen. In the column a name has one line, cut before its last letters, and its title folds the list, which stays folded the next time. Elsewhere a name goes on to a second line.
 * Without `on` a press goes somewhere instead, and there is no mark. `more`: how many are not shown, and `onMore` shows them.
 */
export function Ticks({ title, rows, on, onPress, more = 0, onMore, waiting }: { title: string; onPress?: (id: string) => void; on?: readonly string[]; more?: number; onMore?: () => void } & ({ rows: readonly Tick[]; waiting?: false } | { rows?: undefined; /** As many as last time, or as many as are known to come. */ waiting: true | number })) {
  const list = useRef<HTMLElement>(null);
  const inColumn = use(InColumn);
  const [isShut, setShut] = useState(() => inColumn && lastTime<boolean>(`shut ${title}`) === true);
  useArrival(list, { waiting: !rows });
  const many = rows && rows.length + (more > 0 ? 1 : 0);
  useEffect(() => { if (many) keepTime(`ticks ${title}`, many); }, [many, title]);
  if (rows?.length === 0) return null;
  const fold = () => { setShut(!isShut); keepTime(`shut ${title}`, !isShut); };
  const nameOf = ({ name, as, holds }: Tick) => (typeof name !== "string" ? name : holds !== undefined ? <FieldName>{name}</FieldName> : inColumn ? <Line as={as}>{name}</Line> : <Read as={as} wraps>{name}</Read>);
  return (
    <section ref={list} data-piece="ticks" className={css.ticks} aria-label={title} aria-busy={!rows || undefined}>
      <h2>{inColumn ? <button type="button" data-press="" aria-expanded={!isShut} onClick={fold}>{title}<Icon name="chevron" size={12} /></button> : title}</h2>
      {isShut ? null : rows
        ? rows.map((row) => (
            <button key={row.id} type="button" data-press="" role={on ? "checkbox" : undefined} aria-checked={on?.includes(row.id)} data-bad={row.bad || undefined} onClick={() => onPress?.(row.id)}>
              {on && <i aria-hidden="true" />}
              <span data-comes="" data-line={inColumn ? "" : undefined} title={inColumn && typeof row.name === "string" ? row.name : undefined}>{nameOf(row)}</span>
              {row.figure !== undefined && <b data-comes="">{row.figure}</b>}
              {row.holds !== undefined && <b data-comes="" data-holds=""><Recorded name={row.id}>{row.holds}</Recorded></b>}
            </button>
          ))
        : Array.from({ length: typeof waiting === "number" ? waiting : (lastTime(`ticks ${title}`) ?? 4) }, (_, i) => <div key={i} data-wait="" aria-hidden="true">{on && <i />}<span><Hole w={56 + ((i * 37) % 53)} /></span><b><Hole w={28} /></b></div>)}
      {!isShut && rows && more > 0 && <button type="button" data-press="" data-more="" onClick={onMore}><span>{`${more} more`}</span></button>}
    </section>
  );
}

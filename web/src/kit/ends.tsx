import { useRender } from "@base-ui/react/use-render";
import type { ReactElement, ReactNode } from "react";
import { Hole, lastTime, useLastTime } from "./arrive.tsx";
import css from "./ends.module.css";
import { Hidden } from "./kit.tsx";
import { LifeCells } from "./life-cells.tsx";
import { initials } from "./thing.tsx";

/** People as tiles, in a line of six: those who lack something stand out, and the last ones. `more`: how many are not shown, and the way to them. */
export function Tiles({ label, people, more }: { label: string; /** Undefined while it waits: as many as the last time. */ people: readonly { id: string; name: string; /** late: it is asked of them. */ lacks?: "late" | "still"; open: ReactElement }[] | undefined; more?: ReactElement }) {
  const all = people && people.length + (more ? 1 : 0);
  useLastTime(`tiles ${label}`, all);
  return (
    <div role="list" aria-label={label} aria-busy={!people || undefined} className={css.tiles}>
      {!people && Array.from({ length: lastTime(`tiles ${label}`) ?? 6 }, (_, i) => <i key={i} data-wait="" aria-hidden="true" />)}
      {people?.map(({ id, name, lacks, open }) => <span key={id} role="listitem"><Tile open={open} name={name} lacks={lacks} /></span>)}
      {more && <span role="listitem"><Tile open={more} /></span>}
    </div>
  );
}
/** Read aloud it is who it is, and not two letters. */
function Tile({ open, name, lacks }: { open: ReactElement; name?: string; lacks?: "late" | "still" }) {
  return useRender({ render: open, props: { title: name, "data-lacks": lacks, ...(name !== undefined && { children: <><span aria-hidden="true">{initials(name)}</span><Hidden>{name}</Hidden></> }) } as Record<string, unknown> });
}

/** What ends, the first one first: its name, how much of its life is spent, and its day. In a quarter of the page, with room for five lines. */
export function Endings({ label, rows, more, none }: { label: string; /** Undefined while it waits: as many as the last time. */ rows: readonly { id: string; name: string; /** null: it has no end. */ spent: number | null; ends: string }[] | undefined; /** "5 more". */ more?: ReactNode; /** Said when there is none: "No agent". */ none: string }) {
  // The line under them counts too: how many more, or that there is none.
  useLastTime(`ends ${label}`, rows && rows.length + (more || rows.length === 0 ? 1 : 0));
  return (
    <ul aria-label={label} aria-busy={!rows || undefined} className={css.endings}>
      {!rows && Array.from({ length: lastTime(`ends ${label}`) ?? 3 }, (_, i) => <li key={i} aria-hidden="true"><Hole w="70%" /><Hole w={96} as="bar" /><Hole w={36} /></li>)}
      {rows?.map(({ id, name, spent, ends }, i) => <li key={id}><b title={name}>{name}</b>{spent === null ? <span /> : <LifeCells spent={spent} tone={i === 0 ? "first" : undefined} of={14} />}<span>{ends}</span></li>)}
      {rows?.length === 0 && !more && <li data-all="">{none}</li>}
      {more && <li data-all="">{more}</li>}
    </ul>
  );
}

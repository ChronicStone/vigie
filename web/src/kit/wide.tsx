import { useRef, type ReactNode } from "react";
import { Hole } from "./arrive.tsx";
import { breaking } from "./code.tsx";
import { Recorded } from "./ident.tsx";
import { Menu } from "./menu.tsx";
import { useOneStop } from "./stop.ts";
import css from "./wide.module.css";

type Field = readonly [name: string, value: string];

/** A wide event: every field that was recorded, near one another, in groups. A value is pressed for what can be done with it, and one that has a page is blue. One stop for Tab, then the arrows or j and k. `waiting`: only their names are known. */
export function Wide({ groups, waiting, leads, menu }: { groups: readonly (readonly Field[])[]; waiting?: boolean; leads?: (name: string, value: string) => boolean; /** MenuItems. */ menu?: (name: string, value: string) => ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  const keys = useOneStop(list);
  return (
    <div ref={list} data-piece="wide" className={css.wide} role="group" aria-label="Fields" aria-busy={waiting || undefined} {...keys}>
      {groups.map((fields) => (
        <dl key={fields[0]![0]}>
          {fields.map(([name, value], i) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{waiting || !menu ? <span data-wait=""><Hole w={64 + ((i * 37) % 70)} /></span> : <Menu trigger={<button type="button" data-press="" data-leads={leads?.(name, value) || undefined}>{SQL.test(name) ? <Recorded wraps name="sql">{value}</Recorded> : breaking(value)}</button>}>{menu(name, value)}</Menu>}</dd>
            </div>
          ))}
        </dl>
      ))}
    </div>
  );
}
const SQL = /(statement|sql|query)$/i;

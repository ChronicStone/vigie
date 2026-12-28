import { useRef, useState, type ReactNode } from "react";
import { Hole } from "./arrive.tsx";
import { breaking, CodeLine } from "./code.tsx";
import css from "./fields.module.css";
import { Recorded } from "./ident.tsx";
import { Menu } from "./menu.tsx";
import { useOneStop } from "./stop.ts";

/**
 * All that was recorded, in ruled rows: the name at the left, the value at the right edge, or whole under its name when it is long. One stop for Tab, then the arrows or j and k.
 * A row is pressed for its menu; under a mouse it offers `tools` at once. `leads`: its value has a page. `waiting`: only their names are known.
 */
export function Fields({ of, waiting, leads, menu, tools }: { of: readonly (readonly [name: string, value: string])[]; waiting?: boolean; leads?: (name: string, value: string) => boolean; /** MenuItems. */ menu?: (name: string, value: string) => ReactNode; /** Quiet IconButtons. */ tools?: (name: string, value: string) => ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const keys = useOneStop(list);
  const [over, setOver] = useState<string | null>(null);
  return (
    <ul ref={list} data-piece="fields" className={css.fields} aria-label="Fields" aria-busy={waiting || undefined} onPointerLeave={() => setOver(null)} {...keys}>
      {of.map(([name, value], i) => waiting || !menu ? <li key={name} data-wait=""><span>{name}</span><b><Hole w={64 + ((i * 37) % 70)} /></b></li> : (
        <li key={name} onPointerEnter={({ pointerType }) => pointerType === "mouse" && setOver(name)}>
          <Menu trigger={<button type="button" data-press="">{name}</button>}>{menu(name, value)}</Menu>
          {tools && over === name && <span className={css.tools}><span>{tools(name, value)}</span></span>}
          <b data-leads={leads?.(name, value) || undefined}>{SQL.test(name) ? <Recorded wraps name="sql">{value}</Recorded> : /^[[{]/.test(value) ? <CodeLine lang="json">{value}</CodeLine> : breaking(value)}</b>
        </li>
      ))}
    </ul>
  );
}
const SQL = /(statement|sql|query)$/i;

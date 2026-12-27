import { Children, use, type ReactNode } from "react";
import { useGo } from "../lib/go.tsx";
import { type Address, type Deed, DEEDS, deedsOf, filterOf, type Subject } from "../lib/subject.ts";
import { IconButton } from "./button.tsx";
import type { IconName } from "./icon.tsx";
import { Menu, MenuItem, MenuLine } from "./menu.tsx";
import { MenuEnd } from "./page-head.ts";

const MARKS: Record<Deed, IconName> = { open: "open", only: "filter", compare: "updown", alert: "alerts", board: "dashboards" };

/** The five deeds in their order and in their words, each with where it leads. What makes no sense is left out. The children are what only this one has, after a line: MenuItems. */
export function DeedMenu({ to, onOnly, kind = "quiet", of, children }: { to: Partial<Record<Deed, Address>>; /** The page narrows itself instead of leaving for Logs. */ onOnly?: () => void; kind?: "quiet" | "secondary"; /** The name of what it is about, where a page has several. */ of?: string; children?: ReactNode }) {
  const go = useGo();
  const deeds = DEEDS.filter(([deed]) => to[deed]);
  const own = Children.toArray(children);
  const end = use(MenuEnd);
  if (deeds.length === 0 && own.length === 0 && !end) return null;
  return (
    <Menu align="end" trigger={<IconButton kind={kind} icon="more" label={of ? `More about ${of}` : "More"} />}>
      {deeds.map(([deed, label]) => <MenuItem key={deed} icon={MARKS[deed]} onSelect={() => (deed === "only" && onOnly ? onOnly() : go(to[deed]!.to, to[deed]!.search))}>{label}</MenuItem>)}
      {deeds.length > 0 && own.length > 0 && <MenuLine />}
      {own}
    </Menu>
  );
}

/** What can be done with one thing: on every row, name and header. `onOnly`: the page narrows itself instead of leaving for Logs. */
export function ThingMenu({ of, isOpen, onOnly, alert, ...menu }: { of: Subject; /** What to be told about, where the page knows better than its name: over which limit. */ alert?: Address; /** We are on its page: there is nothing to open. */ isOpen?: boolean; onOnly?: (filter: string) => void; kind?: "quiet" | "secondary"; children?: ReactNode }) {
  const to = Object.fromEntries(deedsOf(of).filter(({ deed }) => !(isOpen && deed === "open")).map(({ deed, address }) => [deed, (deed === "alert" && alert) || address]));
  return <DeedMenu to={to} onOnly={onOnly && (() => onOnly(filterOf(of)!))} {...menu} />;
}

import { Menu as Base } from "@base-ui/react/menu";
import { Children, use, type ReactElement, type ReactNode } from "react";
import { Icon, type IconName } from "../icon.tsx";
import { nameIn, Read } from "../ident.tsx";
import { Kbd } from "../kbd.tsx";
import { Hidden, useLayer } from "../kit.tsx";
import css from "../list.module.css";
import { MenuEnd } from "../page-head.ts";
import { spoken } from "../shortcut.ts";
import { EDGES, endsInARow } from "./room.ts";

/** What you can do with one thing. The trigger is a Button or an IconButton; the children are MenuItems. */
export function Menu({ trigger, align = "start", side = "bottom", slim = false, pressed, children }: { trigger: ReactElement; /** As wide as its longest name, for a few short ones. */ slim?: boolean; /** It was pressed before this menu was there. */ pressed?: boolean; align?: "start" | "end"; side?: "top" | "bottom"; children: ReactNode }) {
  const layer = useLayer();
  const end = use(MenuEnd);
  return (
    <Base.Root defaultOpen={pressed}>
      <Base.Trigger render={trigger} />
      <Base.Portal container={layer}>
        <Base.Positioner className={css.place} align={align} side={side} sideOffset={6} collisionPadding={EDGES}>
          <Base.Popup ref={endsInARow} className={css.list} data-slim={slim || undefined} data-keys-stay-here="">{children}{end && Children.toArray(children).length > 0 && <MenuLine />}{end}</Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

export function MenuItem({ icon, shortcut, disabled, onSelect, aside, children }: { icon?: IconName; /** Muted, at its end: "14:02", "GET 42 ms". */ aside?: ReactNode; /** Works while the menu is open. */ shortcut?: string; disabled?: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <Base.Item className={css.item} disabled={disabled} onClick={onSelect} data-shortcut={disabled ? undefined : shortcut} aria-keyshortcuts={shortcut && spoken(shortcut)}>
      <span className={css.icon}>{icon && <Icon name={icon} size={15} />}</span>
      <span className={css.name}>{nameIn(children)}</span>
      {aside !== undefined && <span className={css.aside}>{nameIn(aside)}</span>}
      {shortcut && <span aria-hidden="true"><Kbd keys={shortcut} /></span>}
    </Base.Item>
  );
}

/** One choice among several. The one that is on carries the tick. */
export function MenuChoice<Value extends string>({ label, hideLabel = false, options, value, onChange }: { label: string; /** What the choice is of shows by itself. */ hideLabel?: boolean; options: readonly { value: Value; label: string; mark?: ReactNode }[]; value: Value | null; onChange: (value: Value) => void }) {
  return (
    <Base.RadioGroup value={value} onValueChange={(next: Value) => onChange(next)}>
      <Base.Group>
        <Base.GroupLabel className={hideLabel ? undefined : css.group}>{hideLabel ? <Hidden>{label}</Hidden> : label}</Base.GroupLabel>
        {options.map((option) => (
          <Base.RadioItem key={option.value} value={option.value} closeOnClick className={css.item}>
            {option.mark}<span className={css.name}><Read>{option.label}</Read></span>
            <Base.RadioItemIndicator className={css.tick}><Icon name="check" size={15} /></Base.RadioItemIndicator>
          </Base.RadioItem>
        ))}
      </Base.Group>
    </Base.RadioGroup>
  );
}

/** Several can be on at once, so the menu stays open. */
export function MenuCheck({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <Base.CheckboxItem className={css.item} checked={on} onCheckedChange={onChange}>
      <span className={css.name}>{nameIn(children)}</span>
      <Base.CheckboxItemIndicator className={css.tick}><Icon name="check" size={15} /></Base.CheckboxItemIndicator>
    </Base.CheckboxItem>
  );
}

export function MenuLine() {
  return <Base.Separator className={css.line} />;
}

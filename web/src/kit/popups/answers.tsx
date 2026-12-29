import { Combobox } from "@base-ui/react/combobox";
import { Popover } from "@base-ui/react/popover";
import { type ReactElement, type ReactNode, useState } from "react";
import { Icon } from "../icon.tsx";
import { Read } from "../ident.tsx";
import { useLayer } from "../kit.tsx";
import { also, type Choice, type Choices, has } from "../pick.tsx";
import css from "../question.module.css";
import { EDGES } from "./room.ts";

/** A list that may hold hundreds: words narrow it. With `onSearch`, what is typed is looked for on the server as well. */
export function Pick({ label, value, hint, groups, chosen, onChoose, onSearch, onTyped, empty, trigger, pressed }: { /** Opens it. */ trigger: ReactElement; /** It was pressed before this list was there. */ pressed?: boolean; label: string; value: string; /** What can be typed. */ hint: string; groups: Choices[]; chosen: ReadonlySet<string>; onChoose: (id: string) => void; onSearch?: (text: string) => void; /** What is typed, when others than those listed may be found. Those listed are still narrowed here. */ onTyped?: (text: string) => void; empty: string }) {
  const layer = useLayer();
  const [text, setText] = useState("");
  const isSent = text.trim() !== "" && groups.some(({ items }) => items.some((item) => also(item, text)));
  return (
    <Combobox.Root<Choice> defaultOpen={pressed} items={groups.map(({ label, items }) => ({ value: label, items })) as never} value={null} onValueChange={(next) => next && onChoose(next.id)} itemToStringLabel={(item) => item.label} filter={onSearch ? null : (item, typed) => has(item.label, typed) || has(item.also, typed) || has(item.note, typed)} onInputValueChange={(next) => { setText(next); onSearch?.(next); onTyped?.(next); }} onOpenChange={(open) => { if (!open) { setText(""); onSearch?.(""); onTyped?.(""); } }} autoHighlight>
      <Combobox.Trigger render={trigger} aria-label={`${label}: ${value}`} />
      <Combobox.Portal container={layer}>
        <Combobox.Positioner className={css.place} align="start" sideOffset={6} collisionPadding={EDGES}>
          <Combobox.Popup className={css.list} data-keys-stay-here="" aria-label={label}>
            <Combobox.Input className={css.find} placeholder={hint} />
            <Combobox.Empty className={css.none}>{empty}</Combobox.Empty>
            <Combobox.List className={css.items}>
              {(group: { value: string; items: Choice[] }) => (
                <Combobox.Group key={group.value} items={group.items}>
                  {group.value && <Combobox.GroupLabel className={css.group}>{group.value}</Combobox.GroupLabel>}
                  <Combobox.Collection>
                    {(item: Choice) => (
                      <Combobox.Item key={item.id} value={item} className={css.item} aria-checked={chosen.has(item.id) || undefined}>
                        <span className={item.mono ? css.mono : undefined}><Read as={item.as}>{item.label}</Read>{item.note && <small>{item.note}</small>}{isSent && item.also && <small>{item.also}</small>}</span>
                        {item.aside && <small><Read>{item.aside}</Read></small>}
                        {chosen.has(item.id) && <Icon name="check" size={15} />}
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

/** What sets one part of a question whose answer is not a list. */
export function Sets({ label, trigger, pressed, children }: { label: string; trigger: ReactElement; /** It was pressed before this was there. */ pressed?: boolean; children: ReactNode }) {
  const layer = useLayer();
  return (
    <Popover.Root defaultOpen={pressed}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal container={layer}>
        <Popover.Positioner className={css.place} align="start" sideOffset={6} collisionPadding={EDGES}>
          <Popover.Popup className={css.sets} data-keys-stay-here="" aria-label={label}>{children}</Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

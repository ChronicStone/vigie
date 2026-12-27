import { Combobox } from "@base-ui/react/combobox";
import { type ComponentProps, type ReactElement, type ReactNode, useState } from "react";
import { Icon } from "./icon.tsx";
import { Read } from "./ident.tsx";
import type { NameOf } from "./names.ts";
import { useLayer } from "./kit.tsx";
import css from "./question.module.css";

export type Choice = { id: string; label: string; /** Muted, at its end: a count, what it comes from. */ aside?: string; mono?: boolean; /** What it is a name of, when its text does not say: a 200. */ as?: NameOf; /** What it is, under its name. */ note?: string; /** Another name that finds it. It is shown under its own when that is what was typed. */ also?: string };
export type Choices = { label: string; items: Choice[] };

const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").trim().toLowerCase();
export const has = (name: string | undefined, typed: string) => name !== undefined && plain(name).includes(plain(typed));
/** Found by its other name only. */
export const also = ({ label, also: other }: { label: string; also?: string }, typed: string) => !has(label, typed) && has(other, typed);

/** Letters over which a value may be cut. */
const LONG = 32;
/** "None", "Over 5%": it never gives room, there is none to give. */
const SHORT = 10;
/** One part of the question: its name, what is chosen, and the list behind it. */
export function Cell({ label, value, mono, as, isFixed, ...rest }: { label: string; value: ReactNode; mono?: boolean; as?: NameOf; /** Said, and not chosen here. */ isFixed?: boolean } & Omit<ComponentProps<"button">, "value">) {
  const said = typeof value === "string" ? value : undefined;
  // The long one gives its room, so that the short ones stay whole. What is cut is read on it.
  const cell = { type: "button", className: css.cell, "data-long": said && said.length > LONG ? "" : undefined, "data-short": said && said.length < SHORT ? "" : undefined } as const;
  const words = <><span>{label}</span><b className={mono ? css.mono : undefined} title={said}>{said ? <Read as={as}>{said}</Read> : value}</b></>;
  if (isFixed) return <button {...cell} disabled data-fixed="">{words}</button>;
  return <button {...rest} {...cell}>{words}<Icon name="chevron" size={15} /></button>;
}

/** A list that may hold hundreds: words narrow it. With `onSearch`, what is typed is looked for on the server as well. */
export function Pick({ label, value, mono, as, hint, groups, chosen, onChoose, onSearch, onTyped, empty, trigger }: { /** Opens it. Left out, it is a cell of the question. */ trigger?: ReactElement; label: string; value: string; mono?: boolean; /** What is chosen, when its text does not say. */ as?: NameOf; /** What can be typed. */ hint: string; groups: Choices[]; chosen: ReadonlySet<string>; onChoose: (id: string) => void; onSearch?: (text: string) => void; /** What is typed, when others than those listed may be found. Those listed are still narrowed here. */ onTyped?: (text: string) => void; empty: string }) {
  const layer = useLayer();
  const [text, setText] = useState("");
  const isSent = text.trim() !== "" && groups.some(({ items }) => items.some((item) => also(item, text)));
  return (
    <Combobox.Root<Choice> items={groups.map(({ label, items }) => ({ value: label, items })) as never} value={null} onValueChange={(next) => next && onChoose(next.id)} itemToStringLabel={(item) => item.label} filter={onSearch ? null : (item, typed) => has(item.label, typed) || has(item.also, typed) || has(item.note, typed)} onInputValueChange={(next) => { setText(next); onSearch?.(next); onTyped?.(next); }} onOpenChange={(open) => { if (!open) { setText(""); onSearch?.(""); onTyped?.(""); } }} autoHighlight>
      <Combobox.Trigger render={trigger ?? <Cell label={label} value={value} mono={mono} as={as} />} aria-label={`${label}: ${value}`} />
      <Combobox.Portal container={layer}>
        <Combobox.Positioner className={css.place} align="start" sideOffset={6} collisionPadding={8}>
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

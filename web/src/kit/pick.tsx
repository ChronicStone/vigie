import { useRender } from "@base-ui/react/use-render";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { Icon } from "./icon.tsx";
import { Read } from "./ident.tsx";
import { useWhenAsked } from "./later.ts";
import type { NameOf } from "./names.ts";
import type * as Answers from "./popups/answers.tsx";
import css from "./question.module.css";

export type Choice = { id: string; label: string; /** Muted, at its end: a count, what it comes from. */ aside?: string; mono?: boolean; /** What it is a name of, when its text does not say: a 200. */ as?: NameOf; /** What it is, under its name. */ note?: string; /** Another name that finds it. It is shown under its own when that is what was typed. */ also?: string };
export type Choices = { label: string; items: Choice[] };

const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").trim().toLowerCase();
export const has = (name: string | undefined, typed: string) => name !== undefined && plain(name).includes(plain(typed));
/** Found by its other name only. */
export const also = ({ label, also: other }: { label: string; also?: string }, typed: string) => !has(label, typed) && has(other, typed);

/** "None", "Over 5%": it never gives room, there is none to give. */
const SHORT = 10;
/** One part of the question: its name, what is chosen, and the list behind it. */
export function Cell({ label, value, mono, as, isFixed, ...rest }: { label: string; value: ReactNode; mono?: boolean; as?: NameOf; /** Said, and not chosen here. */ isFixed?: boolean } & Omit<ComponentProps<"button">, "value">) {
  const said = typeof value === "string" ? value : undefined;
  const cell = { type: "button", className: css.cell, "data-short": said && said.length < SHORT ? "" : undefined } as const;
  const words = <><span>{label}</span><b className={mono ? css.mono : undefined} title={said}>{said ? <Read as={as}>{said}</Read> : value}</b></>;
  if (isFixed) return <button {...cell} disabled data-fixed="">{words}</button>;
  return <button {...rest} {...cell}>{words}<Icon name="chevron" size={12} /></button>;
}

/** A list that may hold hundreds: words narrow it. With `onSearch`, what is typed is looked for on the server as well. */
export function Pick({ trigger, mono, as, ...pick }: Omit<ComponentProps<typeof Answers.Pick>, "trigger" | "pressed"> & { /** Opens it. Left out, it is a cell of the question. */ trigger?: ReactElement; mono?: boolean; /** What is chosen, when its text does not say. */ as?: NameOf }) {
  const [parts, press] = useWhenAsked();
  const opens = trigger ?? <Cell label={pick.label} value={pick.value} mono={mono} as={as} />;
  const shown = useRender({ render: opens, props: { role: "combobox", "aria-haspopup": "dialog", "aria-expanded": false, "aria-label": `${pick.label}: ${pick.value}`, ...press }, enabled: !parts });
  return parts ? <parts.Pick {...pick} trigger={opens} pressed /> : shown;
}

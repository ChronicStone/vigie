import type { ReactNode } from "react";
import { Avatar } from "../kit/index.ts";
import css from "./settings.module.css";

/** For the pages about access that are not in Settings: an approval, a program that asks to come in. */
export function Person({ name, quiet, children }: { name: string; quiet?: boolean; children?: ReactNode }) {
  return <span className={css.person}><Avatar name={name} /><span className={quiet ? css.quiet : css.lit}>{name}</span>{children}</span>;
}

/** A name on the left, a fact after it, and at the end what can be done or chosen. */
export function Line({ name, note, children }: { name: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return <div className={css.line}><span>{name}</span>{note !== undefined && <small>{note}</small>}{children !== undefined && <span>{children}</span>}</div>;
}

export function Wrong({ children }: { children: string }) {
  return children ? <p className={css.wrong} role="alert">{children}</p> : null;
}

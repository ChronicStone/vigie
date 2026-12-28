import type { ReactNode } from "react";
import { Avatar, type Kind } from "../kit/index.ts";
import css from "./settings.module.css";

/** Who did it, in a row: a person, or what stands for an agent or a key. */
export const Person = ({ name, kind }: { name: string; kind?: Kind }) => <span className={css.person}><Avatar name={name} kind={kind} /><span title={name}>{name}</span></span>;

/** A name on the left, a fact after it, and at the end what can be done or chosen. */
export function Line({ name, note, children }: { name: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return <div className={css.line}><span>{name}</span>{note !== undefined && <small>{note}</small>}{children !== undefined && <span>{children}</span>}</div>;
}

export function Wrong({ children }: { children: string }) {
  return children ? <p className={css.wrong} role="alert">{children}</p> : null;
}

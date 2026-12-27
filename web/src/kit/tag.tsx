import type { ReactNode } from "react";
import { nameIn } from "./ident.tsx";
import css from "./tag.module.css";

// Their words are in one box: a length of time is in two parts, and the space between two boxes of a row is not drawn.

/** What is wrong, right after the name of the thing: "Blocked 41 min". Grey for a plain fact: "Draft", "Resolved". */
export function Tag({ tone = "bad", children }: { tone?: "bad" | "quiet"; children: ReactNode }) {
  return <span className={css.tag} data-tone={tone} data-red={tone === "bad" || undefined}><span>{nameIn(children)}</span></span>;
}

/** A state in a row: the square says it, the word confirms it. Empty: nothing is happening. Blue: it runs, or it went well. Red: it is wrong. */
export function State({ tone = "quiet", children }: { tone?: "bad" | "good" | "quiet"; children: ReactNode }) {
  return <span className={css.state} data-tone={tone}><span>{nameIn(children)}</span></span>;
}

/** Who has it, in two letters. Beside the name, or alone when the name is one tap away. */
export function Avatar({ name }: { name: string }) {
  return <i className={css.avatar} title={name} aria-hidden="true">{name.split(/\s+/).map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase()}</i>;
}

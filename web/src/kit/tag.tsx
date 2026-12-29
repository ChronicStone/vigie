import { useRender } from "@base-ui/react/use-render";
import type { ReactElement, ReactNode } from "react";
import { nameIn } from "./ident.tsx";
import { type Kind, PixelIcon } from "./pixel.tsx";
import css from "./tag.module.css";

/** What a word says of a thing. bad: wrong now. warn: late, or soon wrong. good: it is well, it is live. new: it has just come. quiet: a plain fact. */
export type Tone = "bad" | "warn" | "good" | "new" | "quiet";

// Their words are in one box: a length of time is in two parts, and the space between two boxes of a row is not drawn.

/** One state, right after the name of the thing: "Blocked 41 min", "Late 12 min", "Live", "Draft". `link`: what it speaks of has a page, `<Go to="/page" />`. */
export function Tag({ tone = "bad", kind, link, children }: { tone?: Tone; /** It names a thing: a pull request, an agent. */ kind?: Kind; link?: ReactElement; children: ReactNode }) {
  return useRender({ render: link ?? <span />, props: { className: css.tag, "data-tone": tone, "data-red": tone === "bad" || undefined, children: <>{kind && <PixelIcon kind={kind} head bad={tone === "bad"} size={10.8} />}<span>{nameIn(children)}</span></> } as Record<string, unknown> });
}

/** A state in a row, where a ground on each would be a wall of them: the square says it, the word confirms it. */
export function State({ tone = "quiet", children }: { /** "open": it has not come yet, its square is empty. */ tone?: Tone | "open"; children: ReactNode }) {
  return <span className={css.state} data-tone={tone}><span>{nameIn(children)}</span></span>;
}

/** Who has it, in two letters. Beside the name, or alone when the name is one tap away. */
export function Avatar({ name, kind }: { name: string; /** It is no person: an agent, a key. */ kind?: Kind }) {
  if (kind) return <i className={css.avatar} data-kind="" title={name} aria-hidden="true"><PixelIcon kind={kind} size={12.6} plain /></i>;
  return <i className={css.avatar} title={name} aria-hidden="true">{name.split(/\s+/).map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase()}</i>;
}

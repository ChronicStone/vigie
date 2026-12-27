import { Field } from "../kit/index.ts";
import css from "./find.module.css";
import { useTyped } from "./typed.ts";

/** The field of a page that looks in its list, in the bar. What is typed is the `q` of the address, and `clears` what was open in the old list. */
export function Find({ what, q = "", clears = [], onEnter }: { /** "Find a queue" */ what: string; q?: string; clears?: readonly string[]; /** Opens the one it can only be, however fast it was pressed. */ onEnter?: (text: string) => void }) {
  const [text, setText] = useTyped(q, ...clears);
  return <span className={css.find}><Field label={what} hideLabel icon="search" type="search" placeholder={what} shortcut="/" value={text} onValueChange={(next: string) => setText(next)} onKeyDown={(event) => { if (event.key === "Enter" && text.trim()) onEnter?.(text.trim()); }} /></span>;
}

import css from "./kbd.module.css";
import { Hidden } from "./kit.tsx";
import { drawn, spoken } from "./shortcut.ts";

/** A key to press. Beside a control that already declares its shortcut, wrap it in `aria-hidden`. */
export function Kbd({ keys }: { keys: string }) {
  return (
    <kbd className={css.key}>
      <span aria-hidden="true">{drawn(keys)}</span>
      <Hidden>{spoken(keys).replaceAll("+", " ")}</Hidden>
    </kbd>
  );
}

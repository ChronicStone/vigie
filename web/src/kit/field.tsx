import { useRef } from "react";
import { Field as Base } from "@base-ui/react/field";
import { Pieces } from "./code.tsx";
import css from "./field.module.css";
import { Icon, type IconName } from "./icon.tsx";
import { Kbd } from "./kbd.tsx";
import { Labelled, type Labelling } from "./labelled.tsx";
import type { Piece } from "./reading.ts";
import { spoken } from "./shortcut.ts";

type Input = Omit<Base.Control.Props, "className" | "style" | "render">;

/**
 * What a person types: a line, or several with `lines`. `mono` is for an id, a route, a statement.
 * `written`: the same text in its inks, drawn under the cursor while it is typed, `status>=500 route:/v1/cart`. Such a search takes the room of its bar.
 */
export function Field({ label, hideLabel, hint, error, icon, shortcut, mono, unit, found, written, lines, disabled, onLeave, onEnter, onKeyDown, ...input }: Input & Labelling & { icon?: IconName; /** Puts the cursor here. */ shortcut?: string; mono?: boolean; /** After what is typed: "min", "per hour". */ unit?: string; /** What a search left, at its end: "139 of 2,400". */ found?: string; written?: readonly Piece[]; lines?: number; /** Escape, or the arrow down: on to the list it is over. */ onLeave?: () => void; onEnter?: () => void }) {
  const shown = useRef<HTMLElement>(null);
  const isWritten = Boolean(written?.length);
  // The inks go where the text goes: past the edge, it follows the cursor.
  const follow = written && ((event: { currentTarget: HTMLElement }) => { if (shown.current) shown.current.scrollLeft = event.currentTarget.scrollLeft; });
  const press: Input["onKeyDown"] = (event) => {
    onKeyDown?.(event);
    // A key that is held is one press.
    if (event.key === "Enter" && !event.repeat) onEnter?.();
    if (!onLeave || (event.key !== "Escape" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    onLeave();
  };
  const typed = <Base.Control type={icon === "search" && !written ? "search" : undefined} {...(written && { inputMode: "search", spellCheck: false, autoComplete: "off", autoCapitalize: "off", onScroll: follow, onSelect: follow })} {...input} onKeyDown={onKeyDown || onLeave || onEnter ? press : undefined} render={lines ? <textarea rows={lines} /> : undefined} className={css.input} data-mono={mono || written !== undefined || undefined} data-shortcut={shortcut} aria-keyshortcuts={shortcut && spoken(shortcut)} />;
  return (
    <Labelled label={label} hideLabel={hideLabel} hint={hint} error={error} disabled={disabled}>
      <span className={css.box} data-lines={lines} data-wide={written !== undefined || undefined} onPointerDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); event.currentTarget.querySelector<HTMLElement>("input, textarea")?.focus(); } }}>
        {icon && <Icon name={icon} />}
        {written ? <span className={css.typed} data-written={isWritten || undefined}>{typed}<code ref={shown} aria-hidden="true"><Pieces of={written} /></code></span> : typed}
        {unit && <span className={css.unit}>{unit}</span>}
        {found && <span className={css.found}>{found}</span>}
        {shortcut && !found && !isWritten && <span className={css.key} aria-hidden="true"><Kbd keys={shortcut} /></span>}
      </span>
    </Labelled>
  );
}

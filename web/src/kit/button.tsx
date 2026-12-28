import { Button as Base } from "@base-ui/react/button";
import { Toggle as BaseToggle } from "@base-ui/react/toggle";
import { useRender } from "@base-ui/react/use-render";
import type { ReactElement, ReactNode } from "react";
import css from "./button.module.css";
import { Icon, type IconName } from "./icon.tsx";
import { Kbd } from "./kbd.tsx";
import { spoken } from "./shortcut.ts";
import { PixelCaret } from "./pixel.tsx";
import { Tooltip } from "./tooltip.tsx";
import { Working } from "./working.tsx";

/**
 * primary: the one action that solves it. At most one per area of the page.
 * secondary: everything else you can press.
 * quiet: words alone, for a way out ("Cancel") or in a row, where a frame would be noise. A link of it is blue.
 * act: blue words, in the sidebar. wrong: amber words in the title of a section of Settings, how many still lack something, and they lead to them.
 * Its height comes from its place: 32 in the bar and the header of an object, 30 in the header of a block and in a tool bar.
 */
export type ButtonKind = "primary" | "secondary" | "quiet" | "act" | "wrong";

type Press = Omit<Base.Props, "className" | "style" | "focusableWhenDisabled"> & {
  kind?: ButtonKind;
  /** Pressed, and the answer is not back. Keeps its focus and its width, takes no second press. */
  working?: boolean;
  /** "R", "/", "mod+K". Prints the key and makes it work. */
  shortcut?: string;
};

function Frame({ kind = "secondary", working = false, disabled = false, shortcut, ...rest }: Press & { "data-square"?: true; "data-icon"?: ""; "data-folds"?: true }) {
  return <Base type="button" {...rest} className={css.button} disabled={disabled || working} focusableWhenDisabled data-kind={kind} data-working={working || undefined} data-shortcut={shortcut} aria-keyshortcuts={shortcut && spoken(shortcut)} />;
}

export function Button({ icon, caret = false, folds = false, children, ...press }: Press & { icon?: IconName; /** It opens a menu or a list. */ caret?: boolean; /** Where the band it is in has no room for its words, it is a square with its icon. They are still read aloud. */ folds?: boolean }) {
  return (
    <Frame {...press} data-icon={icon && ""} data-folds={folds || undefined}>
      {press.working ? <Working /> : icon && <Icon name={icon} size={16} />}
      <span className={css.label}>{children}</span>
      {caret && <span className={css.caret}>{press.kind === "quiet" ? <PixelCaret /> : <Icon name="chevron" size={12} />}</span>}
      {press.shortcut && <span className={css.key} aria-hidden="true"><Kbd keys={press.shortcut} /></span>}
    </Frame>
  );
}

/** A link that looks like a button: it opens a page, in a new tab too. `render` is the router's link. */
export function ButtonLink({ kind = "secondary", icon, render, children }: { kind?: ButtonKind; icon?: IconName; render: ReactElement; children: ReactNode }) {
  const inside = <>{icon && <Icon name={icon} size={16} />}<span className={css.label}>{children}</span></>;
  return useRender({ render, props: { className: css.button, "data-kind": kind, children: inside } });
}

/** Something that stays on until you press it again: on, it stays down. For a setting, use Switch. */
export function Toggle({ on, onChange, disabled, children }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <BaseToggle className={css.button} data-kind="secondary" pressed={on} onPressedChange={onChange} disabled={disabled}>
      <span className={css.label}>{children}</span>
    </BaseToggle>
  );
}

/** A square button. Its label is what a screen reader says and what the tooltip shows. */
export function IconButton({ label, icon, ...press }: Omit<Press, "children"> & { label: string; icon: IconName }) {
  return (
    <Tooltip content={label} shortcut={press.shortcut}>
      <Frame {...press} aria-label={label} data-square>
        {press.working ? <Working /> : <Icon name={icon} />}
      </Frame>
    </Tooltip>
  );
}
